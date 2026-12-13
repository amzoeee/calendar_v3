import crypto from 'crypto';
import { db } from '../db';
import { discordLinks, discordLinkCodes, users } from '../db/schema';
import { and, eq, isNotNull, lt, or } from 'drizzle-orm';

// Long enough that guessing one inside its lifetime is hopeless, short enough
// to retype from a phone. Ambiguous glyphs (0/O, 1/I) are left out.
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;
const CODE_TTL_MS = 15 * 60 * 1000;

export interface DiscordLink {
  discordUserId: string;
  discordUsername: string | null;
  userId: number;
  timeZone: string | null;
  postMarker: number;
  createdAt: string | null;
}

export type ReminderKind = 'log' | 'fetch';

export interface Reminder {
  minutes: number;
  channelId: string;
  // false pings once and waits for the next log or /fetch.
  persistent: boolean;
}

const reminderFields = {
  remindLogMinutes: discordLinks.remindLogMinutes,
  remindLogChannelId: discordLinks.remindLogChannelId,
  remindLogPersistent: discordLinks.remindLogPersistent,
  remindFetchMinutes: discordLinks.remindFetchMinutes,
  remindFetchChannelId: discordLinks.remindFetchChannelId,
  remindFetchPersistent: discordLinks.remindFetchPersistent,
};

type ReminderRow = { [K in keyof typeof reminderFields]: (typeof reminderFields)[K]['_']['data'] | null };

const reminderColumns = {
  log: { minutes: 'remindLogMinutes', channelId: 'remindLogChannelId', persistent: 'remindLogPersistent' },
  fetch: { minutes: 'remindFetchMinutes', channelId: 'remindFetchChannelId', persistent: 'remindFetchPersistent' },
} as const;

function reminderOf(row: ReminderRow, kind: ReminderKind): Reminder | null {
  const columns = reminderColumns[kind];
  const minutes = row[columns.minutes];
  const channelId = row[columns.channelId];
  return minutes && channelId ? { minutes, channelId, persistent: row[columns.persistent] !== 0 } : null;
}

function generateCode(): string {
  const bytes = crypto.randomBytes(CODE_LENGTH);
  let out = '';
  for (let i = 0; i < CODE_LENGTH; i++) {
    out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return out;
}

function nowIso(): string {
  return new Date().toISOString();
}

async function deleteExpiredCodes(): Promise<void> {
  await db.delete(discordLinkCodes).where(lt(discordLinkCodes.expiresAt, nowIso()));
}

/**
 * Compares two secrets without leaking their contents through timing.
 * `timingSafeEqual` throws on a length mismatch, so the lengths are checked
 * first — that much is already public from the header itself.
 */
export function secretsMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Authenticates a request from the bot. The bot is a trusted internal client
 * sharing one secret with the app: it speaks for *any* Discord user, so this
 * check is what stops anyone else from claiming to be one.
 */
export function isAuthorizedBotRequest(authorizationHeader: string | null): boolean {
  const expected = process.env.DISCORD_BOT_SECRET;
  if (!expected) return false;
  if (!authorizationHeader?.startsWith('Bearer ')) return false;
  return secretsMatch(authorizationHeader.slice('Bearer '.length), expected);
}

/**
 * Issues a fresh link code for a Discord user, replacing any code they were
 * already holding so the most recent `/link` is always the one that works.
 * `homeChannelId` is the server channel /link was run in, null from a DM.
 */
export async function createLinkCode(
  discordUserId: string,
  discordUsername: string | null,
  homeChannelId: string | null = null,
): Promise<{ code: string; expiresAt: string }> {
  await deleteExpiredCodes();
  await db.delete(discordLinkCodes).where(eq(discordLinkCodes.discordUserId, discordUserId));

  const code = generateCode();
  const expiresAt = new Date(Date.now() + CODE_TTL_MS).toISOString();

  await db.insert(discordLinkCodes).values({ code, discordUserId, discordUsername, homeChannelId, expiresAt });

  return { code, expiresAt };
}

/**
 * Redeems a code on behalf of a signed-in calendar user, completing the link.
 * Re-linking an already-linked Discord account just repoints it.
 */
export async function redeemLinkCode(
  code: string,
  userId: number,
  timeZone: string | null,
): Promise<{ discordUsername: string | null } | { error: string }> {
  await deleteExpiredCodes();

  const normalized = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const rows = await db
    .select()
    .from(discordLinkCodes)
    .where(eq(discordLinkCodes.code, normalized))
    .limit(1);

  const row = rows[0];
  if (!row) return { error: 'That code is not valid, or it has expired. Run /link again in Discord.' };

  await db.delete(discordLinkCodes).where(eq(discordLinkCodes.code, normalized));
  // Reminders, the marker setting and the pinned lists belong to the Discord
  // account, so a relink keeps them. The home channel becomes the one this
  // code came from; a code from a DM keeps the old one. The lists show the
  // new account's tasks from the next poll, and the channel list moves to a
  // new home channel then too.
  const [previous] = await db
    .select({
      ...reminderFields,
      postMarker: discordLinks.postMarker,
      homeChannelId: discordLinks.homeChannelId,
      todoPinChannelId: discordLinks.todoPinChannelId,
      todoPinMessageId: discordLinks.todoPinMessageId,
      todoPinError: discordLinks.todoPinError,
      todoDmPinMessageId: discordLinks.todoDmPinMessageId,
    })
    .from(discordLinks)
    .where(eq(discordLinks.discordUserId, row.discordUserId))
    .limit(1);
  await db.delete(discordLinks).where(eq(discordLinks.discordUserId, row.discordUserId));
  await db.insert(discordLinks).values({
    discordUserId: row.discordUserId,
    discordUsername: row.discordUsername,
    userId,
    timeZone,
    ...previous,
    homeChannelId: row.homeChannelId ?? previous?.homeChannelId ?? null,
  });

  return { discordUsername: row.discordUsername };
}

export async function getLinksForUser(userId: number): Promise<DiscordLink[]> {
  const rows = await db
    .select({
      discordUserId: discordLinks.discordUserId,
      discordUsername: discordLinks.discordUsername,
      userId: discordLinks.userId,
      timeZone: discordLinks.timeZone,
      postMarker: discordLinks.postMarker,
      createdAt: discordLinks.createdAt,
    })
    .from(discordLinks)
    .where(eq(discordLinks.userId, userId));
  return rows;
}

export async function unlinkDiscordAccount(userId: number, discordUserId: string): Promise<void> {
  await db
    .delete(discordLinks)
    .where(and(eq(discordLinks.userId, userId), eq(discordLinks.discordUserId, discordUserId)));
}

/**
 * Turns the `---` watermark on or off for one Discord account. Returns false
 * when there is no link to set it on.
 */
export async function setMarkerPreference(
  discordUserId: string,
  enabled: boolean,
): Promise<boolean> {
  const result = await db
    .update(discordLinks)
    .set({ postMarker: enabled ? 1 : 0 })
    .where(eq(discordLinks.discordUserId, discordUserId));

  return result.changes > 0;
}

/**
 * Sets or clears (minutes null) one reminder for a Discord account. Returns
 * false when there is no link to set it on.
 */
export async function setReminder(
  discordUserId: string,
  kind: ReminderKind,
  minutes: number | null,
  channelId: string | null,
  persistent = true,
): Promise<boolean> {
  const columns = reminderColumns[kind];
  const result = await db
    .update(discordLinks)
    .set({
      [columns.minutes]: minutes,
      [columns.channelId]: minutes ? channelId : null,
      [columns.persistent]: persistent ? 1 : 0,
    })
    .where(eq(discordLinks.discordUserId, discordUserId));

  return result.changes > 0;
}

/** Every reminder that is on, so the bot can re-arm them after a restart. */
export async function listReminders(): Promise<({ discordUserId: string; kind: ReminderKind } & Reminder)[]> {
  const rows = await db
    .select({ discordUserId: discordLinks.discordUserId, ...reminderFields })
    .from(discordLinks)
    .where(or(isNotNull(discordLinks.remindLogMinutes), isNotNull(discordLinks.remindFetchMinutes)));

  return rows.flatMap((row) =>
    (['log', 'fetch'] as const).flatMap((kind) => {
      const reminder = reminderOf(row, kind);
      return reminder ? [{ discordUserId: row.discordUserId, kind, ...reminder }] : [];
    }),
  );
}

/** Resolves the calendar account a Discord user has linked, if any. */
export async function resolveLinkedUser(
  discordUserId: string,
): Promise<{
  userId: number;
  username: string;
  timeZone: string | null;
  postMarker: number;
  homeChannelId: string | null;
  reminders: Record<ReminderKind, Reminder | null>;
} | null> {
  const rows = await db
    .select({
      userId: discordLinks.userId,
      username: users.username,
      timeZone: discordLinks.timeZone,
      postMarker: discordLinks.postMarker,
      homeChannelId: discordLinks.homeChannelId,
      ...reminderFields,
    })
    .from(discordLinks)
    .innerJoin(users, eq(users.id, discordLinks.userId))
    .where(eq(discordLinks.discordUserId, discordUserId))
    .limit(1);

  const row = rows[0];
  if (!row) return null;
  return {
    userId: row.userId,
    username: row.username,
    timeZone: row.timeZone,
    postMarker: row.postMarker,
    homeChannelId: row.homeChannelId,
    reminders: {
      log: reminderOf(row, 'log'),
      fetch: reminderOf(row, 'fetch'),
    },
  };
}
