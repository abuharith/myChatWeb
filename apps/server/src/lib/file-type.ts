/**
 * Minimal content sniffing for uploaded files. The declared MIME type is chosen
 * by the client, so the server reads the first bytes of the object and checks
 * that the real content belongs to the allowed type before it becomes an
 * attachment. No external package or file name is trusted.
 */
function ascii(buffer: Buffer, start: number, length: number): string {
  return buffer.subarray(start, start + length).toString('latin1');
}

function startsWith(buffer: Buffer, bytes: number[]): boolean {
  if (buffer.length < bytes.length) return false;
  return bytes.every((byte, index) => buffer[index] === byte);
}

function isIsoBmff(buffer: Buffer): boolean {
  return buffer.length >= 12 && ascii(buffer, 4, 4) === 'ftyp';
}

function isoBmffMime(buffer: Buffer): string | null {
  if (!isIsoBmff(buffer)) return null;
  const brandAt = (offset: number) => ascii(buffer, offset, 4).trim().toLowerCase();
  const major = brandAt(8);
  const brands = new Set<string>([major]);
  for (let offset = 16; offset + 4 <= Math.min(buffer.length, 128); offset += 4) {
    brands.add(brandAt(offset));
  }
  if (brands.has('avif') || brands.has('avis')) return 'image/avif';
  if (major === 'qt') return 'video/quicktime';
  if (major === 'm4a' || major === 'm4b' || major === 'f4a') return 'audio/mp4';
  return 'video/mp4';
}

const HTML_START =
  /^\s*(?:<!doctype\s+html|<html\b|<head\b|<body\b|<script\b|<\?xml\b|<svg\b)/i;

function looksLikeText(buffer: Buffer): boolean {
  for (const byte of buffer) {
    if (byte === 0) return false;
    // Allow tab, line feed, vertical tab, form feed and carriage return only.
    if (byte < 0x09 || (byte > 0x0d && byte < 0x20)) return false;
  }
  return true;
}

/**
 * Returns the MIME family the bytes really look like, or null when nothing
 * allowed matches. HTML, XML and SVG text is reported as `text/html` so a
 * text/plain upload of markup is rejected.
 */
export function sniffMimeType(buffer: Buffer): string | null {
  if (buffer.length === 0) return null;

  if (startsWith(buffer, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  const head = ascii(buffer, 0, 12);
  if (head.startsWith('GIF87a') || head.startsWith('GIF89a')) return 'image/gif';
  if (head.startsWith('RIFF') && ascii(buffer, 8, 4) === 'WEBP') return 'image/webp';
  if (head.startsWith('RIFF') && ascii(buffer, 8, 4) === 'WAVE') return 'audio/wav';

  const iso = isoBmffMime(buffer);
  if (iso) return iso;

  // Matroska/WebM share one container; video/webm is treated as the family and
  // audio/webm is accepted for it in matchesDeclaredMime.
  if (startsWith(buffer, [0x1a, 0x45, 0xdf, 0xa3])) return 'video/webm';
  if (head.startsWith('OggS')) return 'audio/ogg';
  if (head.startsWith('%PDF-')) return 'application/pdf';
  if (
    startsWith(buffer, [0x50, 0x4b, 0x03, 0x04]) ||
    startsWith(buffer, [0x50, 0x4b, 0x05, 0x06]) ||
    startsWith(buffer, [0x50, 0x4b, 0x07, 0x08])
  ) {
    return 'application/zip';
  }

  if (head.startsWith('ID3')) return 'audio/mpeg';
  if (buffer.length >= 2 && buffer[0] === 0xff && (buffer[1]! & 0xe0) === 0xe0) {
    // MPEG audio layer bits are non-zero; ADTS AAC has layer 00. Check AAC first.
    if ((buffer[1]! & 0xf6) === 0xf0) return 'audio/aac';
    if ((buffer[1]! & 0x06) !== 0) return 'audio/mpeg';
  }

  if (looksLikeText(buffer)) {
    const text = buffer.subarray(0, 512).toString('utf8');
    if (HTML_START.test(text)) return 'text/html';
    return 'text/plain';
  }
  return null;
}

/** True when the bytes belong to the declared allow-listed MIME type. */
export function matchesDeclaredMime(buffer: Buffer, declaredMime: string): boolean {
  const declared = (declaredMime.split(';')[0] ?? '').trim().toLowerCase();
  // audio/x-m4a is the older name for the same MP4 audio container.
  const canonical = declared === 'audio/x-m4a' ? 'audio/mp4' : declared;
  const sniffed = sniffMimeType(buffer);
  if (!sniffed) return false;
  if (sniffed === canonical) return true;
  // Containers that do not carry a reliable audio/video flag in the first bytes.
  if (canonical === 'audio/mp4' && sniffed === 'video/mp4') return true;
  if (canonical === 'audio/webm' && sniffed === 'video/webm') return true;
  return false;
}
