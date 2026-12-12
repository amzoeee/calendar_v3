import crypto from 'node:crypto';

// Encrypts per-user secrets (OAuth refresh tokens and the like) before they go
// in the database, so a copied calendar.db or backup doesn't hand them out.
// AES-256-GCM: the auth tag makes a tampered or wrong-key value fail to open
// instead of decrypting to garbage.
//
// Stored form: `v1.<iv>.<tag>.<ciphertext>`, each part base64url. The version
// prefix leaves room to change the format or rotate keys later.

const VERSION = 'v1';
const IV_BYTES = 12;
// Pinned on decrypt too: GCM would otherwise accept a truncated tag.
const TAG_BYTES = 16;

/** The 32-byte key from ENCRYPTION_KEY (64 hex chars), or null when unset. */
function readKey(): Buffer | null {
  const hex = process.env.ENCRYPTION_KEY?.trim();
  if (!hex) return null;
  if (!/^[0-9a-f]{64}$/i.test(hex)) {
    throw new Error('ENCRYPTION_KEY must be 64 hex characters (32 bytes). See .env.example.');
  }
  return Buffer.from(hex, 'hex');
}

export function hasEncryptionKey(): boolean {
  return readKey() !== null;
}

function requireKey(): Buffer {
  const key = readKey();
  if (!key) throw new Error('ENCRYPTION_KEY is not set. See .env.example.');
  return key;
}

export function sealSecret(plaintext: string): string {
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', requireKey(), iv, { authTagLength: TAG_BYTES });
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return [VERSION, iv, cipher.getAuthTag(), ciphertext].map((p) => (typeof p === 'string' ? p : p.toString('base64url'))).join('.');
}

/** Throws when the value was altered or sealed under a different key. */
export function openSecret(sealed: string): string {
  const [version, iv, tag, ciphertext, ...rest] = sealed.split('.');
  if (version !== VERSION || !iv || !tag || ciphertext === undefined || rest.length > 0) {
    throw new Error('Not a sealed secret.');
  }
  const key = requireKey();
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'), { authTagLength: TAG_BYTES });
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(ciphertext, 'base64url')), decipher.final()]).toString('utf8');
  } catch {
    throw new Error('Could not decrypt the secret: it was altered, or ENCRYPTION_KEY changed since it was saved.');
  }
}
