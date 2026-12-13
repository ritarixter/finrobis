import { expect,it } from '@jest/globals';
import { createDecipheriv,createHmac,hkdfSync,randomBytes,randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { decryptFile,documentPolicy,encryptFile,rewrapFile,sha256 } from '../dist/documents/crypto.js';
import { LocalInspector } from '../dist/documents/inspector.js';

it('protects the content, identity and key binding during document key rotation', () => {
  const key = randomBytes(32);
  const v1 = 'v1:' + key.toString('base64url');
  const v2 = 'v2:' + randomBytes(32).toString('base64url');
  const settings = { DOCUMENT_KEYS: v1,DOCUMENT_MAX_BYTES: '1000',DOCUMENT_FORMATS: 'image/png' };
  expect(() => documentPolicy(settings,key)).toThrow();
  expect(() => documentPolicy({ ...settings,DOCUMENT_KEYS: v1 + ',' + v1 })).toThrow();
  const policy = documentPolicy(settings);
  const content = randomBytes(50);
  const meta = { id: randomUUID(),clientId: randomUUID(),requestId: randomUUID(),revision: 1,
    mediaType: 'image/png',digest: sha256(content) };
  const first = { ...meta,...encryptFile(meta,content,policy) };
  expect(decryptFile(first,policy)).toEqual(content);
  for (const mismatch of [{ id: randomUUID() },{ clientId: randomUUID() },{ revision: 2 },{ ciphertext: randomBytes(78) }]) {
    expect(() => decryptFile({ ...first,...mismatch },policy)).toThrow();
  }
  const next = documentPolicy({ ...settings,DOCUMENT_KEYS: v2 + ',' + v1 });
  const onlyV2 = documentPolicy({ ...settings,DOCUMENT_KEYS: v2 });
  const second = { ...first,keyId: next.active,wrappedKey: rewrapFile(first,next) };
  expect(decryptFile(second,onlyV2)).toEqual(content);
  expect(() => decryptFile(first,onlyV2)).toThrow();
});

it('uses encrypted local transport and refuses a verdict for a different attempt', async () => {
  const channel = process.platform === 'win32' ? '\\\\.\\pipe\\scan-' + randomUUID() : join(tmpdir(),randomUUID());
  const key = randomBytes(32);
  const scanner = new LocalInspector(channel,key);
  const content = randomBytes(128);
  const digest = sha256(content);
  const request = { attemptId: randomUUID(),mediaType: 'image/png',digest,content };
  let observed;
  let stale = true;
  const server = createServer(socket => {
    let buffered = Buffer.alloc(0);
    socket.on('data',chunk => {
      buffered = Buffer.concat([buffered,chunk]);
      const split = buffered.indexOf(10);
      if (split < 0) return;
      const header = JSON.parse(buffered.subarray(0,split));
      const { attemptId,mediaType,iv,tag,size } = header;
      const payload = buffered.subarray(split+1);
      if (payload.length < size) return;
      const aes = Buffer.from(hkdfSync('sha256',key,attemptId,'finrobis.inspector.content.v1',32));
      const decipher = createDecipheriv('aes-256-gcm',aes,Buffer.from(iv,'hex'));
      decipher.setAuthTag(Buffer.from(tag,'hex'));
      decipher.setAAD(Buffer.from(JSON.stringify(['inspect-v1',attemptId,mediaType,digest,size])));
      observed = { wire: buffered, clear: Buffer.concat([decipher.update(payload),decipher.final()]) };
      const outcome = 'clean';
      const engine = 'local-fixture';
      const mac = createHmac('sha256',key).update(JSON.stringify(['result-v1',stale ? randomUUID() : attemptId,digest,outcome,engine])).digest('hex');
      socket.end(JSON.stringify({ outcome,engine,mac }));
    });
  });
  server.listen(channel);
  await once(server,'listening');
  try {
    await expect(scanner.inspect(request)).rejects.toThrow('Inspection unavailable');
    stale = false;
    await expect(scanner.inspect({ ...request,attemptId: randomUUID() })).resolves.toMatchObject({ outcome: 'clean' });
    expect(observed.wire.includes(content)).toBe(false);
    expect(observed.clear).toEqual(content);
  } finally {
    server.close();
  }
},10000);
