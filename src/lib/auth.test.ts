import { describe, expect, it } from 'vitest';
import { decodeSession, encodeSession } from './auth';

const future = Date.now() + 60_000;

describe('session cookie', () => {
  it('round-trips a plain username', () => {
    expect(decodeSession(encodeSession(1, 'test', future))).toEqual({ userId: 1, username: 'test' });
  });

  it('round-trips usernames containing dots and colons', () => {
    for (const username of ['first.last@example.com', 'a:b', 'x.y:z.w']) {
      expect(decodeSession(encodeSession(12, username, future))).toEqual({ userId: 12, username });
    }
  });

  it('rejects a tampered username', () => {
    const value = encodeSession(1, 'alice', future).replace('alice', 'admin');
    expect(decodeSession(value)).toBeNull();
  });

  it('rejects an expired session', () => {
    const value = encodeSession(1, 'test', future);
    expect(decodeSession(value, future + 1)).toBeNull();
  });

  it('rejects malformed values', () => {
    for (const value of ['', 'bogus', '.sig', 'nocolons.sig']) {
      expect(decodeSession(value)).toBeNull();
    }
  });
});
