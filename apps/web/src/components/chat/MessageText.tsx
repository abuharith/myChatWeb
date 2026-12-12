import { splitMentions } from '../../lib/mentions';

/**
 * Message text with `@username` runs marked in gold. It renders text nodes, not
 * HTML, so a sender can never inject markup through a mention.
 */
export function MessageText({ body }: { body: string }) {
  return (
    <span data-testid="message-text">
      {splitMentions(body).map((part, index) =>
        part.mention ? (
          <span key={index} className="font-medium text-[color:var(--titan-gold-300)]">
            {part.text}
          </span>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </span>
  );
}
