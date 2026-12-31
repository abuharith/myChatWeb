import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Avatar } from '../components/ui/Avatar';
import { Button } from '../components/ui/Button';
import { GemIcon } from '../components/ui/GemIcon';
import { Input } from '../components/ui/Input';
import { Panel } from '../components/ui/Panel';
import { Wordmark } from '../components/ui/Wordmark';
import { BRAND } from '../lib/brand';
import {
  firstErrorField,
  friendlyAuthError,
  validateLogin,
  validateRegister,
  validateReset,
  type FieldErrors,
  type FieldName,
} from '../lib/authValidation';
import { GEMS } from '../lib/gems';
import { useAuthStore } from '../store/auth';

type Mode = 'login' | 'register' | 'reset';

const LOGIN_ORDER: readonly FieldName[] = ['identifier', 'password'];
const REGISTER_ORDER: readonly FieldName[] = [
  'username',
  'displayName',
  'email',
  'password',
];
const RESET_ORDER: readonly FieldName[] = ['identifier', 'recoveryCode', 'newPassword'];

/** Seed accounts; only a development build shows the shortcuts and password. */
const DEMO = [
  { name: 'Ashka Vorn', gem: 'violet' as const, username: 'ashka' },
  { name: 'Rune Kael', gem: 'azure' as const, username: 'rune' },
  { name: 'Sable Orr', gem: 'emerald' as const, username: 'sable' },
];

const DEV = import.meta.env.DEV;

/** A share link looks like `https://<host>/?invite=<code>`. */
function inviteFromUrl(): string {
  try {
    return new URLSearchParams(window.location.search).get('invite')?.trim() ?? '';
  } catch {
    return '';
  }
}

export function AuthScreen() {
  const initialInvite = useRef(inviteFromUrl());
  const [mode, setMode] = useState<Mode>(() => (initialInvite.current ? 'register' : 'login'));
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [inviteCode, setInviteCode] = useState(initialInvite.current);
  const [recoveryCode, setRecoveryCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [touched, setTouched] = useState<Partial<Record<FieldName, boolean>>>({});
  const [submitted, setSubmitted] = useState(false);
  const errorRef = useRef<HTMLDivElement>(null);

  const login = useAuthStore((state) => state.login);
  const register = useAuthStore((state) => state.register);
  const resetPassword = useAuthStore((state) => state.resetPassword);
  const pending = useAuthStore((state) => state.pending);
  const error = useAuthStore((state) => state.error);
  const clearError = useAuthStore((state) => state.clearError);

  const errors: FieldErrors =
    mode === 'login'
      ? validateLogin({ identifier, password })
      : mode === 'register'
        ? validateRegister({ username, displayName, email, password })
        : validateReset({ identifier, recoveryCode, newPassword });
  const order =
    mode === 'login' ? LOGIN_ORDER : mode === 'register' ? REGISTER_ORDER : RESET_ORDER;

  const shown = (field: FieldName) =>
    submitted || touched[field] ? errors[field] : undefined;

  // A server error is announced and focused so it is not missed below the fold.
  const serverError = friendlyAuthError(error);
  useEffect(() => {
    if (serverError) errorRef.current?.focus();
  }, [serverError]);

  // Read the invite code from the share link once, then remove it from the
  // address bar, history and any later copy so the code does not linger.
  useEffect(() => {
    if (!initialInvite.current) return;
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.hash}`);
  }, []);

  const touch = (field: FieldName) => setTouched((current) => ({ ...current, [field]: true }));

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    const first = firstErrorField(errors, order);
    if (first) {
      document.getElementById(`${mode}-${first}`)?.focus();
      return;
    }
    if (mode === 'login') {
      await login(identifier.trim(), password);
      return;
    }
    if (mode === 'reset') {
      await resetPassword(identifier.trim(), recoveryCode.trim(), newPassword);
      return;
    }
    const code = inviteCode.trim();
    await register({
      username: username.trim(),
      displayName: displayName.trim(),
      email: email.trim(),
      password,
      // A blank code is left out so the server decides: the first account on
      // an empty server needs none, every later sign-up gets a clear refusal.
      ...(code ? { inviteCode: code } : {}),
    });
  };

  const switchMode = (next: Mode) => {
    clearError();
    if (mode === 'reset' && next !== 'reset') {
      setRecoveryCode('');
      setNewPassword('');
    }
    setMode(next);
    setSubmitted(false);
    setTouched({});
    setShowPassword(false);
  };

  const heading =
    mode === 'login'
      ? { title: 'Welcome back', hint: 'Sign in to your account.' }
      : mode === 'register'
        ? { title: 'Create your account', hint: 'It takes less than a minute.' }
        : {
            title: 'Reset your password',
            hint: 'Use your recovery code to choose a new password.',
          };

  const switchButtonClass =
    'inline-flex min-h-11 items-center px-1 text-sm font-medium text-[color:var(--titan-gold-300)] hover:text-bone';

  const passwordToggle = (
    <button
      type="button"
      onClick={() => setShowPassword((value) => !value)}
      aria-label={showPassword ? 'Hide password' : 'Show password'}
      aria-pressed={showPassword}
      className="flex min-h-11 min-w-11 items-center justify-center rounded-lg px-2 text-xs font-medium text-bone/70 hover:text-bone"
    >
      {showPassword ? 'Hide' : 'Show'}
    </button>
  );

  return (
    <div className="relative z-10 mx-auto flex min-h-[100dvh] w-full max-w-6xl items-start px-4 py-6 md:px-8 md:py-12 lg:items-center">
      <div className="grid w-full gap-5 md:gap-6 lg:grid-cols-[1.05fr_0.95fr] lg:items-center lg:gap-10">
        {/* ── masthead ─────────────────────────────────────── */}
        <div className="max-w-xl">
          <Wordmark size="lg" />
          <p className="mt-2 text-xs text-bone/65">{BRAND.tagline}</p>
          {DEV ? <p className="mt-1 font-mono text-xs text-bone/60">v0.3 · dev build</p> : null}
          <h1 className="gold-text mt-5 hidden font-display text-4xl font-semibold leading-[1.05] tracking-[-0.02em] sm:block md:mt-6 md:text-display">
            Speak across the void
          </h1>
          <p className="mt-4 hidden max-w-md text-balance text-sm leading-relaxed text-bone/70 sm:block">
            Chat privately, make voice and video calls, and share photos, stories and
            voice notes with the people you choose.
          </p>

          {DEV ? (
            <div className="mt-6 hidden lg:block">
              <div className="flex gap-3">
                {DEMO.map((person) => (
                  <button
                    key={person.username}
                    type="button"
                    onClick={() => {
                      switchMode('login');
                      setIdentifier(person.username);
                      setPassword('voidlink-dev');
                    }}
                    className="group flex items-center gap-2.5 rounded-lg border border-[color:var(--hairline)] bg-[color:var(--panel)] px-3 py-2 text-left transition-colors hover:border-[color:var(--titan-gold-500)]/60"
                  >
                    <Avatar name={person.name} gem={person.gem} size="sm" presence="online" />
                    <span>
                      <span className="block text-xs text-bone/80">{person.name}</span>
                      <span className="block font-mono text-xs text-bone/60">
                        @{person.username}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
              <p className="mt-2 font-mono text-xs text-bone/60">
                Dev only: demo accounts use the password voidlink-dev
              </p>
            </div>
          ) : null}
        </div>

        {/* ── form ─────────────────────────────────────────── */}
        <Panel variant="heavy" padded={false} className="w-full">
          <div className="p-5 md:p-8">
            <div className="mb-4 md:mb-5">
              <h2 className="font-display text-title font-semibold tracking-[-0.01em] text-bone">
                {heading.title}
              </h2>
              <p className="mt-1 text-sm text-bone/65">{heading.hint}</p>
            </div>

            <form onSubmit={onSubmit} noValidate className="space-y-3 sm:space-y-4">
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={mode}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                  className="space-y-3 sm:space-y-4"
                >
                  {mode === 'login' ? (
                    <>
                      <Input
                        id="login-identifier"
                        name="identifier"
                        label="Username or email"
                        placeholder="your username"
                        autoComplete="username"
                        autoCapitalize="none"
                        spellCheck={false}
                        enterKeyHint="next"
                        value={identifier}
                        onChange={(event) => {
                          setIdentifier(event.target.value);
                          clearError();
                        }}
                        onBlur={() => touch('identifier')}
                        error={shown('identifier')}
                        icon={<GemIcon gem="azure" size={15} />}
                        required
                      />
                      <Input
                        id="login-password"
                        name="password"
                        label="Password"
                        type={showPassword ? 'text' : 'password'}
                        placeholder="Your password"
                        autoComplete="current-password"
                        enterKeyHint="go"
                        value={password}
                        onChange={(event) => {
                          setPassword(event.target.value);
                          clearError();
                        }}
                        onBlur={() => touch('password')}
                        error={shown('password')}
                        trailing={passwordToggle}
                        icon={<GemIcon gem="violet" size={15} />}
                        required
                      />
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => switchMode('reset')}
                          className="inline-flex min-h-11 items-center rounded-lg px-2 text-sm font-medium text-[color:var(--titan-gold-300)] hover:text-bone"
                        >
                          Forgot password?
                        </button>
                      </div>
                    </>
                  ) : mode === 'register' ? (
                    <>
                      <div className="grid gap-3 sm:grid-cols-2 sm:gap-4">
                        <Input
                          id="register-username"
                          name="username"
                          label="Username"
                          placeholder="e.g. aria_vale"
                          autoComplete="username"
                          autoCapitalize="none"
                          spellCheck={false}
                          enterKeyHint="next"
                          value={username}
                          onChange={(event) => {
                            setUsername(event.target.value);
                            clearError();
                          }}
                          onBlur={() => touch('username')}
                          error={shown('username')}
                          hint="3–32 letters, numbers or underscores"
                          required
                        />
                        <Input
                          id="register-displayName"
                          name="displayName"
                          label="Display name"
                          placeholder="Your name"
                          autoComplete="name"
                          enterKeyHint="next"
                          value={displayName}
                          onChange={(event) => {
                            setDisplayName(event.target.value);
                            clearError();
                          }}
                          onBlur={() => touch('displayName')}
                          error={shown('displayName')}
                          hint="The name other people see"
                          required
                        />
                      </div>
                      <Input
                        id="register-email"
                        name="email"
                        label="Email"
                        type="email"
                        placeholder="name@example.com"
                        autoComplete="email"
                        inputMode="email"
                        autoCapitalize="none"
                        spellCheck={false}
                        enterKeyHint="next"
                        value={email}
                        onChange={(event) => {
                          setEmail(event.target.value);
                          clearError();
                        }}
                        onBlur={() => touch('email')}
                        error={shown('email')}
                        required
                      />
                      <Input
                        id="register-password"
                        name="password"
                        label="Password"
                        type={showPassword ? 'text' : 'password'}
                        placeholder="At least 10 characters"
                        autoComplete="new-password"
                        enterKeyHint="go"
                        value={password}
                        onChange={(event) => {
                          setPassword(event.target.value);
                          clearError();
                        }}
                        onBlur={() => touch('password')}
                        error={shown('password')}
                        hint="10–128 characters"
                        trailing={passwordToggle}
                        required
                      />
                      <Input
                        id="register-inviteCode"
                        name="inviteCode"
                        label="Invite code"
                        placeholder="Paste your invite code"
                        autoComplete="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        enterKeyHint="go"
                        value={inviteCode}
                        onChange={(event) => {
                          setInviteCode(event.target.value);
                          clearError();
                        }}
                        hint="Ask the owner for a code. Leave blank for the first account."
                      />
                    </>
                  ) : (
                    <>
                      <Input
                        id="reset-identifier"
                        name="identifier"
                        label="Username or email"
                        placeholder="your username"
                        autoComplete="username"
                        autoCapitalize="none"
                        spellCheck={false}
                        enterKeyHint="next"
                        value={identifier}
                        onChange={(event) => {
                          setIdentifier(event.target.value);
                          clearError();
                        }}
                        onBlur={() => touch('identifier')}
                        error={shown('identifier')}
                        icon={<GemIcon gem="azure" size={15} />}
                        required
                      />
                      <Input
                        id="reset-recoveryCode"
                        name="recoveryCode"
                        label="Recovery code"
                        placeholder="XXXX-XXXX-XXXX-XXXX"
                        autoComplete="off"
                        autoCapitalize="characters"
                        spellCheck={false}
                        enterKeyHint="next"
                        value={recoveryCode}
                        onChange={(event) => {
                          setRecoveryCode(event.target.value);
                          clearError();
                        }}
                        onBlur={() => touch('recoveryCode')}
                        error={shown('recoveryCode')}
                        hint="16 letters and numbers, with or without dashes"
                        required
                      />
                      <Input
                        id="reset-newPassword"
                        name="newPassword"
                        label="New password"
                        type={showPassword ? 'text' : 'password'}
                        placeholder="At least 10 characters"
                        autoComplete="new-password"
                        enterKeyHint="go"
                        value={newPassword}
                        onChange={(event) => {
                          setNewPassword(event.target.value);
                          clearError();
                        }}
                        onBlur={() => touch('newPassword')}
                        error={shown('newPassword')}
                        hint="10–128 characters"
                        trailing={passwordToggle}
                        required
                      />
                    </>
                  )}
                </motion.div>
              </AnimatePresence>

              {serverError ? (
                <div
                  ref={errorRef}
                  role="alert"
                  tabIndex={-1}
                  className="rounded-lg border border-[color:rgba(255,90,31,0.45)] bg-[color:rgba(255,90,31,0.08)] px-3 py-2 text-sm text-[color:var(--ember)] outline-none focus-visible:shadow-focus"
                >
                  {serverError}
                </div>
              ) : null}

              <Button type="submit" variant="primary" size="lg" block loading={pending}>
                {mode === 'login' ? 'Sign in' : mode === 'register' ? 'Create account' : 'Reset password'}
              </Button>
            </form>

            <div className="mt-3 flex flex-wrap items-center justify-center gap-x-1 text-sm text-bone/65">
              {mode === 'login' ? (
                <>
                  <span>New here?</span>
                  <button
                    type="button"
                    onClick={() => switchMode('register')}
                    className={switchButtonClass}
                  >
                    Create account
                  </button>
                </>
              ) : mode === 'register' ? (
                <>
                  <span>Already have an account?</span>
                  <button
                    type="button"
                    onClick={() => switchMode('login')}
                    className={switchButtonClass}
                  >
                    Sign in
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className={switchButtonClass}
                >
                  Back to sign in
                </button>
              )}
            </div>
          </div>
        </Panel>
      </div>

      {DEV ? (
        <div className="pointer-events-none absolute bottom-4 right-4 hidden items-center gap-2 md:flex">
          <span className="h-1 w-1 rounded-full" style={{ background: GEMS.emerald.base }} />
          <span className="font-mono text-xs text-bone/60">dev build · local services</span>
        </div>
      ) : null}
    </div>
  );
}
