"use client";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button, Card, Checkbox, FormField, InlineAlert, Input } from "@tenzen/ui";
import { withNextParam } from "@/lib/safe-next";
import { describeAuthFailure, signInEmail, type AuthFailure } from "./auth-api";
import { ErrorSummary } from "./error-summary";
import { PasswordInput, validateEmail } from "./fields";
import { savePendingVerification } from "./pending-verification";
import { TwoFactorChallenge } from "./two-factor-challenge";
import { useForm } from "./use-form";
import { SubmitButton } from "./submit-button";

type Notice = "timeout" | "suspended" | "reset" | null;

/** WF-131 sign-in card for buyers and suppliers. */
export function SignInForm({ next, notice }: { next: string | null; notice: Notice }) {
  const [step, setStep] = useState<"credentials" | "two-factor">("credentials");
  const [email, setEmail] = useState<string | null>(null);
  /** True after "Back to Sign In" from the 2FA step: the credentials heading takes focus (A11Y-04). */
  const [returned, setReturned] = useState(false);
  const continueTo = withNextParam("/auth/continue", next);

  return (
    <Card tone="raised" className="flex min-w-0 flex-col gap-4 md:p-8" data-testid="sign-in-card">
      {step === "two-factor" ? (
        <TwoFactorChallenge
          email={email}
          submitLabel="Verify & Continue"
          headingLevel={2}
          onVerified={() => window.location.assign(continueTo)}
          onBack={() => {
            setReturned(true);
            setStep("credentials");
          }}
        />
      ) : (
        <Credentials
          next={next}
          notice={notice}
          focusHeading={returned}
          onTwoFactor={(e) => {
            setEmail(e);
            setStep("two-factor");
          }}
          onSignedIn={() => window.location.assign(continueTo)}
        />
      )}
    </Card>
  );
}

function Credentials({
  next,
  notice,
  focusHeading,
  onTwoFactor,
  onSignedIn,
}: {
  next: string | null;
  notice: Notice;
  focusHeading: boolean;
  onTwoFactor: (email: string) => void;
  onSignedIn: () => void;
}) {
  const form = useForm(
    { email: "", password: "" },
    {
      email: validateEmail,
      password: (v) => (v ? null : "Enter your password."),
    },
  );
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<AuthFailure | null>(null);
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
    const r = await signInEmail({ email, password: form.values.password, rememberMe: remember });
    if (r.ok) {
      if (r.data.twoFactorRedirect) {
        setBusy(false);
        onTwoFactor(email);
        return;
      }
      // Staff who still need TOTP enrolment land on the console 2FA step through /auth/continue.
      onSignedIn();
      return;
    }
    setBusy(false);
    setFailure(r);
    if (r.code === "EMAIL_NOT_VERIFIED") savePendingVerification({ email, sentAt: null });
    form.set("password", "");
  };

  const banner =
    notice === "timeout" ? (
      <InlineAlert tone="warning" title="You were signed out">
        Your session ended. Sign in again to pick up where you left off.
      </InlineAlert>
    ) : notice === "suspended" ? (
      <InlineAlert
        tone="error"
        action={
          <Button asChild variant="secondary" size="sm">
            <Link href="/help#contact">Contact Support</Link>
          </Button>
        }
      >
        This account is suspended. Contact support to restore access.
      </InlineAlert>
    ) : notice === "reset" ? (
      <InlineAlert tone="success">
        Your password was changed. Sign in with your new password.
      </InlineAlert>
    ) : null;

  const failureAlert = failure ? (
    <div data-testid="sign-in-error">
      {failure.code === "EMAIL_NOT_VERIFIED" ? (
        <InlineAlert
          tone="warning"
          action={
            <Button asChild variant="secondary" size="sm">
              <Link href={withNextParam("/auth/verify-email", next)}>Verify Email</Link>
            </Button>
          }
        >
          {describeAuthFailure(failure)}
        </InlineAlert>
      ) : failure.code === "ACCOUNT_SUSPENDED" ? (
        <InlineAlert
          tone="error"
          action={
            <Button asChild variant="secondary" size="sm">
              <Link href="/help#contact">Contact Support</Link>
            </Button>
          }
        >
          {describeAuthFailure(failure)}
        </InlineAlert>
      ) : (
        <InlineAlert tone="error">{describeAuthFailure(failure)}</InlineAlert>
      )}
    </div>
  ) : null;

  return (
    <form {...form.formProps} noValidate onSubmit={submit} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 ref={heading} tabIndex={-1} className="t-h2 text-ink outline-none">
          Sign In
        </h2>
        <p className="t-body text-ink-muted">
          Use the email you registered with as a buyer or a supplier.
        </p>
      </div>
      <ErrorSummary
        items={form.summary({ email: "Work email", password: "Password" })}
      />
      {banner}
      {failureAlert}
      <FormField label="Work email" error={form.error("email")} required>
        <Input
          type="email"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="name@company.com"
          {...form.input("email")}
          data-testid="sign-in-email"
        />
      </FormField>
      <FormField label="Password" error={form.error("password")} required>
        <PasswordInput
          autoComplete="current-password"
          {...form.input("password")}
          data-testid="sign-in-password"
        />
      </FormField>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Checkbox
          label="Keep me signed in on this device"
          hint="For 7 days. Leave unticked on shared computers."
          checked={remember}
          onCheckedChange={(v) => setRemember(v === true)}
        />
        <Button asChild variant="link" size="sm">
          <Link href="/auth/forgot">Forgot password?</Link>
        </Button>
      </div>
      <SubmitButton
        variant="primary"
        size="lg"
        fullWidth
        loading={busy}
        data-testid="sign-in-submit"
      >
        Sign In
      </SubmitButton>
      <p className="t-small text-ink-muted">
        After sign-in, buyers land on their Buyer Dashboard and suppliers on their Supplier
        Dashboard.
      </p>
      <div aria-hidden="true" className="h-px bg-line" />
      <div className="flex flex-wrap items-center gap-2">
        <p className="t-body text-ink-muted">New buyer?</p>
        <Button asChild variant="secondary" size="sm">
          <Link href="/auth/sign-up?type=buyer">Create Buyer Account</Link>
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <p className="t-body text-ink-muted">Manufacturer or exporter?</p>
        <Button asChild variant="outline" size="sm">
          <Link href="/auth/sign-up?type=supplier">Become a Seller</Link>
        </Button>
      </div>
    </form>
  );
}
