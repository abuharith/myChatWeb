import { describe, expect, it } from 'vitest';
import { extractLinks, linksToPreview, safeLinkUrl } from '@voidlink/shared';

describe('message link extraction (WP-F F4)', () => {
  it('finds http and https links with their positions and trims sentence punctuation', () => {
    const body = 'See https://news.example/story, and (http://other.example/a?b=1).';
    const links = extractLinks(body);
    expect(links.map((link) => link.url)).toEqual([
      'https://news.example/story',
      'http://other.example/a?b=1',
    ]);
    for (const link of links) {
      expect(body.slice(link.start, link.end)).toBe(link.url);
    }
  });

  it('keeps brackets that belong to the link and drops unmatched closing ones', () => {
    const url = 'https://wiki.example/Page_(film)';
    expect(extractLinks(`Read ${url}.`)[0]?.url).toBe(url);
    expect(extractLinks('See https://news.example/story)')[0]?.url).toBe(
      'https://news.example/story',
    );
  });

  it('never treats other schemes, credentials or overlong text as links', () => {
    expect(extractLinks('javascript:alert(1)')).toEqual([]);
    expect(extractLinks('data:text/html,<b>hi</b>')).toEqual([]);
    expect(extractLinks('file:///etc/passwd')).toEqual([]);
    expect(extractLinks('ftp://example.com/file')).toEqual([]);
    expect(extractLinks('https://user:pass@news.example/')).toEqual([]);
    expect(safeLinkUrl(`https://news.example/${'a'.repeat(2100)}`)).toBeNull();
  });

  it('gives at most three unique preview links in order', () => {
    expect(
      linksToPreview(
        'one https://a.example/1 two https://b.example/2 three https://a.example/1 four https://c.example/3 five https://d.example/4',
      ),
    ).toEqual([
      'https://a.example/1',
      'https://b.example/2',
      'https://c.example/3',
    ]);
  });
});
