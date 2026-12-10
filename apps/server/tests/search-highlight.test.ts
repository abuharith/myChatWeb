import { describe, expect, it } from 'vitest';
import { SEARCH_HIGHLIGHT } from '@voidlink/shared';
import { highlightTerms, markSnippetTerms } from '../src/lib/search';

const mark = (text: string) => `${SEARCH_HIGHLIGHT.open}${text}${SEARCH_HIGHLIGHT.close}`;

describe('highlightTerms', () => {
  it('marks every match in one body, not just the first', () => {
    const body = 'café at dawn, café at dusk, then café again';
    const snippet = highlightTerms(body, ['cafe']);

    expect(snippet).toBe(
      `${mark('café')} at dawn, ${mark('café')} at dusk, then ${mark('café')} again`,
    );
    // A body short enough for one window keeps every match and adds no cut.
    expect(snippet.split(SEARCH_HIGHLIGHT.open)).toHaveLength(4);
    expect(snippet).not.toContain('…');
  });

  it('matches a mixed-case query against mixed-case text and keeps the original letters', () => {
    const body = 'Café, CAFÉ and CàFé';
    const snippet = highlightTerms(body, ['CaFe']);

    expect(snippet).toBe(`${mark('Café')}, ${mark('CAFÉ')} and ${mark('CàFé')}`);
  });

  it('marks a word that touches punctuation and leaves the punctuation outside', () => {
    const body = '"café," she said (café); café!';
    const snippet = highlightTerms(body, ['cafe']);

    expect(snippet).toBe(
      `"${mark('café')}," she said (${mark('café')}); ${mark('café')}!`,
    );
    expect(snippet).not.toContain(`,${SEARCH_HIGHLIGHT.open}`);
    expect(snippet).not.toContain(`${SEARCH_HIGHLIGHT.open}"`);
  });

  it('marks whole words only, so a longer word on the same stem stays plain', () => {
    const body = 'Meet at the cafeteria, then the café';
    const snippet = highlightTerms(body, ['cafe']);

    expect(snippet).toBe(`Meet at the cafeteria, then the ${mark('café')}`);
    expect(snippet).not.toContain(mark('cafeteria'));
    expect(snippet).not.toContain(mark('cafe'));
  });

  it('keeps a long snippet short and cuts it on a word boundary', () => {
    const body = `${'filler '.repeat(200)}café ${'tail '.repeat(200)}`;
    const snippet = highlightTerms(body, ['cafe']);

    expect(snippet).toContain(mark('café'));
    expect(snippet.length).toBeLessThan(300);
    expect(snippet).toMatch(/^… /);
    expect(snippet).toMatch(/ …$/);
    // The cut falls between words, never in the middle of one.
    const firstWord = /^… (\S+) /.exec(snippet)?.[1];
    const lastWord = /(\S+) …$/.exec(snippet)?.[1];
    expect(firstWord).toBe('filler');
    expect(lastWord).toBe('tail');
  });

  it('keeps a marked word whole when it sits on the cut', () => {
    const body = `${'a'.repeat(300)} café ${'b'.repeat(300)}`;
    const snippet = highlightTerms(body, ['cafe']);

    expect(snippet).toContain(mark('café'));
    expect(snippet).not.toContain(`${SEARCH_HIGHLIGHT.open}caf${SEARCH_HIGHLIGHT.close}`);
    expect(snippet.length).toBeLessThan(320);
  });

  it('removes the mark ts_headline puts on a longer word', () => {
    const snippet = `… ${mark('cafe')}teria, ${mark('cafeteria')} and ${mark('cafe')} …`;

    expect(markSnippetTerms(snippet, ['cafe'])).toBe(
      `… cafeteria, cafeteria and ${mark('cafe')} …`,
    );
  });

  it('marks a whole word in a ts_headline fragment that arrived unmarked', () => {
    const snippet = '… un café très fort …';

    expect(markSnippetTerms(snippet, ['cafe'])).toBe(`… un ${mark('café')} très fort …`);
  });

  it('cuts a long body with no whole-word match instead of returning all of it', () => {
    const body = `${'cafeteria '.repeat(100)}end`;
    const snippet = highlightTerms(body, ['cafe']);

    expect(snippet).not.toContain(SEARCH_HIGHLIGHT.open);
    expect(snippet.length).toBeLessThan(300);
    expect(snippet).toMatch(/ …$/);
    expect(snippet.startsWith('cafeteria ')).toBe(true);
  });
});
