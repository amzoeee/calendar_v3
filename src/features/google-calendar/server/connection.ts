import { eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import { googleCalendarConnections } from '@/db/schema';
import { hasEncryptionKey, openSecret, sealSecret } from '@/lib/secret-box';
import {
  CalendarApi,
  GoogleApiError,
  GoogleGrantError,
  refreshAccessToken,
  revokeToken,
  type GoogleOAuthConfig,
} from '../google';

/**
 * The OAuth client settings, or null when Google Calendar is turned off
 * (any of the variables unset). Everything Google-related hides behind this.
 */
export function googleCalendarConfig(): GoogleOAuthConfig | null {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  const redirectUri = process.env.GOOGLE_REDIRECT_URI?.trim();
  if (!clientId || !clientSecret || !redirectUri) return null;
  try {
    if (!hasEncryptionKey()) return null;
  } catch (error) {
    console.error('[google-calendar] off:', error instanceof Error ? error.message : error);
    return null;
  }
  return { clientId, clientSecret, redirectUri };
}

export interface GoogleCalendarView {
  accountName: string | null;
  calendarId: string;
}

export async function getGoogleCalendarConnection(userId: number): Promise<GoogleCalendarView | null> {
  const [row] = await db
    .select({
      accountName: googleCalendarConnections.accountName,
      calendarId: googleCalendarConnections.calendarId,
    })
    .from(googleCalendarConnections)
    .where(eq(googleCalendarConnections.userId, userId));
  return row ?? null;
}

// Access tokens last an hour; keep them in memory rather than refreshing on
// every tool call. Losing this on restart only costs one extra refresh.
const accessTokens = new Map<number, { token: string; expiresAt: number }>();

export async function saveGoogleCalendarConnection(userId: number, refreshToken: string, accountName: string | null): Promise<void> {
  const values = { refreshToken: sealSecret(refreshToken), accountName, calendarId: 'primary' };
  await db
    .insert(googleCalendarConnections)
    .values({ userId, ...values })
    .onConflictDoUpdate({ target: googleCalendarConnections.userId, set: { ...values, createdAt: sql`CURRENT_TIMESTAMP` } });
  accessTokens.delete(userId);
}

async function deleteConnection(userId: number): Promise<void> {
  accessTokens.delete(userId);
  await db.delete(googleCalendarConnections).where(eq(googleCalendarConnections.userId, userId));
}

/**
 * Revokes the grant at Google, then forgets it here. The row goes even when
 * Google can't be reached, so Disconnect always disconnects; the user can
 * still remove access at myaccount.google.com/permissions.
 */
export async function disconnectGoogleCalendar(userId: number): Promise<{ revoked: boolean }> {
  const [row] = await db
    .select({ refreshToken: googleCalendarConnections.refreshToken })
    .from(googleCalendarConnections)
    .where(eq(googleCalendarConnections.userId, userId));
  if (!row) return { revoked: false };

  let revoked = false;
  try {
    revoked = await revokeToken(openSecret(row.refreshToken));
  } catch (error) {
    console.error('[google-calendar] revoke failed:', error);
  }
  await deleteConnection(userId);
  return { revoked };
}

/** Message meant for the model: says what's wrong and what the user can do. */
export class GoogleCalendarNotConnected extends Error {}

/** Google stopped accepting the connection (revoked or expired), so it was deleted. */
export class GoogleCalendarRevoked extends GoogleCalendarNotConnected {}

const RECONNECT = 'They can connect it in trackurtime under Settings → Google Calendar.';

/**
 * Runs `fn` against the user's connected calendar with a fresh access token.
 * A refresh token Google no longer accepts (revoked, or expired) deletes the
 * connection, so Settings shows it as disconnected instead of failing quietly.
 */
export async function withGoogleCalendar<T>(userId: number, fn: (api: CalendarApi) => Promise<T>): Promise<T> {
  const config = googleCalendarConfig();
  if (!config) throw new GoogleCalendarNotConnected('Google Calendar is turned off on this trackurtime server.');

  const [row] = await db.select().from(googleCalendarConnections).where(eq(googleCalendarConnections.userId, userId));
  if (!row) throw new GoogleCalendarNotConnected(`The user hasn't connected Google Calendar. ${RECONNECT}`);

  const freshToken = async () => {
    try {
      const { accessToken, expiresIn } = await refreshAccessToken(config, openSecret(row.refreshToken));
      // A minute's margin so a token doesn't expire mid-request.
      accessTokens.set(userId, { token: accessToken, expiresAt: Date.now() + (expiresIn - 60) * 1000 });
      return accessToken;
    } catch (error) {
      if (!(error instanceof GoogleGrantError)) throw error;
      await deleteConnection(userId);
      throw new GoogleCalendarRevoked(
        `Google no longer accepts trackurtime's access to this user's calendar (revoked or expired), so it was disconnected. ${RECONNECT}`,
      );
    }
  };

  const cached = accessTokens.get(userId);
  const fromCache = !!cached && cached.expiresAt > Date.now();
  const token = fromCache ? cached.token : await freshToken();
  try {
    return await fn(new CalendarApi(token, row.calendarId));
  } catch (error) {
    // Revoked since it was cached: refreshing either works or reports the
    // revocation. A 401 comes back before Google acts, so retrying is safe.
    if (error instanceof GoogleApiError && error.status === 401 && fromCache) {
      accessTokens.delete(userId);
      return fn(new CalendarApi(await freshToken(), row.calendarId));
    }
    throw error;
  }
}
