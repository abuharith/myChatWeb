import { useEffect, useRef, useState } from 'react';
import type { StoryVisibility } from '@voidlink/shared';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { uploadMediaWithId } from '../../lib/media';
import { GEMS, type GemKey } from '../../lib/gems';
import { useStoriesStore } from '../../store/stories';

const VISIBILITIES: Array<{ value: StoryVisibility; label: string }> = [
  { value: 'CONTACTS', label: 'Contacts' },
  { value: 'CLOSE_CIRCLE', label: 'Close circle' },
  { value: 'ONLY_ME', label: 'Only me' },
];

const BACKGROUNDS = ['emerald', 'violet', 'amber', 'crimson'];

export interface StoryComposerProps {
  open: boolean;
  onClose: () => void;
}

/** Text stories post as they are; a photo or video is uploaded before posting. */
export function StoryComposer({ open, onClose }: StoryComposerProps) {
  const post = useStoriesStore((state) => state.post);
  const posting = useStoriesStore((state) => state.posting);
  const [caption, setCaption] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [visibility, setVisibility] = useState<StoryVisibility>('CONTACTS');
  const [background, setBackground] = useState('emerald');
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setCaption('');
    setFile(null);
    setVisibility('CONTACTS');
    setBackground('emerald');
    setError(null);
  }, [open]);

  const submit = async () => {
    setError(null);
    if (!file && !caption.trim()) {
      setError('Write something or choose a photo');
      return;
    }

    try {
      if (file) {
        const kind = file.type.startsWith('video/') ? 'VIDEO' : 'IMAGE';
        const { uploadId } = await uploadMediaWithId(file, { kind });
        const ok = await post({
          kind,
          uploadId,
          ...(caption.trim() ? { caption: caption.trim() } : {}),
          visibility,
        });
        if (ok) onClose();
        return;
      }

      const ok = await post({
        kind: 'TEXT',
        caption: caption.trim(),
        visibility,
        background,
      });
      if (ok) onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The upload failed');
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      eyebrow="Fleeting vision"
      title="New story"
      description="It disappears after twenty-four hours."
      footer={
        <>
          <Button size="sm" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button size="sm" variant="gold" loading={posting} onClick={() => void submit()}>
            Post story
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <label className="block">
          <span className="text-inscribed mb-1.5 block">Words</span>
          <textarea
            value={caption}
            onChange={(event) => setCaption(event.target.value)}
            rows={3}
            maxLength={500}
            placeholder="Say it before it fades…"
            className="w-full resize-none rounded-[3px] border border-[color:var(--hairline)] bg-black/30 px-3 py-2 text-sm text-bone outline-none focus:border-[color:var(--titan-gold-500)]"
          />
        </label>

        <div>
          <span className="text-inscribed mb-1.5 block">Photo or video</span>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="metal" onClick={() => fileRef.current?.click()}>
              {file ? 'Change file' : 'Choose file'}
            </Button>
            <span className="min-w-0 flex-1 truncate text-xs text-bone/50">
              {file ? file.name : 'Optional — a photo or a video'}
            </span>
            {file ? (
              <Button size="sm" variant="ghost" onClick={() => setFile(null)}>
                Remove
              </Button>
            ) : null}
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/*,video/*"
            className="hidden"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
          />
        </div>

        <div>
          <span className="text-inscribed mb-1.5 block">Who can see it</span>
          <div className="flex flex-wrap gap-2">
            {VISIBILITIES.map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => setVisibility(option.value)}
                aria-pressed={visibility === option.value}
                className={
                  visibility === option.value
                    ? 'rounded-[3px] border border-[color:var(--titan-gold-500)] px-3 py-1.5 text-xs text-bone'
                    : 'rounded-[3px] border border-[color:var(--hairline)] px-3 py-1.5 text-xs text-bone/50 hover:text-bone'
                }
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        {!file ? (
          <div>
            <span className="text-inscribed mb-1.5 block">Backdrop</span>
            <div className="flex gap-2">
              {BACKGROUNDS.map((token) => (
                <button
                  key={token}
                  type="button"
                  aria-label={token}
                  aria-pressed={background === token}
                  onClick={() => setBackground(token)}
                  className={
                    background === token
                      ? 'h-7 w-7 rounded-full ring-2 ring-[color:var(--titan-gold-300)]'
                      : 'h-7 w-7 rounded-full ring-1 ring-white/20'
                  }
                  style={{ background: GEMS[token as GemKey].base }}
                />
              ))}
            </div>
          </div>
        ) : null}

        {error ? <p className="text-xs text-[color:var(--ember)]">{error}</p> : null}
        <p className="text-[0.65rem] leading-relaxed text-bone/35">
          Close circle reaches the contacts you marked as favourites. Only me keeps it to
          your own devices.
        </p>
      </div>
    </Modal>
  );
}
