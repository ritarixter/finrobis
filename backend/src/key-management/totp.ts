import { ServiceUnavailableException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { openTotp } from '../auth/crypto.js';

export function totpKeyId(key: Buffer) {
  return createHash('sha256').update('finrobis.totp.key.v1').update(key).digest('hex').slice(0,32);
}

export function readTotp(stored: string, context: string, keyId: string | null, keys: Buffer[]) {
  for (const key of keys) {
    if (keyId && totpKeyId(key) !== keyId) continue;
    try {
      return openTotp(stored,key,context);
    } catch {
      // Older rows have no key id. Try only the explicitly configured previous keys.
    }
  }
  throw new ServiceUnavailableException('Authentication unavailable');
}
