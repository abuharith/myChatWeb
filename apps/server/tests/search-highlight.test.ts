import { describe, expect, it } from 'vitest';
import { SEARCH_HIGHLIGHT } from '@voidlink/shared';
import { highlightTerms } from '../src/lib/search';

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
});
