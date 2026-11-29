"use client";
import { CircleCheck, KeyRound } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Button, Card, FormField, InlineAlert, Input } from "@tenzen/ui";
import { describeAuthFailure, requestPasswordReset, resetPassword } from "./auth-api";
import { PasswordInput, validateEmail } from "./fields";
import { useForm } from "./use-form";

/** /auth/forgot (WF-131 "Forgot password" state, spec 04 §6). Always the same answer (BR-AUTH-06). */
export function ForgotPasswordForm({ linkMinutes }: { linkMinutes: number }) {
  const form = useForm({ email: "" }, { email: validateEmail });
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!form.submitAttempt()) return;
    setBusy(true);
    setFailure(null);
    const r = await requestPasswordReset(form.values.email.trim(), "/auth/reset");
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
      <h1 className="t-h2 text-ink">Reset your password</h1>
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
            <Link href="/auth/sign-in">Back to Sign In</Link>
          </Button>
        </>
      ) : (
        <form {...form.formProps} noValidate onSubmit={submit} className="flex flex-col gap-4">
          <p className="t-body text-ink-muted">
            Enter your email and we&apos;ll send a reset link valid for {linkMinutes} minutes.
          </p>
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
          <Button type="submit" variant="primary" size="lg" fullWidth loading={busy}>
            Send Reset Link
          </Button>
          <Button asChild variant="link" size="sm" className="self-start">
            <Link href="/auth/sign-in">Back to Sign In</Link>
          </Button>
        </form>
      )}
    </Card>
  );
}

/** Expired or already-used reset link (BR-AUTH-06 "expired reset link has its own state"). */
export function ResetLinkExpired() {
  return (
    <Card tone="raised" className="flex flex-col gap-4 md:p-8" data-testid="reset-expired">
      <h1 className="t-h2 text-ink">This reset link has expired</h1>
      <p className="t-body text-ink-muted">
        Reset links work once and only for a limited time. Request a new link to choose a password.
      </p>
      <Button asChild variant="primary" size="lg" fullWidth>
        <Link href="/auth/forgot">Request a New Link</Link>
      </Button>
    </Card>
  );
}

/** /auth/reset/[token]: choose a new password (AUTH-06). Signs out every session (server rule). */
export function ResetPasswordForm({
  token,
  passwordMinLength,
}: {
  token: string;
  passwordMinLength: number;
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
    if (r.code === "PASSWORD_TOO_SHORT" || r.code === "PASSWORD_TOO_LONG") {
      form.setServerErrors({ password: r.message ?? "Choose a different password." });
      return;
    }
    setFailure(describeAuthFailure(r));
  };

  if (expired) return <ResetLinkExpired />;
  if (done) {
    return (
      <Card tone="raised" className="flex flex-col gap-4 md:p-8" data-testid="reset-done">
        <span
          aria-hidden="true"
          className="flex size-12 items-center justify-center rounded-lg bg-success-strong-tint text-success-strong"
        >
          <CircleCheck size={24} />
        </span>
        <h1 className="t-h2 text-ink">Password changed</h1>
        <p className="t-body text-ink-muted">
          For your security we signed you out everywhere. Sign in with your new password.
        </p>
        <Button asChild variant="primary" size="lg" fullWidth>
          <Link href="/auth/sign-in?reset=done">Sign In</Link>
        </Button>
      </Card>
    );
  }
  return (
    <Card tone="raised" className="flex flex-col gap-4 md:p-8" data-testid="reset-card">
      <h1 className="t-h2 text-ink">Choose a new password</h1>
      <form {...form.formProps} noValidate onSubmit={submit} className="flex flex-col gap-4">
        {failure ? <InlineAlert tone="error">{failure}</InlineAlert> : null}
        <FormField
          label="New password"
          hint={`At least ${passwordMinLength} characters.`}
          error={form.error("password")}
          required
        >
          <PasswordInput autoComplete="new-password" {...form.input("password")} />
        </FormField>
        <FormField label="Confirm new password" error={form.error("confirm")} required>
          <PasswordInput autoComplete="new-password" {...form.input("confirm")} />
        </FormField>
        <Button type="submit" variant="primary" size="lg" fullWidth loading={busy}>
          Change Password
        </Button>
      </form>
    </Card>
  );
}
