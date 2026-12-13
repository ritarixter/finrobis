import { BadRequestException, HttpException, Injectable, ServiceUnavailableException, UnsupportedMediaTypeException } from '@nestjs/common';
import type { Request } from 'express';
import type { DocumentPolicy, FileFormat } from './crypto.js';

const png = Buffer.from('89504e470d0a1a0a','hex');
const pngEnd = Buffer.from('0000000049454e44ae426082','hex');

// These checks only reject obvious format mismatches. A matching file is
// untrusted and still needs a verdict from the isolated inspection service.
function detectFormat(bytes: Buffer): FileFormat {
  if (bytes.length > 44 && bytes.subarray(0,8).equals(png) &&
    bytes.subarray(12,16).toString('latin1') === 'IHDR' && bytes.subarray(-12).equals(pngEnd)) return 'image/png';
  if (bytes.length > 10 && bytes.readUIntBE(0,3) === 0xffd8ff && bytes.readUInt16BE(bytes.length-2) === 0xffd9) return 'image/jpeg';
  if (/^%PDF-[12]\.\d/.test(bytes.subarray(0,8).toString('latin1')) &&
      /%%EOF[\r\n\t ]*$/.test(bytes.subarray(-64).toString('latin1'))) return 'application/pdf';
  throw new UnsupportedMediaTypeException();
}

@Injectable()
export class DocumentIntake {
  private inFlight = 0;

  // Limit the full lifetime of the buffer, including validation and encryption.
  async receive<T>(req: Request, policy: DocumentPolicy, save: (bytes: Buffer, type: FileFormat) => Promise<T>) {
    if (!req.is('application/octet-stream') || (req.headers['content-encoding'] ?? 'identity') !== 'identity') {
      throw new UnsupportedMediaTypeException();
    }
    const length = Number(req.headers['content-length']);
    if (!Number.isSafeInteger(length) || length < 1) throw new BadRequestException();
    if (length > policy.maxBytes) throw new HttpException('',413);
    if (this.inFlight >= 4) throw new ServiceUnavailableException();
    this.inFlight++;
    const bytes = Buffer.alloc(length);
    const timeout = setTimeout(() => req.destroy(),30_000);
    try {
      let offset = 0;
      try {
        for await (const part of req) {
          if (!Buffer.isBuffer(part) || offset + part.length > length) throw new BadRequestException();
          offset += part.copy(bytes,offset);
        }
      } catch {
        throw new BadRequestException();
      } finally {
        clearTimeout(timeout);
      }
      if (offset !== length) throw new BadRequestException();
      const format = detectFormat(bytes);
      if (!policy.formats.includes(format)) throw new UnsupportedMediaTypeException();
      return await save(bytes,format);
    } finally {
      bytes.fill(0);
      this.inFlight--;
    }
  }
}
