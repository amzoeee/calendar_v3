import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hasEncryptionKey, openSecret, sealSecret } from './secret-box';

const KEY_A = 'a'.repeat(64);
const KEY_B = 'b'.repeat(64);

describe('secret-box', () => {
  const original = process.env.ENCRYPTION_KEY;
  beforeEach(() => {
    process.env.ENCRYPTION_KEY = KEY_A;
  });
  afterEach(() => {
    if (original === undefined) delete process.env.ENCRYPTION_KEY;
    else process.env.ENCRYPTION_KEY = original;
  });

  it('round-trips, including unicode and the empty string', () => {
    for (const text of ['1//0gRefreshTokenLooksLikeThis-abc_123', 'héllo 🗓️', '']) {
      expect(openSecret(sealSecret(text))).toBe(text);
    }
  });

  it('uses a fresh IV each time, so the same secret never seals the same way twice', () => {
    expect(sealSecret('same')).not.toBe(sealSecret('same'));
  });

  it('does not store the plaintext', () => {
    expect(sealSecret('my-refresh-token')).not.toContain('my-refresh-token');
  });

  it('rejects a tampered ciphertext, IV or tag', () => {
    const [v, iv, tag, ct] = sealSecret('secret value').split('.');
    const flip = (b64: string) => {
      const bytes = Buffer.from(b64, 'base64url');
      bytes[0] ^= 1;
      return bytes.toString('base64url');
    };
    for (const sealed of [
      [v, iv, tag, flip(ct)],
      [v, flip(iv), tag, ct],
      [v, iv, flip(tag), ct],
    ]) {
      expect(() => openSecret(sealed.join('.'))).toThrow(/altered/);
    }
  });

  it('rejects a truncated auth tag', () => {
    const [v, iv, tag, ct] = sealSecret('secret value').split('.');
    const short = Buffer.from(tag, 'base64url').subarray(0, 4).toString('base64url');
    expect(() => openSecret([v, iv, short, ct].join('.'))).toThrow();
  });

  it('rejects a value sealed under another key', () => {
    const sealed = sealSecret('secret value');
    process.env.ENCRYPTION_KEY = KEY_B;
    expect(() => openSecret(sealed)).toThrow(/ENCRYPTION_KEY changed/);
  });

  it('rejects strings that are not sealed secrets', () => {
    expect(() => openSecret('plain-refresh-token')).toThrow(/Not a sealed secret/);
    expect(() => openSecret('v2.a.b.c')).toThrow(/Not a sealed secret/);
  });

  it('refuses to work without a valid key', () => {
    delete process.env.ENCRYPTION_KEY;
    expect(hasEncryptionKey()).toBe(false);
    expect(() => sealSecret('x')).toThrow(/not set/);

    process.env.ENCRYPTION_KEY = 'too-short';
    expect(() => sealSecret('x')).toThrow(/64 hex/);
  });
});
