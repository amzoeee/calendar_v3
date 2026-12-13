// Follow-ups: a reply to one of Claude's answers continues that conversation
// for 30 minutes after the answer. Claude Code keeps the conversation itself,
// tool calls and images included, in the person's Claude folder; this keeps
// which conversation each answer belongs to, and clears both away after.

import fs from 'node:fs';
import path from 'node:path';
import { eq, inArray, lt } from 'drizzle-orm';
import { db } from '@/db';
import { claudeConversationMessages, claudeConversations } from '@/db/schema';
import { claudeHome, claudeRoot } from './runner';

/** How long after Claude's last answer a reply still continues the conversation. */
export const FOLLOW_UP_MS = 30 * 60_000;
// A reply at minute 29 can wait minutes for Claude, so the files stay longer.
const FILES_KEPT_MS = FOLLOW_UP_MS + 15 * 60_000;
// Long enough to tell a late reply that it started a new conversation.
const ROWS_KEPT_MS = 7 * 86_400_000;

export interface Conversation {
  id: number;
  userId: number;
  sessionId: string;
  isPublic: boolean;
  answeredAt: string;
}

/**
 * Why a follow-up started a new conversation instead, for a one-line note:
 * too late, private going public, or its files gone (a server rebuilt since).
 */
export type FreshReason = 'expired' | 'private' | 'gone';

export type FollowUp =
  | { kind: 'continue'; conversation: Conversation }
  | { kind: 'fresh'; reason: FreshReason | null }
  | { kind: 'ignore' };

/**
 * What a message does with the conversation it answers, if any. `plainReply`
 * is a reply with no `cl` in front: it means something only as a follow-up,
 * so one to anything else (or to someone else's conversation) is ignored,
 * where a `cl` would just start a new conversation.
 */
export function routeFollowUp(
  found: Conversation | null,
  caller: { userId: number; isPublic: boolean },
  { plainReply, now = Date.now() }: { plainReply: boolean; now?: number },
): FollowUp {
  if (!found || found.userId !== caller.userId) return plainReply ? { kind: 'ignore' } : { kind: 'fresh', reason: null };
  if (caller.isPublic && !found.isPublic) return { kind: 'fresh', reason: 'private' };
  if (now - Date.parse(found.answeredAt) > FOLLOW_UP_MS) return { kind: 'fresh', reason: 'expired' };
  return { kind: 'continue', conversation: found };
}

const asConversation = (row: typeof claudeConversations.$inferSelect): Conversation => ({ ...row, isPublic: row.isPublic === 1 });

/** The conversation a Discord message (one of Claude's answers) belongs to. */
export async function conversationOfMessage(discordMessageId: string): Promise<Conversation | null> {
  const [row] = await db
    .select({ conversation: claudeConversations })
    .from(claudeConversationMessages)
    .innerJoin(claudeConversations, eq(claudeConversations.id, claudeConversationMessages.conversationId))
    .where(eq(claudeConversationMessages.discordMessageId, discordMessageId))
    .limit(1);
  return row ? asConversation(row.conversation) : null;
}

export async function getConversation(id: number): Promise<Conversation | null> {
  const [row] = await db.select().from(claudeConversations).where(eq(claudeConversations.id, id)).limit(1);
  return row ? asConversation(row) : null;
}

/**
 * Saves an answer: a new conversation, or the next turn of `continued`. A
 * conversation with any private turn stays private.
 */
export async function recordAnswer(
  userId: number,
  sessionId: string,
  isPublic: boolean,
  continued: Conversation | null,
  now = Date.now(),
): Promise<number> {
  const answeredAt = new Date(now).toISOString();
  if (continued) {
    await db
      .update(claudeConversations)
      .set({ sessionId, answeredAt, isPublic: continued.isPublic && isPublic ? 1 : 0 })
      .where(eq(claudeConversations.id, continued.id));
    return continued.id;
  }
  const row = db.insert(claudeConversations).values({ userId, sessionId, isPublic: isPublic ? 1 : 0, answeredAt }).returning().get();
  return row.id;
}

/** The messages the bot posted an answer in. False when the conversation isn't the person's. */
export async function noteAnswerMessages(userId: number, conversationId: number, messageIds: string[]): Promise<boolean> {
  const conversation = await getConversation(conversationId);
  if (!conversation || conversation.userId !== userId) return false;
  if (messageIds.length) {
    await db
      .insert(claudeConversationMessages)
      .values(messageIds.map((discordMessageId) => ({ discordMessageId, conversationId })))
      .onConflictDoNothing();
  }
  return true;
}

/** Whether Claude Code still has the conversation on disk, so it can be resumed. */
export function sessionKept(userId: number, sessionId: string): boolean {
  return subDirs(path.join(claudeHome(userId), 'projects')).some((dir) => fs.existsSync(path.join(dir, `${sessionId}.jsonl`)));
}

// ---------------------------------------------------------------- clean-up

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;

const listDir = (dir: string) => (fs.existsSync(dir) ? fs.readdirSync(dir).map((name) => path.join(dir, name)) : []);
const subDirs = (dir: string) => listDir(dir).filter((p) => fs.statSync(p).isDirectory());

/**
 * Deletes kept conversations nobody can continue any more: in each person's
 * folder, Claude Code writes one to projects/<folder>/<session id>.jsonl (and
 * sometimes a folder of the same name), and the images in it to
 * tmp/claude-<uid>/<folder>/<session id>/. A session is live while its .jsonl
 * changed recently; anything else named after a session goes once it is old
 * too, so a run that is just starting keeps its files.
 */
export function sweepSessionFiles(now = Date.now(), root = claudeRoot()): number {
  const cutoff = now - FILES_KEPT_MS;
  const old = (p: string) => fs.statSync(p).mtimeMs < cutoff;
  let removed = 0;
  for (const home of subDirs(root)) {
    const projectDirs = subDirs(path.join(home, 'projects'));
    const tmpDirs = subDirs(path.join(home, 'tmp')).flatMap(subDirs);
    const live = new Set(
      projectDirs
        .flatMap(listDir)
        .filter((p) => p.endsWith('.jsonl') && !old(p))
        .map((p) => path.basename(p, '.jsonl')),
    );
    for (const entry of [...projectDirs, ...tmpDirs].flatMap(listDir)) {
      const session = SESSION_ID.exec(path.basename(entry))?.[0];
      if (!session || live.has(session) || !old(entry)) continue;
      fs.rmSync(entry, { recursive: true, force: true });
      removed++;
    }
  }
  return removed;
}

/** Drops conversation rows past the point a late reply is worth a note. */
export async function pruneConversations(now = Date.now()): Promise<void> {
  const before = new Date(now - ROWS_KEPT_MS).toISOString();
  const stale = db.select({ id: claudeConversations.id }).from(claudeConversations).where(lt(claudeConversations.answeredAt, before)).all();
  if (stale.length === 0) return;
  const ids = stale.map((r) => r.id);
  // SQLite only cascades with foreign keys switched on, which this app doesn't do.
  await db.delete(claudeConversationMessages).where(inArray(claudeConversationMessages.conversationId, ids));
  await db.delete(claudeConversations).where(inArray(claudeConversations.id, ids));
}

const SWEEP_EVERY_MS = 10 * 60_000;

/** Clears old conversations at startup and every 10 minutes after. */
export function startConversationSweeper(): void {
  const sweep = () => {
    try {
      sweepSessionFiles();
    } catch (error) {
      console.error('[claude] clearing old conversations failed:', error);
    }
    pruneConversations().catch((error) => console.error('[claude] pruning conversations failed:', error));
  };
  sweep();
  setInterval(sweep, SWEEP_EVERY_MS).unref();
}
