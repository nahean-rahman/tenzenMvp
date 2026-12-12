"use client";
import { CircleCheck, KeyRound } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { ResetPortal } from "@tenzen/shared";
import { Button, Card, FormField, InlineAlert, Input, PasswordStrengthMeter } from "@tenzen/ui";
import { describeAuthFailure, requestPasswordReset, resetPassword } from "./auth-api";
import { ErrorSummary } from "./error-summary";
import { PasswordInput, validateEmail } from "./fields";
import { useForm } from "./use-form";
import { SubmitButton } from "./submit-button";

/** Where "Sign In" leads after a reset: the staff console the reset started from, else the marketplace. */
function signInHref(portal: ResetPortal | null, done = false): string {
  if (portal) return `/${portal}/sign-in`;
  return done ? "/auth/sign-in?reset=done" : "/auth/sign-in";
}
const forgotHref = (portal: ResetPortal | null) =>
  portal ? `/auth/forgot?portal=${portal}` : "/auth/forgot";

/**
 * /auth/forgot (WF-131 "Forgot password" state, spec 04 §6). Always the same answer (BR-AUTH-06). `portal` (from
 * the staff sign-in, whitelisted) is carried through the e-mailed link so staff return to their console.
 */
export function ForgotPasswordForm({
  linkMinutes,
  portal = null,
}: {
  linkMinutes: number;
  portal?: ResetPortal | null;
}) {
  const form = useForm({ email: "" }, { email: validateEmail });
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  // The form is replaced by the confirmation: its heading takes focus so the change is announced (A11Y-04).
  useEffect(() => {
    if (sent) heading.current?.focus();
  }, [sent]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!form.submitAttempt()) return;
    setBusy(true);
    setFailure(null);
    const r = await requestPasswordReset(
      form.values.email.trim(),
      portal ? `/auth/reset?portal=${portal}` : "/auth/reset",
    );
    setBusy(false);
    // Only transport, rate-limit and server failures are shown; whether the account exists never is.
    if (r.ok || (r.status >= 400 && r.status < 500 && r.status !== 429)) setSent(true);
    else setFailure(describeAuthFailure(r));
  };

  return (
    <Card tone="raised" className="flex flex-col gap-4 md:p-8" data-testid="forgot-card">
      <span
        aria-hidden="true"
        className="flex size-12 items-center justify-center rounded-lg bg-slate-teal-100 text-ink"
      >
        <KeyRound size={24} />
      </span>
      <h1 ref={heading} tabIndex={-1} className="t-h2 text-ink outline-none">
        {sent ? "Check your email" : "Reset your password"}
      </h1>
      {sent ? (
        <>
          <div data-testid="forgot-sent">
            <InlineAlert tone="success">
              If an account exists for {form.values.email.trim()}, we&apos;ve sent a reset link.
              It&apos;s valid for {linkMinutes} minutes.
            </InlineAlert>
          </div>
          <p className="t-body text-ink-muted">
            Didn&apos;t get it? Check your spam folder, or try again in a minute.
          </p>
          <Button asChild variant="primary" size="lg" fullWidth>
            <Link href={signInHref(portal)}>Back to Sign In</Link>
          </Button>
        </>
      ) : (
        <form {...form.formProps} noValidate onSubmit={submit} className="flex flex-col gap-4">
          <p className="t-body text-ink-muted">
            Enter your email and we&apos;ll send a reset link valid for {linkMinutes} minutes.
          </p>
          <ErrorSummary items={form.summary({ email: "Work email" })} />
          {failure ? <InlineAlert tone="error">{failure}</InlineAlert> : null}
          <FormField label="Work email" error={form.error("email")} required>
            <Input
              type="email"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              {...form.input("email")}
              data-testid="forgot-email"
            />
          </FormField>
          <SubmitButton variant="primary" size="lg" fullWidth loading={busy}>
            Send Reset Link
          </SubmitButton>
          <Button asChild variant="link" size="sm" className="self-start">
            <Link href={signInHref(portal)}>Back to Sign In</Link>
          </Button>
        </form>
      )}
    </Card>
  );
}

/** Expired or already-used reset link (BR-AUTH-06 "expired reset link has its own state"). */
export function ResetLinkExpired({ portal = null }: { portal?: ResetPortal | null }) {
  return (
    <Card tone="raised" className="flex flex-col gap-4 md:p-8" data-testid="reset-expired">
      <h1 className="t-h2 text-ink">This reset link has expired</h1>
      <p className="t-body text-ink-muted">
        Reset links work once and only for a limited time. Request a new link to choose a password.
      </p>
      <Button asChild variant="primary" size="lg" fullWidth>
        <Link href={forgotHref(portal)}>Request a New Link</Link>
      </Button>
    </Card>
  );
}

/** /auth/reset/[token]: choose a new password (AUTH-06). Signs out every session (server rule). */
export function ResetPasswordForm({
  token,
  passwordMinLength,
  strengthMeter = false,
  portal = null,
}: {
  token: string;
  passwordMinLength: number;
  /** BR-AUTH-12 (FF_AUTH_POLICY): strength meter under "New password". */
  strengthMeter?: boolean;
  portal?: ResetPortal | null;
}) {
  const form = useForm(
    { password: "", confirm: "" },
    {
      password: (v) =>
        !v
          ? "Create a new password."
          : v.length < passwordMinLength
            ? `Use at least ${passwordMinLength} characters.`
            : v.length > 128
              ? "Use at most 128 characters."
              : null,
      confirm: (v, all) =>
        !v ? "Enter the password again." : v !== all.password ? "The passwords don't match." : null,
    },
  );
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [expired, setExpired] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const doneHeading = useRef<HTMLHeadingElement>(null);

  // The form is replaced by the success card: its heading takes focus so the change is announced (A11Y-04).
  useEffect(() => {
    if (done) doneHeading.current?.focus();
  }, [done]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!form.submitAttempt()) return;
    setBusy(true);
    setFailure(null);
    const r = await resetPassword(form.values.password, token);
    setBusy(false);
    if (r.ok) {
      setDone(true);
      return;
    }
    if (r.code === "INVALID_TOKEN") {
      setExpired(true);
      return;
    }
    if (r.code === "PASSWORD_TOO_SHORT" || r.code === "PASSWORD_TOO_LONG" || r.code === "PASSWORD_EQUALS_EMAIL") {
      form.setServerErrors({ password: r.message ?? "Choose a different password." });
      return;
    }
    setFailure(describeAuthFailure(r));
  };

  if (expired) return <ResetLinkExpired portal={portal} />;
  if (done) {
    return (
      <Card tone="raised" className="flex flex-col gap-4 md:p-8" data-testid="reset-done">
        <span
          aria-hidden="true"
          className="flex size-12 items-center justify-center rounded-lg bg-success-strong-tint text-success-strong"
        >
          <CircleCheck size={24} />
        </span>
        <h1 ref={doneHeading} tabIndex={-1} className="t-h2 text-ink outline-none">
          Password changed
        </h1>
        <p className="t-body text-ink-muted">
          For your security we signed you out everywhere. Sign in with your new password.
        </p>
        <Button asChild variant="primary" size="lg" fullWidth>
          <Link href={signInHref(portal, true)}>Sign In</Link>
        </Button>
      </Card>
    );
  }
  return (
    <Card tone="raised" className="flex flex-col gap-4 md:p-8" data-testid="reset-card">
      <h1 className="t-h2 text-ink">Choose a new password</h1>
      <form {...form.formProps} noValidate onSubmit={submit} className="flex flex-col gap-4">
        <ErrorSummary
          items={form.summary({ password: "New password", confirm: "Confirm new password" })}
        />
        {failure ? <InlineAlert tone="error">{failure}</InlineAlert> : null}
        <FormField
          label="New password"
          hint={`At least ${passwordMinLength} characters.`}
          error={form.error("password")}
          required
        >
          <PasswordInput autoComplete="new-password" {...form.input("password")} />
          {strengthMeter ? (
            <PasswordStrengthMeter password={form.values.password} minLength={passwordMinLength} />
          ) : null}
        </FormField>
        <FormField label="Confirm new password" error={form.error("confirm")} required>
          <PasswordInput autoComplete="new-password" {...form.input("confirm")} />
        </FormField>
        <SubmitButton variant="primary" size="lg" fullWidth loading={busy}>
          Change Password
        </SubmitButton>
      </form>
    </Card>
  );
}
