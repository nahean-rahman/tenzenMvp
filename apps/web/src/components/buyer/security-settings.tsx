"use client";
import { usePathname } from "next/navigation";
import { PASSWORD_EQUALS_EMAIL_MESSAGE, passwordEqualsEmail } from "@tenzen/shared";
import { Copy, LogOut, MonitorSmartphone, ShieldCheck, ShieldOff } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Checkbox,
  ConfirmDialog,
  DateText,
  Dialog,
  EmptyState,
  FormField,
  InlineAlert,
  PasswordStrengthMeter,
  useToast,
} from "@tenzen/ui";
import { ErrorSummary } from "@/components/auth/error-summary";
import { CodeInput, PasswordInput, validateCode } from "@/components/auth/fields";
import { SubmitButton } from "@/components/auth/submit-button";
import { setupKeyFromUri, TotpQr } from "@/components/auth/totp-qr";
import { useForm } from "@/components/auth/use-form";
import { focusAfter } from "@/lib/focus-after";
import {
  changePassword,
  disableTwoFactor,
  enableTwoFactor,
  getMe,
  listSessions,
  revokeSession,
  verifyTotp,
  type ApiFailure,
  type MySession,
} from "./api";
import { PanelLoadFailure, PanelSkeleton, SessionExpired, useResource } from "./states";

/** Sign-in return path: the page this panel is on (WF-029 buyer, WF-055 supplier reuse it). */
function useNext(): string {
  return usePathname() || "/buyer/settings/security";
}
const WRONG_PASSWORD = new Set(["INVALID_PASSWORD", "INVALID_EMAIL_OR_PASSWORD"]);
const WRONG_CODE = new Set(["INVALID_CODE", "INVALID_TWO_FACTOR_CODE", "INVALID_TOTP"]);

/** Plain-language text for a Better Auth (/api/auth) failure on this tab. */
function authMessage(f: ApiFailure, what: string): string {
  if (f.code === "TOO_MANY_REQUESTS" || f.status === 429) {
    return "Too many attempts in a short time. Wait a minute and try again.";
  }
  if (f.code === "IMPERSONATION_READ_ONLY")
    return "You are viewing as another user. This session is read-only.";
  if (f.code === "TWO_FACTOR_REQUIRED_FOR_STAFF")
    return "Two-factor authentication is mandatory for staff accounts.";
  if (f.status === 0) return "We couldn't reach Tenzen. Check your connection and try again.";
  if (f.status >= 500) {
    return `Something went wrong on our side. Try again in a moment${f.requestId ? ` (reference ${f.requestId})` : ""}.`;
  }
  return f.message ?? `We couldn't ${what}. Try again.`;
}

/** A short, readable name for a session's device ("Chrome on macOS"); never shows the raw token. */
export function deviceName(ua: string | null | undefined): string {
  if (!ua) return "Unknown device";
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /Firefox\//.test(ua)
      ? "Firefox"
      : /Chrome\//.test(ua)
        ? "Chrome"
        : /Safari\//.test(ua)
          ? "Safari"
          : /playwright|HeadlessChrome/i.test(ua)
            ? "Automated browser"
            : "Browser";
  const os = /Windows/.test(ua)
    ? "Windows"
    : /Mac OS X|Macintosh/.test(ua)
      ? /iPhone|iPad/.test(ua)
        ? "iOS"
        : "macOS"
      : /Android/.test(ua)
        ? "Android"
        : /Linux/.test(ua)
          ? "Linux"
          : null;
  return os ? `${browser} on ${os}` : browser;
}

/**
 * WF-029 "Security" (spec 04 §13 Password & security): change password (AUTH-12), optional two-factor
 * authentication for buyers (BR-AUTH-05; AUTH-09/10 to turn on, AUTH-15 to turn off) and active sessions
 * (AUTH-13 list, AUTH-14 sign out another session).
 */
export function SecuritySettings({
  passwordMinLength,
  strengthMeter = false,
}: {
  passwordMinLength: number;
  /** BR-AUTH-12 (FF_AUTH_POLICY): strength meter under "New password". */
  strengthMeter?: boolean;
}) {
  const NEXT = useNext();
  const me = useResource(getMe);
  const email = me.res.state === "ready" ? me.res.data.user.email : null;
  return (
    <div className="flex flex-col gap-6" data-testid="security-settings">
      <PasswordCard minLength={passwordMinLength} strengthMeter={strengthMeter} email={email} />
      {me.res.state === "loading" ? (
        <PanelSkeleton label="Loading two-factor authentication" />
      ) : me.res.state === "error" ? (
        <PanelLoadFailure
          failure={me.res.failure}
          onRetry={() => void me.reload()}
          resource="two-factor authentication"
          next={NEXT}
        />
      ) : (
        <TwoFactorCard
          enabled={me.res.data.user.twoFactorEnabled}
          onChanged={() => void me.reload({ quiet: true })}
        />
      )}
      <SessionsCard />
    </div>
  );
}

type PwKey = "currentPassword" | "newPassword" | "confirmPassword";
const PW_LABELS: Record<PwKey, string> = {
  currentPassword: "Current password",
  newPassword: "New password",
  confirmPassword: "Confirm new password",
};

function PasswordCard({
  minLength,
  strengthMeter,
  email,
}: {
  minLength: number;
  strengthMeter: boolean;
  email: string | null;
}) {
  const NEXT = useNext();
  const toast = useToast();
  const [signOutOthers, setSignOutOthers] = useState(true);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const form = useForm<PwKey>(
    { currentPassword: "", newPassword: "", confirmPassword: "" },
    {
      currentPassword: (v) => (v ? null : "Enter your current password."),
      newPassword: (v, all) =>
        !v
          ? "Enter a new password."
          : v.length < minLength
            ? `Use at least ${minLength} characters.`
            : v.length > 128
              ? "Use 128 characters or fewer."
              : v === all.currentPassword
                ? "Choose a password different from your current one."
                : passwordEqualsEmail(v, email)
                  ? PASSWORD_EQUALS_EMAIL_MESSAGE
                  : null,
      confirmPassword: (v, all) =>
        !v
          ? "Enter the new password again."
          : v !== all.newPassword
            ? "The passwords don't match."
            : null,
    },
  );

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setFailure(null);
    if (!form.submitAttempt()) return;
    setBusy(true);
    const r = await changePassword({
      currentPassword: form.values.currentPassword,
      newPassword: form.values.newPassword,
      revokeOtherSessions: signOutOthers,
    });
    setBusy(false);
    if (r.ok) {
      toast.toast({
        tone: "success",
        title: "Password changed",
        ...(signOutOthers ? { description: "Your other sessions were signed out." } : {}),
      });
      setFormKey((k) => k + 1);
      return;
    }
    if (r.code !== null && WRONG_PASSWORD.has(r.code)) {
      form.setServerErrors({ currentPassword: "That isn't your current password." });
      return;
    }
    if (r.status === 401) return setExpired(true);
    if (r.code === "PASSWORD_EQUALS_EMAIL") {
      form.setServerErrors({ newPassword: r.message ?? PASSWORD_EQUALS_EMAIL_MESSAGE });
      return;
    }
    if (r.code === "PASSWORD_TOO_SHORT" || r.code === "PASSWORD_TOO_LONG") {
      form.setServerErrors({ newPassword: r.message ?? `Use at least ${minLength} characters.` });
      return;
    }
    if (r.issues.length) {
      const errs: Record<string, string> = {};
      for (const i of r.issues) if (!errs[i.path]) errs[i.path] = i.message;
      if (form.setServerErrors(errs) > 0) return;
    }
    setFailure(authMessage(r, "change your password"));
  };

  return (
    <Card as="section" aria-labelledby="pw-title" className="flex flex-col gap-4">
      <CardHeader
        title={<span id="pw-title">Password</span>}
        subtitle="Change the password you sign in with."
      />
      {expired ? <SessionExpired next={NEXT} /> : null}
      {failure ? (
        <div data-testid="password-error">
          <InlineAlert tone="error" title="Your password wasn't changed">
            {failure}
          </InlineAlert>
        </div>
      ) : null}
      <ErrorSummary items={form.summary(PW_LABELS)} />
      <form
        key={formKey}
        {...form.formProps}
        noValidate
        onSubmit={submit}
        className="flex flex-col gap-4"
        data-testid="password-form"
      >
        <div className="grid grid-cols-1 gap-5 @3xl:grid-cols-3">
          <FormField
            label={PW_LABELS.currentPassword}
            error={form.error("currentPassword")}
            required
          >
            <PasswordInput autoComplete="current-password" {...form.input("currentPassword")} />
          </FormField>
          <FormField
            label={PW_LABELS.newPassword}
            hint={`At least ${minLength} characters.`}
            error={form.error("newPassword")}
            required
          >
            <PasswordInput autoComplete="new-password" {...form.input("newPassword")} />
            {strengthMeter ? (
              <PasswordStrengthMeter password={form.values.newPassword} minLength={minLength} email={email} />
            ) : null}
          </FormField>
          <FormField
            label={PW_LABELS.confirmPassword}
            error={form.error("confirmPassword")}
            required
          >
            <PasswordInput autoComplete="new-password" {...form.input("confirmPassword")} />
          </FormField>
        </div>
        <Checkbox
          label="Sign out of my other sessions"
          hint="Recommended if you think someone else knows your password."
          checked={signOutOthers}
          onCheckedChange={(v) => setSignOutOthers(v === true)}
        />
        <div className="flex justify-end">
          <SubmitButton variant="primary" loading={busy} data-testid="password-save">
            Change Password
          </SubmitButton>
        </div>
      </form>
    </Card>
  );
}

function TwoFactorCard({ enabled, onChanged }: { enabled: boolean; onChanged: () => void }) {
  const [dialog, setDialog] = useState<"enable" | "disable" | null>(null);
  return (
    <Card
      as="section"
      aria-labelledby="tfa-title"
      className="flex flex-col gap-4"
      data-testid="two-factor-card"
    >
      <CardHeader
        title={<span id="tfa-title">Two-factor authentication</span>}
        subtitle="A code from an authenticator app is asked for after your password when you sign in."
        actions={
          enabled ? (
            <Badge tone="success" data-testid="two-factor-status">
              On
            </Badge>
          ) : (
            <Badge tone="info" data-testid="two-factor-status">
              Recommended
            </Badge>
          )
        }
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="t-body text-ink">
          {enabled
            ? "Two-factor authentication is on for your account."
            : "Two-factor authentication is off. Turning it on protects your account if your password leaks."}
        </p>
        {enabled ? (
          <Button
            variant="outline"
            iconLeft={<ShieldOff aria-hidden="true" size={16} />}
            onClick={() => setDialog("disable")}
            data-testid="two-factor-disable"
          >
            Turn Off
          </Button>
        ) : (
          <Button
            variant="secondary"
            iconLeft={<ShieldCheck aria-hidden="true" size={16} />}
            onClick={() => setDialog("enable")}
            data-testid="two-factor-enable"
          >
            Turn On
          </Button>
        )}
      </div>
      <EnableTwoFactorDialog
        open={dialog === "enable"}
        onClose={(done) => {
          setDialog(null);
          if (done) {
            onChanged();
            focusAfter(() =>
              document.querySelector<HTMLElement>('[data-testid="two-factor-disable"]'),
            );
          }
        }}
      />
      <DisableTwoFactorDialog
        open={dialog === "disable"}
        onClose={(done) => {
          setDialog(null);
          if (done) {
            onChanged();
            focusAfter(() =>
              document.querySelector<HTMLElement>('[data-testid="two-factor-enable"]'),
            );
          }
        }}
      />
    </Card>
  );
}

function EnableTwoFactorDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: (done: boolean) => void;
}) {
  const toast = useToast();
  const [step, setStep] = useState<"password" | "scan" | "codes">("password");
  const [password, setPassword] = useState("");
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState<string | null>(null);
  const [secret, setSecret] = useState<{ uri: string; backupCodes: string[] } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pwRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);

  const reset = () => {
    setStep("password");
    setPassword("");
    setPasswordError(null);
    setCode("");
    setCodeError(null);
    setSecret(null);
    setFailure(null);
  };
  const close = (done: boolean) => {
    reset();
    onClose(done);
  };

  const start = async (e: FormEvent) => {
    e.preventDefault();
    setFailure(null);
    if (!password) {
      setPasswordError("Enter your password.");
      pwRef.current?.focus();
      return;
    }
    setBusy(true);
    const r = await enableTwoFactor(password);
    setBusy(false);
    if (r.ok) {
      setSecret({ uri: r.data.totpURI, backupCodes: r.data.backupCodes });
      setStep("scan");
      return;
    }
    if (r.code !== null && WRONG_PASSWORD.has(r.code)) {
      setPasswordError("That isn't your password.");
      pwRef.current?.focus();
      return;
    }
    setFailure(authMessage(r, "start the setup"));
  };

  const confirm = async (e: FormEvent) => {
    e.preventDefault();
    setFailure(null);
    const bad = validateCode(code);
    if (bad) {
      setCodeError(bad);
      codeRef.current?.focus();
      return;
    }
    setBusy(true);
    const r = await verifyTotp(code);
    setBusy(false);
    if (r.ok) {
      setStep("codes");
      toast.toast({ tone: "success", title: "Two-factor authentication is on" });
      return;
    }
    if (r.code !== null && WRONG_CODE.has(r.code)) {
      setCodeError(
        "That code didn't match. Check that your phone's time is set automatically, then enter the newest code.",
      );
      codeRef.current?.focus();
      return;
    }
    setFailure(authMessage(r, "confirm the code"));
  };

  const setupKey = secret ? setupKeyFromUri(secret.uri) : null;

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && close(step === "codes")}
      title={step === "codes" ? "Save your backup codes" : "Turn on two-factor authentication"}
      description={
        step === "password"
          ? "Confirm your password to start."
          : step === "scan"
            ? "Scan the QR code with an authenticator app, then enter the 6-digit code it shows."
            : "Each code lets you sign in once if you lose your phone. They are shown only now."
      }
      size="sm"
    >
      {failure ? (
        <div className="mb-4" data-testid="two-factor-error">
          <InlineAlert tone="error">{failure}</InlineAlert>
        </div>
      ) : null}
      {step === "password" ? (
        <form
          noValidate
          onSubmit={start}
          className="flex flex-col gap-4"
          data-testid="two-factor-password-form"
        >
          <FormField label="Password" error={passwordError ?? undefined} required>
            <PasswordInput
              ref={pwRef}
              autoComplete="current-password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                setPasswordError(null);
              }}
            />
          </FormField>
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => close(false)}>
              Cancel
            </Button>
            <SubmitButton variant="primary" loading={busy}>
              Continue
            </SubmitButton>
          </div>
        </form>
      ) : step === "scan" && secret ? (
        <form
          noValidate
          onSubmit={confirm}
          className="flex flex-col gap-4"
          data-testid="two-factor-scan-form"
        >
          <div className="flex flex-col items-center gap-2">
            <TotpQr uri={secret.uri} />
            {setupKey ? (
              <p className="t-small text-center text-ink-muted">
                Can&apos;t scan? Enter this key:{" "}
                <span className="t-mono-id break-all text-ink" data-testid="two-factor-setup-key">
                  {setupKey}
                </span>
              </p>
            ) : null}
          </div>
          <FormField label="6-digit code" error={codeError ?? undefined} required>
            <CodeInput
              ref={codeRef}
              value={code}
              onValueChange={(v) => {
                setCode(v);
                setCodeError(null);
              }}
              data-testid="two-factor-code"
            />
          </FormField>
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => close(false)}>
              Cancel
            </Button>
            <SubmitButton variant="primary" loading={busy} data-testid="two-factor-confirm">
              Turn On
            </SubmitButton>
          </div>
        </form>
      ) : secret ? (
        <div className="flex flex-col gap-4" data-testid="backup-codes">
          <ul
            className="grid grid-cols-2 gap-2 rounded-lg border border-line bg-surface p-4"
            aria-label="Backup codes"
          >
            {secret.backupCodes.map((c) => (
              <li key={c} className="t-mono-id text-[14px] text-ink">
                {c}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              variant="outline"
              iconLeft={<Copy aria-hidden="true" size={16} />}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(secret.backupCodes.join("\n"));
                  toast.toast({ tone: "success", title: "Backup codes copied" });
                } catch {
                  toast.toast({
                    tone: "error",
                    title: "Copy didn't work in this browser",
                    description: "Select the codes and copy them instead.",
                  });
                }
              }}
            >
              Copy Codes
            </Button>
            <Button variant="primary" onClick={() => close(true)} data-testid="two-factor-done">
              Done
            </Button>
          </div>
        </div>
      ) : null}
    </Dialog>
  );
}

function DisableTwoFactorDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: (done: boolean) => void;
}) {
  const toast = useToast();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  const close = (done: boolean) => {
    setPassword("");
    setError(null);
    setFailure(null);
    onClose(done);
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setFailure(null);
    if (!password) {
      setError("Enter your password.");
      ref.current?.focus();
      return;
    }
    setBusy(true);
    const r = await disableTwoFactor(password);
    setBusy(false);
    if (r.ok) {
      toast.toast({ tone: "success", title: "Two-factor authentication is off" });
      close(true);
      return;
    }
    if (r.code !== null && WRONG_PASSWORD.has(r.code)) {
      setError("That isn't your password.");
      ref.current?.focus();
      return;
    }
    setFailure(authMessage(r, "turn it off"));
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && close(false)}
      title="Turn off two-factor authentication?"
      description="Signing in will need only your password. Confirm your password to continue."
      size="sm"
      mobileSheet="auto"
    >
      {failure ? (
        <div className="mb-4" data-testid="two-factor-error">
          <InlineAlert tone="error">{failure}</InlineAlert>
        </div>
      ) : null}
      <form
        noValidate
        onSubmit={submit}
        className="flex flex-col gap-4"
        data-testid="two-factor-disable-form"
      >
        <FormField label="Password" error={error ?? undefined} required>
          <PasswordInput
            ref={ref}
            autoComplete="current-password"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              setError(null);
            }}
          />
        </FormField>
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => close(false)}>
            Cancel
          </Button>
          <SubmitButton variant="danger" loading={busy} data-testid="two-factor-disable-confirm">
            Turn Off
          </SubmitButton>
        </div>
      </form>
    </Dialog>
  );
}

function SessionsCard() {
  const NEXT = useNext();
  const toast = useToast();
  const sessions = useResource(listSessions);
  const [pending, setPending] = useState<MySession | null>(null);

  const body = () => {
    if (sessions.res.state === "loading") return <PanelSkeleton label="Loading your sessions" />;
    if (sessions.res.state === "error") {
      return (
        <PanelLoadFailure
          failure={sessions.res.failure}
          onRetry={() => void sessions.reload()}
          resource="your sessions"
          next={NEXT}
          headingLevel={2}
        />
      );
    }
    const list = sessions.res.data;
    if (list.length === 0) {
      return (
        <EmptyState
          title="No active sessions"
          description="Sessions appear here when you sign in."
          headingLevel={3}
        />
      );
    }
    return (
      <ul className="flex flex-col divide-y divide-line" data-testid="session-list">
        {list.map((s) => (
          <li
            key={s.id}
            className="flex flex-wrap items-center justify-between gap-3 py-3"
            data-testid="session-row"
            data-current={s.current ? "true" : "false"}
          >
            <div className="flex min-w-0 items-start gap-3">
              <MonitorSmartphone
                aria-hidden="true"
                size={20}
                className="mt-0.5 shrink-0 text-ink-muted"
              />
              <div className="min-w-0">
                <p className="t-body-strong text-ink">
                  {deviceName(s.userAgent)}
                  {s.current ? (
                    <Badge tone="success" className="ml-2">
                      This device
                    </Badge>
                  ) : null}
                </p>
                <p className="t-small text-ink-muted">
                  Signed in <DateText value={s.createdAt} />
                  {s.ipAddress ? ` · IP ${s.ipAddress}` : ""} · Expires{" "}
                  <DateText value={s.expiresAt} />
                </p>
              </div>
            </div>
            {s.current ? null : (
              <Button
                variant="ghost"
                size="sm"
                className="text-error-strong"
                iconLeft={<LogOut aria-hidden="true" size={16} />}
                onClick={() => setPending(s)}
              >
                Sign Out<span className="sr-only"> {deviceName(s.userAgent)} session</span>
              </Button>
            )}
          </li>
        ))}
      </ul>
    );
  };

  return (
    <Card
      as="section"
      aria-labelledby="sessions-title"
      className="flex flex-col gap-2"
      data-testid="sessions-card"
    >
      <CardHeader
        title={
          <span id="sessions-title" tabIndex={-1} className="outline-none">
            Active sessions
          </span>
        }
        subtitle="Devices where your account is signed in. Sign out any you don't recognise."
      />
      {body()}
      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(o) => !o && setPending(null)}
        title={`Sign out ${pending ? deviceName(pending.userAgent) : "this"} session?`}
        description="That device will need to sign in again."
        confirmLabel="Sign Out Session"
        tone="danger"
        onConfirm={async () => {
          if (!pending) return;
          const r = await revokeSession(pending.id);
          if (!r.ok && r.status !== 404) throw new Error(authMessage(r, "sign out that session"));
          toast.toast({ tone: "success", title: "Session signed out" });
          focusAfter(() => document.getElementById("sessions-title"));
          await sessions.reload({ quiet: true });
        }}
      />
    </Card>
  );
}
