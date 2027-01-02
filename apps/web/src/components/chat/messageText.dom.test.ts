// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { MessageText } from './MessageText';

describe('mention highlight (WP-F F7)', () => {
  afterEach(() => {
    cleanup();
  });

  it('chips a mention of the signed-in person and leaves other mentions plain gold', () => {
    render(React.createElement(MessageText, { body: 'hi @dana and @rune', highlight: 'dana' }));

    const mine = screen.getByText('@dana');
    expect(mine.getAttribute('data-mention-me')).toBe('true');
    expect(mine.className).toContain('font-semibold');
    expect(mine.className).toContain('bg-[color:rgba(201,162,39,0.22)]');

    const other = screen.getByText('@rune');
    expect(other.getAttribute('data-mention-me')).toBeNull();
    expect(other.className).not.toContain('font-semibold');
  });

  it('matches the name without regard to case and keeps e-mail addresses plain text', () => {
    render(
      React.createElement(MessageText, {
        body: 'ask @Ashka about me@ashka.test',
        highlight: 'ashka',
      }),
    );

    const mention = screen.getByText('@Ashka');
    expect(mention.getAttribute('data-mention-me')).toBe('true');
    expect(screen.queryByText(/me@ashka/)).toBeTruthy();
    expect(document.querySelectorAll('[data-mention-me="true"]')).toHaveLength(1);
  });

  it('does not chip mentions when no highlight is given (direct chats)', () => {
    render(React.createElement(MessageText, { body: 'hi @dana' }));
    expect(screen.getByText('@dana').getAttribute('data-mention-me')).toBeNull();
  });

  it('still turns links into anchors next to a mention chip', () => {
    render(
      React.createElement(MessageText, {
        body: 'see https://example.test , @dana',
        highlight: 'dana',
      }),
    );
    const link = screen.getByRole('link');
    expect(link.getAttribute('href')).toBe('https://example.test');
    expect(link.getAttribute('rel')).toContain('noopener');
    expect(screen.getByText('@dana').getAttribute('data-mention-me')).toBe('true');
  });
});
