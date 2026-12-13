import { createHash } from 'node:crypto';
import { decrypt, encrypt, keyRing, rewrap } from '../key-management/envelope.js';
import type { KeyRing } from '../key-management/envelope.js';
import { ServiceUnavailableException } from '@nestjs/common';

export const fileFormats = ['application/pdf','image/jpeg','image/png'] as const;
export type FileFormat = (typeof fileFormats)[number];

export interface DocumentPolicy extends KeyRing {
  maxBytes: number;
  formats: FileFormat[];
}

export function documentPolicy(env: NodeJS.ProcessEnv, authKey?: Buffer): DocumentPolicy | undefined {
  const setting = env.DOCUMENT_KEYS?.trim();
  if (!setting && !env.DOCUMENT_MAX_BYTES && !env.DOCUMENT_FORMATS) return;
  const maxBytes = Number(env.DOCUMENT_MAX_BYTES);
  const formats = (env.DOCUMENT_FORMATS ?? '').split(',').map(s => s.trim()) as FileFormat[];
  if (!setting || !Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 10485760 ||
    !formats.every(f => fileFormats.includes(f))) throw new Error('Invalid document intake policy');
  return { ...keyRing(setting,authKey ? [authKey] : []), maxBytes, formats };
}

export interface FileIdentity {
  id: string;
  clientId: string;
  requestId: string;
  revision: number;
  mediaType: FileFormat;
  digest: string;
}

export interface Envelope extends FileIdentity {
  keyId: string;
  wrappedKey: Buffer;
  ciphertext: Buffer;
}

function context(meta: FileIdentity, purpose: string) {
  return Buffer.from(JSON.stringify(['finrobis.document.v1', purpose, meta.id, meta.clientId,
    meta.requestId, meta.revision, meta.mediaType, meta.digest]));
}

export function sha256(bytes: Buffer) {
  return createHash('sha256').update(bytes).digest('hex');
}

export function encryptFile(meta: FileIdentity, plain: Buffer, policy: DocumentPolicy) {
  return encrypt(plain,policy,purpose => context(meta,purpose));
}

export function decryptFile(file: Envelope, policy: DocumentPolicy) {
  const content = decrypt(file,policy,purpose => context(file,purpose));
  if (sha256(content) !== file.digest) throw new ServiceUnavailableException();
  return content;
}

export function rewrapFile(file: Omit<Envelope,'ciphertext'>, policy: DocumentPolicy) {
  return rewrap(file,policy,purpose => context(file,purpose));
}
