import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Avatar } from '../components/ui/Avatar';
import { Button } from '../components/ui/Button';
import { GemIcon } from '../components/ui/GemIcon';
import { Input } from '../components/ui/Input';
import { Panel } from '../components/ui/Panel';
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

export function AuthScreen() {
  const [mode, setMode] = useState<Mode>('login');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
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
    await register({
      username: username.trim(),
      displayName: displayName.trim(),
      email: email.trim(),
      password,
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
      ? { eyebrow: 'Welcome back', title: 'Sign in' }
      : mode === 'register'
        ? { eyebrow: 'New account', title: 'Create your account' }
        : { eyebrow: 'Account recovery', title: 'Reset your password' };

  const passwordToggle = (
    <button
      type="button"
      onClick={() => setShowPassword((value) => !value)}
      aria-label={showPassword ? 'Hide password' : 'Show password'}
      aria-pressed={showPassword}
      className="px-1 text-xs uppercase tracking-[0.12em] text-bone/65 hover:text-bone"
    >
      {showPassword ? 'Hide' : 'Show'}
    </button>
  );

  return (
    <div className="relative z-10 mx-auto flex min-h-[100dvh] w-full max-w-6xl items-start px-4 py-4 md:px-8 md:py-12 lg:items-center">
      <div className="grid w-full gap-4 md:gap-6 lg:grid-cols-[1.05fr_0.95fr] lg:items-center lg:gap-10">
        {/* ── masthead ─────────────────────────────────────── */}
        <div className="max-w-xl">
          <div className="mb-3 flex items-center gap-3 md:mb-6 md:gap-4">
            <img
              src="/logo.svg"
              alt="VoidLink crest"
              width={48}
              height={48}
              className="h-10 w-10 drop-shadow-[0_0_24px_rgba(155,92,255,0.35)] md:h-[66px] md:w-[66px]"
            />
            <div>
              <p className="text-inscribed">Private chat, calls and stories</p>
              {DEV ? <p className="font-mono text-xs text-bone/60">v0.3 · dev build</p> : null}
            </div>
          </div>

          <h1 className="gold-text font-display text-[1.625rem] font-semibold uppercase leading-[1.05] tracking-[0.08em] md:text-display">
            Speak across
            <br />
            the void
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
                    className="group flex items-center gap-2.5 rounded-[3px] border border-[color:var(--hairline)] bg-[color:rgba(13,7,21,0.55)] px-3 py-2 text-left transition-colors hover:border-[color:var(--titan-gold-500)]/60"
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
        <Panel variant="heavy" className="w-full">
          <div className="p-4 md:p-8">
            <div className="mb-3 flex items-center justify-between md:mb-6">
              <div>
                <p className="text-inscribed">{heading.eyebrow}</p>
                <h2 className="mt-1 font-display text-lg tracking-[0.08em] text-bone md:text-xl">
                  {heading.title}
                </h2>
              </div>
              <GemIcon gem={mode === 'login' ? 'violet' : 'gold'} size={34} active socket />
            </div>

            <div className="mb-4 grid grid-cols-2 gap-1 border border-[color:var(--hairline)] p-1 md:mb-5">
              {(['login', 'register'] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => switchMode(option)}
                  aria-pressed={mode === option}
                  className={`h-10 text-xs uppercase tracking-[0.16em] transition-colors ${
                    mode === option
                      ? 'bg-[color:rgba(123,47,190,0.28)] text-bone shadow-[inset_0_0_0_1px_rgba(201,162,39,0.35)]'
                      : 'text-bone/65 hover:text-bone'
                  }`}
                >
                  {option === 'login' ? 'Sign in' : 'Create account'}
                </button>
              ))}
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
                          className="px-1 py-2 text-xs uppercase tracking-[0.12em] text-[color:var(--titan-gold-300)] hover:text-bone"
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
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => switchMode('login')}
                          className="px-1 py-2 text-xs uppercase tracking-[0.12em] text-bone/65 hover:text-bone"
                        >
                          Back to sign in
                        </button>
                      </div>
                    </>
                  )}
                </motion.div>
              </AnimatePresence>

              {serverError ? (
                <div
                  ref={errorRef}
                  role="alert"
                  tabIndex={-1}
                  className="border border-[color:rgba(255,90,31,0.45)] bg-[color:rgba(255,90,31,0.08)] px-3 py-2 text-sm text-[color:var(--ember)] outline-none focus-visible:shadow-focus"
                >
                  {serverError}
                </div>
              ) : null}

              <Button type="submit" variant="primary" size="lg" block loading={pending}>
                {mode === 'login' ? 'Sign in' : mode === 'register' ? 'Create account' : 'Reset password'}
              </Button>
            </form>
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
