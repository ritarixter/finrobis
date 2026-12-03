import { createCipheriv, createDecipheriv, createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { Secret, TOTP } from 'otpauth';

const scryptOptions = { N: 65536, r: 8, p: 2, maxmem: 80 * 1024 * 1024 };
const dummySalt = randomBytes(16);
const dummyDigest = randomBytes(32);

function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 32, scryptOptions, (error, digest) => {
      if (error) reject(error);
      else resolve(digest);
    });
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const digest = await derive(password, salt);
  return [salt, digest].map((part) => part.toString('base64url')).join('.');
}

export async function verifyPassword(password: string, stored: string | undefined): Promise<boolean> {
  const [salt, digest] = stored?.split('.') ?? [];
  const expected = digest ? Buffer.from(digest, 'base64url') : dummyDigest;
  const actual = await derive(password, salt ? Buffer.from(salt, 'base64url') : dummySalt);
  return expected.length === actual.length && timingSafeEqual(expected, actual) && stored !== undefined;
}

export function digestToken(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function sealTotp(secret: string, key: Buffer, context: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(context));
  const ciphertext = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return [iv, ciphertext, cipher.getAuthTag()].map((part) => part.toString('base64url')).join('.');
}

export function openTotp(stored: string, key: Buffer, context: string): string {
  const [iv, ciphertext, tag] = stored.split('.');
  if (!iv || !ciphertext || !tag) throw new Error('Invalid encrypted TOTP record');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(ciphertext, 'base64url')), decipher.final()]).toString('utf8');
}

export function verifyTotp(secret: string, token: string, timestamp = Date.now()): number | null {
  const period = 30;
  const totp = new TOTP({ secret: Secret.fromBase32(secret), period });
  const delta = totp.validate({ token, timestamp, window: 1 });
  return delta === null ? null : Math.floor(timestamp / (period * 1000)) + delta;
}
