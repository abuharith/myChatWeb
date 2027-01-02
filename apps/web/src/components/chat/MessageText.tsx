import type { ReactNode } from 'react';
import { extractLinks } from '@voidlink/shared';
import { splitMentions } from '../../lib/mentions';

/**
 * `@username` runs marked in gold. A mention of the signed-in person (WP-F F7,
 * group chats) gets a stronger chip so it stands out from other mentions. It
 * renders text nodes, not HTML, so a sender can never inject markup.
 */
function MentionText({ text, highlight }: { text: string; highlight?: string }) {
  const mine = highlight ? `@${highlight.toLowerCase()}` : null;
  return (
    <>
      {splitMentions(text).map((part, index) => {
        if (!part.mention) return <span key={index}>{part.text}</span>;
        const forMe = mine !== null && part.text.toLowerCase() === mine;
        return (
          <span
            key={index}
            data-mention-me={forMe ? 'true' : undefined}
            className={
              forMe
                ? 'rounded bg-[color:rgba(201,162,39,0.22)] px-0.5 font-semibold text-[color:var(--titan-gold-300)]'
                : 'font-medium text-[color:var(--titan-gold-300)]'
            }
          >
            {part.text}
          </span>
        );
      })}
    </>
  );
}

/**
 * Message text with plain http(s) links as anchors and `@username` runs in
 * gold. `highlight` is the signed-in username; that mention gets the chip.
 * Other schemes are never turned into links, and every anchor opens in a new
 * tab without opener access or referrer.
 */
export function MessageText({ body, highlight }: { body: string; highlight?: string }) {
  const links = extractLinks(body);
  if (links.length === 0) {
    return (
      <span data-testid="message-text">
        <MentionText text={body} highlight={highlight} />
      </span>
    );
  }

  const parts: ReactNode[] = [];
  let cursor = 0;
  links.forEach((link, index) => {
    if (link.start > cursor) {
      parts.push(
        <MentionText
          key={`text-${index}`}
          text={body.slice(cursor, link.start)}
          highlight={highlight}
        />,
      );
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
    parts.push(<MentionText key="text-tail" text={body.slice(cursor)} highlight={highlight} />);
  }
  return <span data-testid="message-text">{parts}</span>;
}
