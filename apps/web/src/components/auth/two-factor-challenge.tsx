"use client";
import { ShieldCheck } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { backupCodeVerifySchema } from "@tenzen/shared";
import { Button, Checkbox, FormField, InlineAlert, Input } from "@tenzen/ui";
import { describeAuthFailure, verifyBackupCode, verifyTotp } from "./auth-api";
import { CodeInput, validateCode } from "./fields";
import { SubmitButton } from "./submit-button";

/**
 * Second sign-in step (WF-057, and WF-131 "Two-factor (if enabled)"): 6-digit TOTP code or a single-use backup
 * code, plus "Trust this device for 30 days" (BR-AUTH-04). Works for the sign-in challenge (no session yet) and
 * for a staff session that still has to pass 2FA.
 */
export function TwoFactorChallenge({
  email,
  onVerified,
  onBack,
  submitLabel = "Verify & Sign In",
  headingLevel = 1,
}: {
  email?: string | null;
  onVerified: () => void;
  onBack: () => void;
  submitLabel?: string;
  /** 2 when the page already has its own h1 (WF-131 hero). */
  headingLevel?: 1 | 2;
}) {
  const [mode, setMode] = useState<"totp" | "backup">("totp");
  const [code, setCode] = useState("");
  const [backup, setBackup] = useState("");
  const [trust, setTrust] = useState(false);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const expiredHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, [mode]);
  // The form is replaced by the expired state: focus its heading so the change is announced (A11Y-04).
  useEffect(() => {
    if (expired) expiredHeading.current?.focus();
  }, [expired]);

  const fieldError =
    touched && mode === "totp"
      ? validateCode(code)
      : touched && mode === "backup" && !backupCodeVerifySchema.shape.code.safeParse(backup).success
        ? "Enter one of your backup codes."
        : null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    const invalid =
      mode === "totp"
        ? validateCode(code)
        : backupCodeVerifySchema.shape.code.safeParse(backup).success
          ? null
          : "invalid";
    if (invalid) {
      inputRef.current?.focus();
      return;
    }
    setBusy(true);
    setFailure(null);
    const r =
      mode === "totp"
        ? await verifyTotp(code, trust)
        : await verifyBackupCode(backup.trim(), trust);
    if (r.ok) {
      onVerified();
      return;
    }
    setBusy(false);
    if (r.code === "INVALID_TWO_FACTOR_COOKIE" || (r.status === 401 && r.code === "UNAUTHORIZED")) {
      setExpired(true);
      return;
    }
    setFailure(describeAuthFailure(r));
    // Keep the rejected code, selected so typing replaces it: clearing it would add a conflicting
    // "Enter the 6-digit code" error under the field next to the banner (UX WF-132 finding).
    inputRef.current?.focus();
    inputRef.current?.select();
  };

  if (expired) {
    const Heading = headingLevel === 1 ? "h1" : "h2";
    return (
      <div className="flex flex-col gap-4" data-testid="two-factor-expired">
        <Heading ref={expiredHeading} tabIndex={-1} className="t-h2 text-ink outline-none">
          Your verification step expired
        </Heading>
        <InlineAlert tone="warning">
          For your security the second step only stays open for a few minutes. Sign in again to get
          a new prompt.
        </InlineAlert>
        <Button variant="primary" size="lg" fullWidth onClick={onBack}>
          Sign In Again
        </Button>
      </div>
    );
  }

  return (
    <form
      noValidate
      onSubmit={submit}
      className="flex flex-col gap-4"
      data-testid="two-factor-form"
    >
      <span
        aria-hidden="true"
        className="flex size-12 items-center justify-center rounded-lg bg-slate-teal-100 text-ink"
      >
        <ShieldCheck size={24} />
      </span>
      {headingLevel === 1 ? (
        <h1 className="t-h2 text-ink">Two-Factor Verification</h1>
      ) : (
        <h2 className="t-h2 text-ink">Two-Factor Verification</h2>
      )}
      <p className="t-body text-ink-muted">
        {mode === "totp"
          ? `Enter the 6-digit code from your authenticator app${email ? ` for ${email}` : ""}.`
          : "Enter one of the backup codes you saved when you set up two-factor authentication. Each code works once."}
      </p>
      {failure ? (
        <div data-testid="two-factor-error">
          <InlineAlert tone="error">{failure}</InlineAlert>
        </div>
      ) : null}
      {mode === "totp" ? (
        <FormField label="Verification code" error={fieldError ?? undefined} required>
          <CodeInput
            ref={inputRef}
            name="code"
            value={code}
            onValueChange={setCode}
            onBlur={() => setTouched(true)}
            data-testid="two-factor-code"
          />
        </FormField>
      ) : (
        <FormField label="Backup code" error={fieldError ?? undefined} required>
          <Input
            ref={inputRef}
            name="backupCode"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            value={backup}
            onChange={(e) => setBackup(e.target.value)}
            onBlur={() => setTouched(true)}
            className="font-mono"
            data-testid="two-factor-backup-code"
          />
        </FormField>
      )}
      <Checkbox
        label="Trust this device for 30 days"
        hint="Skip this step on this browser for 30 days. Don't use on shared computers."
        checked={trust}
        onCheckedChange={(v) => setTrust(v === true)}
      />
      <SubmitButton variant="primary" size="lg" fullWidth loading={busy}>
        {submitLabel}
      </SubmitButton>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button
          variant="link"
          size="sm"
          onClick={() => {
            setMode(mode === "totp" ? "backup" : "totp");
            setTouched(false);
            setFailure(null);
          }}
        >
          {mode === "totp" ? "Use a Backup Code" : "Use Authenticator Code"}
        </Button>
        <Button variant="link" size="sm" onClick={onBack}>
          Back to Sign In
        </Button>
      </div>
    </form>
  );
}
