import { describe, expect, it } from 'vitest';
import { matchesDeclaredMime, sniffMimeType } from '../src/lib/file-type';

const bytes = (...values: number[]) => Buffer.from(values);

describe('upload content sniffing', () => {
  it('recognises the allowed image, video, audio, PDF and ZIP headers', () => {
    expect(sniffMimeType(bytes(0xff, 0xd8, 0xff, 0xe0, 0x00))).toBe('image/jpeg');
    expect(sniffMimeType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00))).toBe(
      'image/png',
    );
    expect(sniffMimeType(Buffer.from('GIF89a......'))).toBe('image/gif');
    expect(sniffMimeType(Buffer.from('RIFF....WEBPVP8 '))).toBe('image/webp');
    expect(sniffMimeType(Buffer.from('RIFF....WAVEfmt '))).toBe('audio/wav');
    expect(sniffMimeType(Buffer.concat([bytes(0, 0, 0, 20), Buffer.from('ftypavif'), bytes(0, 0, 0, 0)]))).toBe(
      'image/avif',
    );
    expect(sniffMimeType(Buffer.concat([bytes(0, 0, 0, 20), Buffer.from('ftypqt  '), bytes(0, 0, 0, 0)]))).toBe(
      'video/quicktime',
    );
    expect(
      sniffMimeType(Buffer.concat([bytes(0, 0, 0, 20), Buffer.from('ftypM4A '), bytes(0, 0, 0, 0)])),
    ).toBe('audio/mp4');
    expect(sniffMimeType(bytes(0x1a, 0x45, 0xdf, 0xa3, 0x01))).toBe('video/webm');
    expect(sniffMimeType(Buffer.from('OggS........'))).toBe('audio/ogg');
    expect(sniffMimeType(Buffer.from('%PDF-1.4'))).toBe('application/pdf');
    expect(sniffMimeType(bytes(0x50, 0x4b, 0x03, 0x04, 0x14))).toBe('application/zip');
    expect(sniffMimeType(Buffer.from('ID3\x04\x00\x00'))).toBe('audio/mpeg');
    expect(sniffMimeType(bytes(0xff, 0xfb, 0x90, 0x64))).toBe('audio/mpeg');
    expect(sniffMimeType(bytes(0xff, 0xf1, 0x50, 0x80))).toBe('audio/aac');
  });

  it('distinguishes plain text from HTML/SVG markup and rejects binary junk', () => {
    expect(sniffMimeType(Buffer.from('hello world\n'))).toBe('text/plain');
    expect(sniffMimeType(Buffer.from('  <!DOCTYPE html><html></html>'))).toBe('text/html');
    expect(sniffMimeType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBe(
      'text/html',
    );
    expect(sniffMimeType(bytes(0x00, 0x01, 0x02, 0x03, 0x04))).toBeNull();
  });

  it('accepts only the declared type and the shared audio/video containers', () => {
    const png = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    expect(matchesDeclaredMime(png, 'image/png')).toBe(true);
    expect(matchesDeclaredMime(png, 'image/jpeg')).toBe(false);
    expect(matchesDeclaredMime(Buffer.from('<html></html>'), 'image/png')).toBe(false);
    expect(matchesDeclaredMime(Buffer.from('<html></html>'), 'text/plain')).toBe(false);
    expect(matchesDeclaredMime(Buffer.from('plain text'), 'text/plain')).toBe(true);
    expect(matchesDeclaredMime(bytes(0x1a, 0x45, 0xdf, 0xa3), 'audio/webm')).toBe(true);
    expect(matchesDeclaredMime(bytes(0x1a, 0x45, 0xdf, 0xa3), 'video/webm')).toBe(true);
    expect(
      matchesDeclaredMime(
        Buffer.concat([bytes(0, 0, 0, 20), Buffer.from('ftypM4A '), bytes(0, 0, 0, 0)]),
        'audio/mp4',
      ),
    ).toBe(true);
  });

  it('accepts audio/x-m4a as the same container as audio/mp4', () => {
    const m4a = Buffer.concat([bytes(0, 0, 0, 20), Buffer.from('ftypM4A '), bytes(0, 0, 0, 0)]);
    const isomAudio = Buffer.concat([bytes(0, 0, 0, 20), Buffer.from('ftypisom'), bytes(0, 0, 0, 0)]);
    expect(matchesDeclaredMime(m4a, 'audio/x-m4a')).toBe(true);
    expect(matchesDeclaredMime(isomAudio, 'audio/x-m4a')).toBe(true);
    expect(matchesDeclaredMime(m4a, 'audio/x-m4a;codecs=mp4a.40.2')).toBe(true);
    expect(matchesDeclaredMime(Buffer.from('not audio'), 'audio/x-m4a')).toBe(false);
  });
});
