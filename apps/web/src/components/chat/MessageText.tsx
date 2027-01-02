import type { ReactNode } from 'react';
import { extractLinks } from '@voidlink/shared';
import { splitMentions } from '../../lib/mentions';

/**
 * `@username` runs marked in gold. It renders text nodes, not HTML, so a
 * sender can never inject markup through a mention.
 */
function MentionText({ text }: { text: string }) {
  return (
    <>
      {splitMentions(text).map((part, index) =>
        part.mention ? (
          <span key={index} className="font-medium text-[color:var(--titan-gold-300)]">
            {part.text}
          </span>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </>
  );
}

/**
 * Message text with plain http(s) links as anchors and `@username` runs in
 * gold. Other schemes are never turned into links, and every anchor opens in a
 * new tab without opener access or referrer.
 */
export function MessageText({ body }: { body: string }) {
  const links = extractLinks(body);
  if (links.length === 0) {
    return (
      <span data-testid="message-text">
        <MentionText text={body} />
      </span>
    );
  }

  const parts: ReactNode[] = [];
  let cursor = 0;
  links.forEach((link, index) => {
    if (link.start > cursor) {
      parts.push(<MentionText key={`text-${index}`} text={body.slice(cursor, link.start)} />);
    }
    parts.push(
      <a
        key={`link-${index}`}
        href={link.url}
        target="_blank"
        rel="noopener noreferrer nofollow"
        className="break-all font-medium text-[color:var(--titan-gold-300)] underline underline-offset-2 hover:brightness-125"
      >
        {body.slice(link.start, link.end)}
      </a>,
    );
    cursor = link.end;
  });
  if (cursor < body.length) {
    parts.push(<MentionText key="text-tail" text={body.slice(cursor)} />);
  }
  return <span data-testid="message-text">{parts}</span>;
}
