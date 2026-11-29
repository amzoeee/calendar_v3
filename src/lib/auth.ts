import bcrypt from 'bcryptjs';
import { cookies } from 'next/headers';
import crypto from 'crypto';

const SECRET_KEY = process.env.SECRET_KEY || 'default-dev-secret-key-at-least-32-chars-long';
export const SESSION_COOKIE = 'calendar_session';
export const SIGNED_OUT_PATH = '/api/auth/signed-out';

// Helper to sign a session string
function signSession(data: string): string {
  return crypto.createHmac('sha256', SECRET_KEY).update(data).digest('hex');
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  if (hash.startsWith('pbkdf2:sha256:')) {
    try {
      const parts = hash.split('$');
      if (parts.length !== 3) return false;
      const prefix = parts[0];
      const salt = parts[1];
      const storedHashHex = parts[2];
      const iterations = parseInt(prefix.split(':')[2], 10);

      const derivedKey = crypto.pbkdf2Sync(password, salt, iterations, 32, 'sha256');
      const derivedHex = derivedKey.toString('hex');

      return crypto.timingSafeEqual(
        Buffer.from(derivedHex, 'hex'),
        Buffer.from(storedHashHex, 'hex')
      );
    } catch {
      return false;
    }
  }
  return bcrypt.compare(password, hash);
}

export interface SessionData {
  userId: number;
  username: string;
}

export async function createSession(userId: number, username: string): Promise<void> {
  const expires = Date.now() + 7 * 24 * 60 * 60 * 1000; // 7 days
  const cookieValue = encodeSession(userId, username, expires);

  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE, cookieValue, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    expires: new Date(expires),
    path: '/',
  });
}

// Usernames may contain '.' and ':' (e.g. emails), so split on the outermost separators.
export function encodeSession(userId: number, username: string, expires: number): string {
  const sessionString = `${userId}:${username}:${expires}`;
  return `${sessionString}.${signSession(sessionString)}`;
}

export function decodeSession(value: string, now = Date.now()): SessionData | null {
  const dot = value.lastIndexOf('.');
  if (dot <= 0) return null;
  const sessionString = value.slice(0, dot);
  const signature = value.slice(dot + 1);
  if (signature !== signSession(sessionString)) return null;

  const firstColon = sessionString.indexOf(':');
  const lastColon = sessionString.lastIndexOf(':');
  if (firstColon <= 0 || lastColon === firstColon) return null;

  const userId = parseInt(sessionString.slice(0, firstColon), 10);
  const username = sessionString.slice(firstColon + 1, lastColon);
  const expires = parseInt(sessionString.slice(lastColon + 1), 10);
  if (isNaN(userId) || isNaN(expires) || expires < now) return null;

  return { userId, username };
}

export async function getSession(): Promise<SessionData | null> {
  const cookieStore = await cookies();
  const cookie = cookieStore.get(SESSION_COOKIE);
  return cookie ? decodeSession(cookie.value) : null;
}

export async function destroySession(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.delete(SESSION_COOKIE);
}

export async function requireAuth(): Promise<SessionData> {
  const session = await getSession();
  if (!session) {
    throw new Error('Unauthorized');
  }
  return session;
}
