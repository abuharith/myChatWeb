import type { LinkPreviewDTO } from '@voidlink/shared';

/**
 * Link preview cards inside a message bubble (WP-F F4). The whole card opens
 * the link in a new tab. Images are copies stored by our server, so opening a
 * chat never tells the linked site who read it.
 */
export function LinkPreviews({ previews }: { previews: LinkPreviewDTO[] }) {
  if (previews.length === 0) return null;
  return (
    <span data-testid="link-previews" className="mt-2 flex flex-col gap-1.5">
      {previews.map((preview) => (
        <a
          key={preview.id}
          href={preview.url}
          target="_blank"
          rel="noopener noreferrer nofollow"
          className="block overflow-hidden rounded-lg border border-[color:var(--hairline)] bg-black/20 no-underline transition-colors hover:border-[color:var(--titan-gold-500)]/60"
        >
          {preview.imageUrl ? (
            <img
              src={preview.imageUrl}
              alt=""
              loading="lazy"
              className="block h-36 w-full object-cover"
            />
          ) : null}
          <span className="block px-2.5 py-2">
            {preview.siteName ? (
              <span className="block text-xs font-medium tracking-wide text-bone/65">
                {preview.siteName}
              </span>
            ) : null}
            {preview.title ? (
              <span className="mt-0.5 line-clamp-2 block text-sm font-medium text-bone">
                {preview.title}
              </span>
            ) : null}
            {preview.description ? (
              <span className="mt-0.5 line-clamp-2 block text-xs leading-relaxed text-bone/65">
                {preview.description}
              </span>
            ) : null}
          </span>
        </a>
      ))}
    </span>
  );
}
