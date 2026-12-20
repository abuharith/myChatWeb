import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';

const STEPS = [
  {
    number: 1,
    title: 'Find people',
    body: 'Search by name or username in Contacts and add the people you know.',
  },
  {
    number: 2,
    title: 'Start a chat',
    body: 'Open a chat and send a message. It arrives at once.',
  },
  {
    number: 3,
    title: 'Call or share',
    body: 'Use the video button in a chat for a call. Use the + button to send a photo, a video or a voice note.',
  },
] as const;

/** Shown once after a new account is made: three plain steps to start. */
export function WelcomeDialog({
  open,
  onDismiss,
  onFindPeople,
  onStartChat,
}: {
  open: boolean;
  onDismiss: () => void;
  onFindPeople: () => void;
  onStartChat: () => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onDismiss}
      eyebrow="Welcome"
      title="Start here"
      description="Three short steps. You can do them in any order."
      footer={
        <>
          <Button variant="ghost" onClick={onDismiss}>
            Later
          </Button>
          <Button variant="gold" onClick={onStartChat}>
            Start a chat
          </Button>
        </>
      }
    >
      <ol className="space-y-4">
        {STEPS.map((step) => (
          <li key={step.number} className="flex items-start gap-3">
            <span
              aria-hidden
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[color:var(--titan-gold-500)]/60 font-mono text-xs text-[color:var(--titan-gold-300)]"
            >
              {step.number}
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-medium text-bone">{step.title}</span>
              <span className="mt-0.5 block text-sm leading-relaxed text-bone/70">
                {step.body}
              </span>
            </span>
          </li>
        ))}
      </ol>
      <Button variant="ghost" size="sm" className="mt-4" onClick={onFindPeople}>
        Find people
      </Button>
    </Modal>
  );
}
