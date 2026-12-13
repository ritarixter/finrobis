import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { ServiceUnavailableException } from '@nestjs/common';

export interface KeyRing {
  active: string;
  keys: ReadonlyMap<string,Buffer>;
}

export function keyRing(setting: string, reserved: Buffer[] = []): KeyRing {
  const keys = new Map<string,Buffer>();
  for (const item of setting.split(',')) {
    const parts = /^([a-zA-Z0-9_.-]{1,48}):([a-zA-Z0-9_-]{43})$/.exec(item.trim());
    if (!parts) throw new Error('Invalid key ring entry');
    const id = parts[1]!;
    const key = Buffer.from(parts[2]!, 'base64url');
    if (key.toString('base64url') !== parts[2] || keys.has(id) ||
        [...reserved,...keys.values()].some(k => key.equals(k))) {
      throw new Error('Encryption keys must be canonical and distinct for each purpose');
    }
    keys.set(id,key);
  }
  return { active: keys.keys().next().value!, keys };
}

export type Binding = (purpose: string) => Buffer;
export type WrappedKey = { keyId: string; wrappedKey: Buffer };
export type Sealed = WrappedKey & { ciphertext: Buffer };

function seal(plain: Buffer, key: Buffer, aad: Buffer) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm',key,iv);
  cipher.setAAD(aad);
  const body = Buffer.concat([cipher.update(plain),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),body]);
}

function open(value: Buffer, key: Buffer | undefined, aad: Buffer) {
  if (!key) throw new ServiceUnavailableException();
  try {
    const decipher = createDecipheriv('aes-256-gcm',key,value.subarray(0,12));
    decipher.setAAD(aad);
    decipher.setAuthTag(value.subarray(12,28));
    return Buffer.concat([decipher.update(value.subarray(28)),decipher.final()]);
  } catch {
    throw new ServiceUnavailableException();
  }
}

export function encrypt(plain: Buffer, ring: KeyRing, bind: Binding): Sealed {
  const dataKey = randomBytes(32);
  try {
    return {
      keyId: ring.active,
      wrappedKey: seal(dataKey,ring.keys.get(ring.active)!,bind('key:' + ring.active)),
      ciphertext: seal(plain,dataKey,bind('content')),
    };
  } finally {
    dataKey.fill(0);
  }
}

export function decrypt(source: Sealed, ring: KeyRing, bind: Binding): Buffer {
  const key = open(source.wrappedKey,ring.keys.get(source.keyId),bind('key:' + source.keyId));
  try {
    return open(source.ciphertext,key,bind('content'));
  } finally {
    key.fill(0);
  }
}

export function rewrap(source: WrappedKey, ring: KeyRing, bind: Binding): Buffer {
  const key = open(source.wrappedKey,ring.keys.get(source.keyId),bind('key:' + source.keyId));
  try {
    return seal(key,ring.keys.get(ring.active)!,bind('key:' + ring.active));
  } finally {
    key.fill(0);
  }
}
