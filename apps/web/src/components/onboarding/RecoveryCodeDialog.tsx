import { useEffect, useState } from 'react';
import { notify } from '../../store/toast';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';

/**
 * Shows a recovery code once: after sign-up, after a password reset, or when
 * an admin makes a new code for an account. The server stores only a hash, so
 * this is the one moment the code can be read.
 */
export function RecoveryCodeDialog({
  open,
  code,
  eyebrow = 'Account recovery',
  title,
  description,
  note,
  doneLabel = 'I saved it',
  onDone,
}: {
  open: boolean;
  code: string;
  eyebrow?: string;
  title: string;
  description: string;
  note: string;
  doneLabel?: string;
  onDone: () => void;
}) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) setCopied(false);
  }, [open]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      notify('Recovery code copied.');
    } catch {
      notify('Could not copy. Select the code and copy it by hand.', { tone: 'error' });
    }
  };

  return (
    <Modal
      open={open}
      onClose={onDone}
      size="sm"
      eyebrow={eyebrow}
      title={title}
      description={description}
      footer={
        <>
          <Button variant="ghost" onClick={() => void copy()}>
            {copied ? 'Copied' : 'Copy code'}
          </Button>
          <Button variant="gold" onClick={onDone}>
            {doneLabel}
          </Button>
        </>
      }
    >
      <div className="border border-[color:var(--titan-gold-500)]/50 bg-[color:rgba(5,3,10,0.65)] px-4 py-4 text-center">
        <code className="select-all whitespace-nowrap font-mono text-base tracking-[0.06em] text-[color:var(--titan-gold-300)] sm:text-xl sm:tracking-[0.12em]">
          {code}
        </code>
      </div>
      <p className="mt-3 text-sm leading-relaxed text-bone/70">{note}</p>
    </Modal>
  );
}
