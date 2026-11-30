"use client";
import { MailCheck } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { OTP_RESEND_COOLDOWN_SECONDS } from "@tenzen/shared";
import { Button, Card, FormField, InlineAlert, Input, Spinner, Stepper } from "@tenzen/ui";
import { withNextParam } from "@/lib/safe-next";
import { describeAuthFailure, sendVerificationOtp, verifyEmailOtp } from "./auth-api";
import { CodeInput, validateCode, validateEmail } from "./fields";
import {
  clearPendingVerification,
  readPendingVerification,
  savePendingVerification,
} from "./pending-verification";
import { SIGN_UP_STEPS, type AccountType } from "./sign-up-form";
import { SubmitButton } from "./submit-button";

/** WF-132 step 2: 6-digit email code (AUTH-02), resend with a 60 s cooldown (BR-AUTH-09). */
export function VerifyEmailForm({
  type: chosenType,
  next,
  otpExpiryMinutes,
}: {
  /** From sign-up; null when arriving from sign-in (the account type is then read from the session). */
  type: AccountType | null;
  next: string | null;
  /** Code lifetime from CFG-01 `auth.otpExpiryMinutes` (5 by default, 15 while FF_AUTH_POLICY is on). */
  otpExpiryMinutes: number;
}) {
  const type: AccountType = chosenType ?? "buyer";
  const [ready, setReady] = useState(false);
  const [email, setEmail] = useState<string | null>(null);
  const [emailDraft, setEmailDraft] = useState("");
  const [emailTouched, setEmailTouched] = useState(false);
  const [code, setCode] = useState("");
  const [codeTouched, setCodeTouched] = useState(false);
  const [cooldownUntil, setCooldownUntil] = useState<number>(0);
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [sentNotice, setSentNotice] = useState<string | null>(null);
  const [verified, setVerified] = useState(false);
  const codeRef = useRef<HTMLInputElement>(null);

  // sessionStorage is only readable after mount.
  useEffect(() => {
    const p = readPendingVerification();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time hydration from sessionStorage
    setReady(true);
    if (p) {
      setEmail(p.email);
      if (p.sentAt) setCooldownUntil(p.sentAt + OTP_RESEND_COOLDOWN_SECONDS * 1000);
    }
  }, []);

  const remaining = Math.max(0, Math.ceil((cooldownUntil - now) / 1000));
  useEffect(() => {
    if (remaining <= 0) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [remaining]);

  const send = async (to: string) => {
    setSending(true);
    setFailure(null);
    setSentNotice(null);
    const r = await sendVerificationOtp(to);
    setSending(false);
    const t = Date.now();
    setNow(t);
    if (r.ok) {
      setCooldownUntil(t + OTP_RESEND_COOLDOWN_SECONDS * 1000);
      savePendingVerification({ email: to, sentAt: t });
      setSentNotice(`We sent a new code to ${to}.`);
      codeRef.current?.focus();
      return;
    }
    if (r.code === "RESEND_COOLDOWN") {
      setCooldownUntil(t + (r.retryAfterSeconds ?? OTP_RESEND_COOLDOWN_SECONDS) * 1000);
      return;
    }
    setFailure(describeAuthFailure(r));
  };

  const verify = async (e: FormEvent) => {
    e.preventDefault();
    setCodeTouched(true);
    if (!email || validateCode(code)) {
      codeRef.current?.focus();
      return;
    }
    setBusy(true);
    setFailure(null);
    const r = await verifyEmailOtp(email, code);
    if (r.ok) {
      clearPendingVerification();
      setVerified(true);
      // Verification signs the user in (Better Auth autoSignInAfterVerification); continue to onboarding.
      window.location.assign(
        chosenType && !next ? `/onboarding/${chosenType}` : withNextParam("/auth/continue", next),
      );
      return;
    }
    setBusy(false);
    setFailure(
      r.code === "OTP_EXPIRED" || r.code === "OTP_HAS_EXPIRED"
        ? "That code has expired. Request a new code below."
        : describeAuthFailure(r),
    );
    // Keep the rejected code, selected so typing replaces it: clearing it would add a conflicting
    // "Enter the 6-digit code" error under the field next to the banner (UX WF-132 finding).
    codeRef.current?.focus();
    codeRef.current?.select();
  };

  const header = (
    <>
      {chosenType ? <Stepper steps={SIGN_UP_STEPS[chosenType]} current={1} /> : null}
      <span
        aria-hidden="true"
        className="flex size-12 items-center justify-center rounded-lg bg-slate-teal-100 text-ink"
      >
        <MailCheck size={24} />
      </span>
      {/* "Check your inbox" only once we know a code went to an address (UX WF-132 nit). */}
      <h1 className="t-h2 text-ink">{email ? "Check your inbox" : "Verify your email"}</h1>
    </>
  );

  /**
   * One status region that exists from first render, so "new code sent" and "verified" are announced reliably
   * (a region created together with its text often is not; A11Y-04). Visible copies are below.
   */
  const status = (
    <p role="status" className="sr-only" data-testid="verify-email-status">
      {verified ? "Email verified. Taking you to the next step." : (sentNotice ?? "")}
    </p>
  );

  if (!ready) {
    return (
      <Card tone="raised" className="flex flex-col gap-4 md:p-8" data-testid="verify-email-card">
        {header}
        <p role="status" className="t-body flex items-center gap-2 text-ink-muted">
          <Spinner /> Loading…
        </p>
      </Card>
    );
  }

  if (!email) {
    // Opened directly (new tab, or storage unavailable): ask which address to verify.
    const emailError = emailTouched ? validateEmail(emailDraft) : null;
    return (
      <Card tone="raised" className="flex flex-col gap-4 md:p-8" data-testid="verify-email-card">
        {header}
        <p className="t-body text-ink-muted">
          Enter the email you signed up with and we&apos;ll send you a 6-digit verification code,
          valid for {otpExpiryMinutes} minutes.
        </p>
        {failure ? <InlineAlert tone="error">{failure}</InlineAlert> : null}
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            setEmailTouched(true);
            if (validateEmail(emailDraft)) return;
            const to = emailDraft.trim();
            setEmail(to);
            void send(to);
          }}
        >
          <FormField label="Email" error={emailError ?? undefined} required>
            <Input
              type="email"
              autoComplete="email"
              value={emailDraft}
              onChange={(e) => setEmailDraft(e.target.value)}
              onBlur={() => setEmailTouched(true)}
              data-testid="verify-email-address"
            />
          </FormField>
          <SubmitButton variant="primary" size="lg" fullWidth loading={sending}>
            Send Code
          </SubmitButton>
        </form>
      </Card>
    );
  }

  return (
    <Card tone="raised" className="flex flex-col gap-4 md:p-8" data-testid="verify-email-card">
      {header}
      <p className="t-body text-ink-muted">
        We sent a 6-digit code to <strong className="text-ink">{email}</strong>. It&apos;s valid for{" "}
        <span data-testid="verify-email-expiry">{otpExpiryMinutes} minutes</span>. Enter it below. If
        it has expired, request a new one.
      </p>
      {status}
      {sentNotice ? (
        <div aria-hidden="true">
          <InlineAlert tone="success">{sentNotice}</InlineAlert>
        </div>
      ) : null}
      {failure ? (
        <div data-testid="verify-email-error">
          <InlineAlert tone="error">{failure}</InlineAlert>
        </div>
      ) : null}
      {verified ? (
        <div aria-hidden="true">
          <InlineAlert tone="success">Email verified. Taking you to the next step…</InlineAlert>
        </div>
      ) : null}
      <form noValidate onSubmit={verify} className="flex flex-col gap-4">
        <FormField
          label="Verification code"
          error={codeTouched ? (validateCode(code) ?? undefined) : undefined}
          required
        >
          <CodeInput
            ref={codeRef}
            name="otp"
            value={code}
            onValueChange={setCode}
            onBlur={() => setCodeTouched(true)}
            data-testid="verify-email-code"
          />
        </FormField>
        <SubmitButton variant="primary" size="lg" fullWidth loading={busy || verified}>
          Verify Email
        </SubmitButton>
      </form>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button
          variant="ghost"
          size="sm"
          loading={sending}
          {...(remaining > 0
            ? { disabledReason: `You can request a new code in ${remaining} seconds.` }
            : {})}
          onClick={() => void send(email)}
          data-testid="verify-email-resend"
        >
          {remaining > 0 ? `Resend Code (${remaining}s)` : "Resend Code"}
        </Button>
        <Button asChild variant="link" size="sm">
          <Link href={`/auth/sign-up?type=${type}`} onClick={() => clearPendingVerification()}>
            Use a Different Email
          </Link>
        </Button>
      </div>
    </Card>
  );
}
