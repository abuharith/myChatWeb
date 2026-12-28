import { GemIcon } from '../components/ui/GemIcon';
import { useScrollMemory } from '../hooks/useScrollMemory';

/**
 * The Media dock tab has no separate vault. Photos, videos, voice notes, files
 * and view-once media live in each chat's Shared media panel, so this screen
 * points there instead of showing a phase teaser.
 */
export function PlaceholderScreen({ id }: { id: string }) {
  const scrollRef = useScrollMemory<HTMLDivElement>('media', id === 'media');
  if (id !== 'media') return null;

  return (
    <div
      ref={scrollRef}
      className="flex h-full items-center justify-center overflow-y-auto px-5 py-16"
    >
      <div className="w-full max-w-lg text-center">
        <GemIcon gem="amber" size={46} socket active />
        <h1 className="mt-4 font-display text-title font-semibold tracking-[-0.01em] text-bone">Media</h1>
        <p className="mt-3 text-balance text-sm leading-relaxed text-bone/60">
          Photos, videos, voice notes, files and view-once media live in each chat. Open a
          chat and look in the Shared media panel.
        </p>
      </div>
    </div>
  );
}
