"use client";
import { Copy, KeyRound } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Button,
  Card,
  Checkbox,
  FormField,
  InlineAlert,
  Input,
  Spinner,
  useToast,
} from "@tenzen/ui";
import {
  describeAuthFailure,
  enableTwoFactor,
  getMe,
  signInEmail,
  signOut,
  verifyTotp,
} from "./auth-api";
import { CodeInput, PasswordInput, validateCode, validateEmail } from "./fields";
import { setupKeyFromUri, TotpQr } from "./totp-qr";
import { ErrorSummary } from "./error-summary";
import { TwoFactorChallenge } from "./two-factor-challenge";
import { useForm } from "./use-form";
import { SubmitButton } from "./submit-button";

export type StaffConsole = "admin" | "support";
/**
 * credentials: email + password (WF-056 / WF-076)
 * challenge:   enrolled staff, second step after password (WF-057)
 * verify:      a staff session exists but has not passed 2FA yet (WF-057)
 * enrol:       first staff sign-in, TOTP must be set up (WF-057, BR-AUTH-01)
 */
export type StaffStep = "credentials" | "challenge" | "verify" | "enrol";

const STAFF_ONLY_TEXT = "This sign-in is for Tenzen staff. Buyers and suppliers sign in on the marketplace.";

/** Better Auth codes for a TOTP code that was checked and did not match. */
const WRONG_CODE = new Set(["INVALID_CODE", "INVALID_TWO_FACTOR_CODE", "INVALID_TOTP"]);

const CONSOLE_NAME: Record<StaffConsole, string> = {
  admin: "Admin Console",
  support: "Support Console",
};

function replaceUrl(consoleKind: StaffConsole, step: "two-factor" | null, next: string | null) {
  const q = new URLSearchParams();
  if (step) q.set("step", step);
  if (next) q.set("next", next);
  const s = q.toString();
  window.history.replaceState(null, "", `/${consoleKind}/sign-in${s ? `?${s}` : ""}`);
}

/** Staff sign-in for both consoles (shared component; WF-056 admin, WF-076 support, WF-057 2FA). */
export function StaffSignIn({
  console: consoleKind,
  initialStep,
  email: knownEmail,
  next,
  reason,
}: {
  console: StaffConsole;
  initialStep: StaffStep;
  email: string | null;
  next: string | null;
  reason: "timeout" | "suspended" | null;
}) {
  const [step, setStep] = useState<StaffStep>(initialStep);
  const [email, setEmail] = useState<string | null>(knownEmail);
  /** Kept in memory only, so enrolment can start right after the password step (AUTH-08 needs it). */
  const [password, setPassword] = useState<string | null>(null);
  /** True after "Back to Sign In": the credentials heading takes focus (A11Y-04). */
  const [returned, setReturned] = useState(false);
  const destination = next ?? `/${consoleKind}`;
  const go = () => window.location.assign(destination);

  const backToSignIn = async (opts: { endSession: boolean }) => {
    if (opts.endSession) await signOut();
    setPassword(null);
    setReturned(true);
    setStep("credentials");
    replaceUrl(consoleKind, null, next);
  };

  return (
    <Card tone="raised" className="flex flex-col gap-4 md:p-8" data-testid="staff-sign-in">
      {step === "credentials" ? (
        <CredentialsStep
          consoleKind={consoleKind}
          reason={reason}
          defaultEmail={email ?? ""}
          focusHeading={returned}
          onSignedIn={(result) => {
            setEmail(result.email);
            if (result.kind === "challenge") {
              setStep("challenge");
              replaceUrl(consoleKind, "two-factor", next);
            } else if (result.kind === "enrol") {
              setPassword(result.password);
              setStep("enrol");
              replaceUrl(consoleKind, "two-factor", next);
            } else {
              go();
            }
          }}
        />
      ) : step === "enrol" ? (
        <EnrolStep
          consoleKind={consoleKind}
          email={email}
          password={password}
          onDone={go}
          onBack={() => void backToSignIn({ endSession: true })}
        />
      ) : (
        <TwoFactorChallenge
          email={email}
          onVerified={go}
          onBack={() => void backToSignIn({ endSession: step === "verify" })}
        />
      )}
    </Card>
  );
}

type SignedIn =
  | { kind: "challenge"; email: string }
  | { kind: "enrol"; email: string; password: string }
  | { kind: "ready"; email: string };

function CredentialsStep({
  consoleKind,
  reason,
  defaultEmail,
  focusHeading,
  onSignedIn,
}: {
  consoleKind: StaffConsole;
  reason: "timeout" | "suspended" | null;
  defaultEmail: string;
  focusHeading: boolean;
  onSignedIn: (r: SignedIn) => void;
}) {
  const form = useForm(
    { email: defaultEmail, password: "" },
    {
      email: validateEmail,
      password: (v) => (v ? null : "Enter your password."),
    },
  );
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const name = CONSOLE_NAME[consoleKind];
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (focusHeading) heading.current?.focus();
  }, [focusHeading]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!form.submitAttempt()) return;
    setBusy(true);
    setFailure(null);
    const email = form.values.email.trim();
    const r = await signInEmail({
      email,
      password: form.values.password,
      rememberMe: false,
      portal: "staff",
    });
    if (!r.ok) {
      setBusy(false);
      // The server answers non-staff and locked accounts exactly like wrong credentials (BR-AUTH-06, BR-AUTH-14).
      setFailure(
        r.code === "INVALID_EMAIL_OR_PASSWORD"
          ? `That email and password didn't match a staff account. ${STAFF_ONLY_TEXT}`
          : describeAuthFailure(r),
      );
      form.set("password", "");
      return;
    }
    if (r.data.twoFactorRedirect) return onSignedIn({ kind: "challenge", email });
    if (r.data.twoFactorEnrollmentRequired) {
      return onSignedIn({ kind: "enrol", email, password: form.values.password });
    }
    // Signed in without a second step: only staff with a trusted device get here. The server already refuses
    // non-staff accounts; this is a second line of defence (BR-AUTH-14).
    const me = await getMe();
    if (me.ok && me.data.staff) return onSignedIn({ kind: "ready", email });
    await signOut();
    setBusy(false);
    form.set("password", "");
    setFailure(STAFF_ONLY_TEXT);
  };

  return (
    <form {...form.formProps} noValidate onSubmit={submit} className="flex flex-col gap-4">
      <h1 ref={heading} tabIndex={-1} className="t-h2 text-ink outline-none">
        Sign in to {name}
      </h1>
      <ErrorSummary items={form.summary({ email: "Work email", password: "Password" })} />
      {reason === "timeout" ? (
        <InlineAlert tone="warning" title="You were signed out">
          You were signed out after 30 minutes of inactivity. Sign in again to return to your page.
        </InlineAlert>
      ) : reason === "suspended" ? (
        <InlineAlert tone="error">
          This account is suspended. Contact a Super Admin to restore access.
        </InlineAlert>
      ) : null}
      {failure ? (
        <div data-testid="sign-in-error">
          <InlineAlert tone="error">
            {failure}
            {failure.includes(STAFF_ONLY_TEXT) ? (
              <>
                {" "}
                <Link href="/auth/sign-in" className="text-brand-orange-ink underline">
                  Go to marketplace sign-in
                </Link>
              </>
            ) : null}
          </InlineAlert>
        </div>
      ) : null}
      <FormField label="Work email" error={form.error("email")} required>
        <Input
          type="email"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          {...form.input("email")}
          data-testid="staff-email"
        />
      </FormField>
      <FormField label="Password" error={form.error("password")} required>
        <PasswordInput
          autoComplete="current-password"
          {...form.input("password")}
          data-testid="staff-password"
        />
      </FormField>
      <div className="flex justify-end">
        <Button asChild variant="link" size="sm">
          <Link href={`/auth/forgot?portal=${consoleKind}`}>Forgot password?</Link>
        </Button>
      </div>
      <SubmitButton
        variant="primary"
        size="lg"
        fullWidth
        loading={busy}
        data-testid="staff-continue"
      >
        Continue
      </SubmitButton>
      <p className="t-body text-ink-muted">
        Two-factor authentication is mandatory for all staff. Sessions time out after 30 minutes of
        inactivity.
      </p>
    </form>
  );
}

function EnrolStep({
  consoleKind,
  email,
  password: initialPassword,
  onDone,
  onBack,
}: {
  consoleKind: StaffConsole;
  email: string | null;
  password: string | null;
  onDone: () => void;
  onBack: () => void;
}) {
  const { toast } = useToast();
  const [secret, setSecret] = useState<{ uri: string; backupCodes: string[] } | null>(null);
  const [starting, setStarting] = useState(Boolean(initialPassword));
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordTouched, setPasswordTouched] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [codeTouched, setCodeTouched] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [enrolled, setEnrolled] = useState(false);
  const [saved, setSaved] = useState(false);
  const started = useRef(false);
  const codeRef = useRef<HTMLInputElement>(null);
  const doneHeading = useRef<HTMLHeadingElement>(null);

  const start = async (password: string) => {
    setStarting(true);
    setFailure(null);
    const r = await enableTwoFactor(password);
    setStarting(false);
    if (r.ok) {
      setSecret({ uri: r.data.totpURI, backupCodes: r.data.backupCodes });
      return;
    }
    if (r.status === 401 || r.code === "SESSION_IDLE_TIMEOUT") {
      setFailure("Your sign-in expired before setup finished. Sign in again to continue.");
      return;
    }
    setFailure(
      r.code === "INVALID_PASSWORD"
        ? "That password didn't match. Enter the password you just signed in with."
        : describeAuthFailure(r),
    );
  };

  useEffect(() => {
    if (initialPassword && !started.current) {
      started.current = true;
      void start(initialPassword);
    }
  }, [initialPassword]);

  useEffect(() => {
    if (secret) codeRef.current?.focus();
  }, [secret]);
  useEffect(() => {
    if (enrolled) doneHeading.current?.focus();
  }, [enrolled]);

  const name = CONSOLE_NAME[consoleKind];
  const setupKey = secret ? setupKeyFromUri(secret.uri) : null;

  if (enrolled && secret) {
    return (
      <div className="flex flex-col gap-4" data-testid="backup-codes">
        <h1 ref={doneHeading} tabIndex={-1} className="t-h2 text-ink outline-none">
          Save Your Backup Codes
        </h1>
        <InlineAlert tone="success">
          Two-factor authentication is on for {email ?? "your account"}.
        </InlineAlert>
        <p className="t-body text-ink-muted">
          If you lose your phone, each of these codes lets you sign in once. They are shown only
          now: store them somewhere safe, such as a password manager.
        </p>
        <ul
          className="grid grid-cols-2 gap-2 rounded-lg border border-line bg-surface p-4"
          aria-label="Backup codes"
          data-testid="backup-code-list"
        >
          {secret.backupCodes.map((c) => (
            <li key={c} className="t-mono-id text-[14px] text-ink">
              {c}
            </li>
          ))}
        </ul>
        <Button
          variant="outline"
          iconLeft={<Copy aria-hidden="true" size={16} />}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(secret.backupCodes.join("\n"));
              toast({ title: "Backup codes copied.", tone: "success" });
            } catch {
              toast({
                title: "Copy didn't work in this browser.",
                description: "Select the codes and copy them instead.",
                tone: "error",
              });
            }
          }}
        >
          Copy Codes
        </Button>
        <Checkbox
          label="I have saved my backup codes"
          checked={saved}
          onCheckedChange={(v) => setSaved(v === true)}
        />
        <Button
          variant="primary"
          size="lg"
          fullWidth
          onClick={onDone}
          {...(saved ? {} : { disabledReason: "Confirm that you saved your backup codes first." })}
          data-testid="enrol-continue"
        >
          Continue to {name}
        </Button>
      </div>
    );
  }

  const verify = async (e: FormEvent) => {
    e.preventDefault();
    setCodeTouched(true);
    if (validateCode(code)) {
      codeRef.current?.focus();
      return;
    }
    setVerifying(true);
    setFailure(null);
    const r = await verifyTotp(code, false);
    setVerifying(false);
    if (r.ok) {
      setEnrolled(true);
      return;
    }
    // A wrong code is checked first: Better Auth answers it with 401 too, which is not an expired sign-in (A11Y-02).
    const wrongCode = r.code !== null && WRONG_CODE.has(r.code);
    setFailure(
      wrongCode
        ? "That code didn't match. Check that your phone's time is set automatically, then enter the newest code from your authenticator app."
        : r.code === "TWO_FACTOR_ATTEMPTS_EXCEEDED"
          ? describeAuthFailure(r)
          : r.status === 401 || r.code === "SESSION_IDLE_TIMEOUT"
            ? "Your sign-in expired before setup finished. Sign in again to continue."
            : describeAuthFailure(r),
    );
    // Keep the rejected code (selected, so typing replaces it): clearing it would add a conflicting
    // "Enter the 6-digit code" error under the field (UX WF-132 finding, same pattern here).
    codeRef.current?.focus();
    codeRef.current?.select();
  };

  return (
    <div className="flex flex-col gap-4" data-testid="two-factor-enrol">
      <span
        aria-hidden="true"
        className="flex size-12 items-center justify-center rounded-lg bg-slate-teal-100 text-ink"
      >
        <KeyRound size={24} />
      </span>
      <h1 className="t-h2 text-ink">Set Up Two-Factor Authentication</h1>
      <p className="t-body text-ink-muted">
        Staff accounts need an authenticator app (such as Google Authenticator, Microsoft
        Authenticator or 1Password) on every sign-in{email ? ` for ${email}` : ""}.
      </p>
      {failure ? (
        <div data-testid="enrol-error">
          <InlineAlert tone="error">{failure}</InlineAlert>
        </div>
      ) : null}
      {!secret ? (
        starting ? (
          <p role="status" className="t-body flex items-center gap-2 text-ink-muted">
            <Spinner /> Preparing your setup key…
          </p>
        ) : (
          <form
            noValidate
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              setPasswordTouched(true);
              if (confirmPassword) void start(confirmPassword);
            }}
          >
            <FormField
              label="Confirm your password"
              hint="For your security we ask for it again before showing a setup key."
              error={passwordTouched && !confirmPassword ? "Enter your password." : undefined}
              required
            >
              <PasswordInput
                autoComplete="current-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                onBlur={() => setPasswordTouched(true)}
                data-testid="enrol-password"
              />
            </FormField>
            <SubmitButton variant="primary" size="lg" fullWidth>
              Show Setup Key
            </SubmitButton>
          </form>
        )
      ) : (
        <form noValidate onSubmit={verify} className="flex flex-col gap-4">
          <ol className="t-body flex list-decimal flex-col gap-2 pl-5 text-ink">
            <li>Scan this QR code with your authenticator app.</li>
            <li>Enter the 6-digit code the app shows.</li>
          </ol>
          <div className="flex justify-center">
            <TotpQr uri={secret.uri} />
          </div>
          {setupKey ? (
            <div className="flex flex-col gap-1">
              <p className="t-small text-ink-muted" id="setup-key-label">
                Can&apos;t scan? Enter this setup key in the app:
              </p>
              <p
                aria-labelledby="setup-key-label"
                className="t-mono-id rounded-md bg-neutral-100 px-3 py-2 text-[14px] break-all text-ink"
                data-testid="totp-setup-key"
              >
                {setupKey}
              </p>
            </div>
          ) : null}
          <FormField
            label="Verification code"
            error={codeTouched ? (validateCode(code) ?? undefined) : undefined}
            required
          >
            <CodeInput
              ref={codeRef}
              name="code"
              value={code}
              onValueChange={setCode}
              onBlur={() => setCodeTouched(true)}
              data-testid="enrol-code"
            />
          </FormField>
          <SubmitButton variant="primary" size="lg" fullWidth loading={verifying}>
            Verify &amp; Turn On
          </SubmitButton>
        </form>
      )}
      <Button variant="link" size="sm" className="self-start" onClick={onBack}>
        Back to Sign In
      </Button>
    </div>
  );
}
