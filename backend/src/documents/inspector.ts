import { createCipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { connect } from 'node:net';
import type { FileFormat } from './crypto.js';

export type Verdict = { outcome: 'clean' | 'blocked'; engine: string };
export interface Inspection {
  attemptId: string;
  mediaType: FileFormat;
  digest: string;
  content: Buffer;
}
export interface Inspector {
  inspect(input: Inspection): Promise<Verdict>;
}

function sign(key: Buffer, values: (string | number)[]) {
  return createHmac('sha256',key).update(JSON.stringify(values)).digest();
}

// One private, administrator-configured local socket per request. No filenames,
// personal data, credentials or network destinations are supplied by the client.
export class LocalInspector implements Inspector {
  constructor(private readonly endpoint: string, private readonly key: Buffer) {
    const valid = process.platform === 'win32'
      ? /^\\\\\.\\pipe\\[A-Za-z0-9_.-]{1,100}$/.test(endpoint)
      : endpoint.startsWith('/') && !endpoint.includes('\0') && Buffer.byteLength(endpoint) <= 100;
    if (!valid || key.length !== 32) throw new Error('Invalid inspection configuration');
  }

  inspect(input: Inspection): Promise<Verdict> {
    const { attemptId, mediaType, digest, content } = input;
    const size = content.length;
    const nonce = randomBytes(12);
    const transportKey = hkdfSync('sha256', this.key, attemptId, 'finrobis.inspector.content.v1',32);
    const cipher = createCipheriv('aes-256-gcm',Buffer.from(transportKey),nonce);
    cipher.setAAD(Buffer.from(JSON.stringify(['inspect-v1',attemptId,mediaType,digest,size])));
    const encrypted = Buffer.concat([cipher.update(content),cipher.final()]);
    const header = JSON.stringify({ attemptId,mediaType,digest,size,iv: nonce.toString('hex'),
      tag: cipher.getAuthTag().toString('hex') }) + '\n';
    return new Promise((resolve,reject) => {
      const socket = connect({ path: this.endpoint });
      const close = () => { clearTimeout(timer); socket.destroy(); };
      const fail = () => { close(); reject(new Error('Inspection unavailable')); };
      const timer = setTimeout(fail,30_000);
      let reply = Buffer.alloc(0);
      socket.once('error',fail);
      socket.once('connect',() => { socket.write(header); socket.write(encrypted); });
      socket.on('data',(chunk: Buffer) => {
        if (reply.length + chunk.length > 2048) return fail();
        reply = Buffer.concat([reply,chunk]);
      });
      socket.once('end',() => {
        try {
          const { outcome,engine,mac: responseMac } = JSON.parse(reply.toString('utf8'));
          if ((outcome !== 'clean' && outcome !== 'blocked') || typeof engine !== 'string' ||
              !/^[\w.:-]{1,100}$/.test(engine) || typeof responseMac !== 'string' ||
              !/^[a-f0-9]{64}$/.test(responseMac) ||
              !timingSafeEqual(Buffer.from(responseMac,'hex'),sign(this.key,['result-v1',attemptId,digest,outcome,engine]))) {
            return fail();
          }
          close();
          resolve({ outcome,engine });
        } catch {
          fail();
        }
      });
    });
  }
}
