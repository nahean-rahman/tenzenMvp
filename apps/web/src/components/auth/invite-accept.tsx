"use client";
import { deferFocus } from "@tenzen/ui/focus";
import { CircleAlert, CircleCheck, MailOpen, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { roleLabel } from "@tenzen/shared";
import {
  Button,
  Card,
  Checkbox,
  DateText,
  FormField,
  InlineAlert,
  Input,
  LoadingRegion,
  Skeleton,
} from "@tenzen/ui";
import {
  acceptInvitation,
  describeFailure,
  lookupInvitation,
  registerFromInvitation,
  type ApiFailure,
  type InvitationPreview,
} from "@/components/supplier/api";
import { withNextParam } from "@/lib/safe-next";
import { signInEmail, signOut } from "./auth-api";
import { ErrorSummary } from "./error-summary";
import { PasswordInput } from "./fields";
import { SubmitButton } from "./submit-button";
import { useForm } from "./use-form";

type Console = "admin" | "support";
/** Staff who hold only the Support role work in the Support console; every other staff role signs in to Admin. */
const consoleFor = (roles: readonly string[]): Console =>
  roles.length > 0 && roles.every((r) => r === "support") ? "support" : "admin";

type Load =
  | { state: "loading" }
  | { state: "ready"; invite: InvitationPreview }
  | { state: "invalid" }
  | { state: "error"; failure: ApiFailure };

/**
 * `/auth/invite/[token]` (CTO decision 4; WF-131/132 auth layout; WF-037 team invitations and WF-059 staff
 * invitations). TEAM-08 previews the invitation; a new invitee creates the account with TEAM-09, an existing account
 * signs in and accepts with TEAM-06. Staff then go to their console sign-in and enrol TOTP (WF-057, BR-ADM-03).
 */
export function InviteAccept({
  token,
  signedInEmail,
  passwordMinLength,
}: {
  token: string;
  /** The signed-in account's email, or null when signed out. */
  signedInEmail: string | null;
  passwordMinLength: number;
}) {
  const [load, setLoad] = useState<Load>(token ? { state: "loading" } : { state: "invalid" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!token) return;
    let live = true;
    void lookupInvitation(token).then((r) => {
      if (!live) return;
      if (r.ok) setLoad({ state: "ready", invite: r.data });
      else if (r.status === 404 || r.status === 422) setLoad({ state: "invalid" });
      else setLoad({ state: "error", failure: r });
    });
    return () => {
      live = false;
    };
  }, [token, attempt]);

  if (load.state === "loading") {
    return (
      <Shell testId="invite-loading">
        <LoadingRegion label="Checking your invitation" className="flex flex-col gap-3">
          <Skeleton className="h-8 w-3/4" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-11 w-full" />
        </LoadingRegion>
      </Shell>
    );
  }
  if (load.state === "invalid") return <InvalidInvite />;
  if (load.state === "error") {
    return (
      <Shell testId="invite-error" icon={<CircleAlert size={24} />} tone="error">
        <h1 className="t-h2 text-ink">We couldn&apos;t check this invitation</h1>
        <InlineAlert tone="error">{describeFailure(load.failure, "load")}</InlineAlert>
        <Button
          variant="primary"
          size="lg"
          fullWidth
          onClick={() => {
            setLoad({ state: "loading" });
            setAttempt((a) => a + 1);
          }}
        >
          Try Again
        </Button>
      </Shell>
    );
  }
  return <ReadyInvite token={token} invite={load.invite} signedInEmail={signedInEmail} passwordMinLength={passwordMinLength} />;
}

function Shell({
  children,
  testId,
  icon,
  tone = "default",
}: {
  children: ReactNode;
  testId: string;
  icon?: ReactNode;
  tone?: "default" | "success" | "error";
}) {
  return (
    <div className="mx-auto flex w-full max-w-[520px] flex-col gap-6">
      <Card tone="raised" className="flex flex-col gap-4 md:p-8" data-testid={testId}>
        {icon ? (
          <span
            aria-hidden="true"
            className={
              tone === "success"
                ? "flex size-12 items-center justify-center rounded-lg bg-success-strong-tint text-success-strong"
                : tone === "error"
                  ? "flex size-12 items-center justify-center rounded-lg bg-error-tint text-error-strong"
                  : "flex size-12 items-center justify-center rounded-lg bg-slate-teal-100 text-ink"
            }
          >
            {icon}
          </span>
        ) : null}
        {children}
      </Card>
    </div>
  );
}

function InvalidInvite() {
  return (
    <Shell testId="invite-invalid" icon={<CircleAlert size={24} />} tone="error">
      <h1 className="t-h2 text-ink">This invitation link isn&apos;t valid</h1>
      <p className="t-body text-ink-muted">
        The link may be incomplete, or it was replaced by a newer invitation. Open the latest
        invitation email, or ask the person who invited you to send a new one.
      </p>
      <Button asChild variant="primary" size="lg" fullWidth>
        <Link href="/auth/sign-in">Go to Sign In</Link>
      </Button>
    </Shell>
  );
}

/** "join Meghna Knit as Sales" / "join the Tenzen staff team as Verification Officer". */
function what(invite: InvitationPreview): { where: string; role: string } {
  if (invite.kind === "staff") {
    return {
      where: "the Tenzen staff team",
      role: invite.staffRoles.map(roleLabel).join(", ") || "Staff",
    };
  }
  return { where: invite.company?.name ?? "a company on Tenzen", role: roleLabel(invite.role ?? "viewer") };
}

function ReadyInvite({
  token,
  invite,
  signedInEmail,
  passwordMinLength,
}: {
  token: string;
  invite: InvitationPreview;
  signedInEmail: string | null;
  passwordMinLength: number;
}) {
  const { where, role } = what(invite);
  const consoleKind = consoleFor(invite.staffRoles);
  const here = `/auth/invite/${token}`;

  if (invite.status === "expired") {
    return (
      <Shell testId="invite-expired" icon={<CircleAlert size={24} />} tone="error">
        <h1 className="t-h2 text-ink">This invitation has expired</h1>
        <p className="t-body text-ink-muted">
          Invitation links work for 7 days. Ask {invite.invitedBy.name} to resend the invitation
          to join {where}; the new email has a fresh link.
        </p>
        <p className="t-small text-ink-muted">
          Expired on <DateText value={invite.expiresAt} />.
        </p>
        <Button asChild variant="secondary" size="lg" fullWidth>
          <Link href="/help#contact">Contact Support</Link>
        </Button>
      </Shell>
    );
  }
  if (invite.status === "revoked") {
    return (
      <Shell testId="invite-revoked" icon={<CircleAlert size={24} />} tone="error">
        <h1 className="t-h2 text-ink">This invitation was withdrawn</h1>
        <p className="t-body text-ink-muted">
          {invite.invitedBy.name} cancelled the invitation to join {where}. If you still need
          access, ask them to invite you again.
        </p>
        <Button asChild variant="secondary" size="lg" fullWidth>
          <Link href="/">Go to Tenzen.shop</Link>
        </Button>
      </Shell>
    );
  }
  if (invite.status === "accepted") {
    const signIn = invite.kind === "staff" ? `/${consoleKind}/sign-in` : "/auth/sign-in";
    return (
      <Shell testId="invite-used" icon={<CircleCheck size={24} />}>
        <h1 className="t-h2 text-ink">This invitation has already been used</h1>
        <p className="t-body text-ink-muted">
          Invitation links work once. If you accepted it, sign in with {invite.email} to continue.
        </p>
        <Button asChild variant="primary" size="lg" fullWidth>
          <Link href={signIn}>Sign In</Link>
        </Button>
      </Shell>
    );
  }

  const intro = (
    <>
      <h1 className="t-h2 text-ink">Join {where}</h1>
      <p className="t-body text-ink-muted" data-testid="invite-summary">
        {invite.invitedBy.name} invited <span className="t-body-strong text-ink">{invite.email}</span>{" "}
        to join {where} as <span className="t-body-strong text-ink">{role}</span>.
      </p>
      <p className="t-small text-ink-muted">
        The invitation expires on <DateText value={invite.expiresAt} />.
      </p>
      {invite.requiresTwoFactorEnrolment ? (
        <InlineAlert tone="info" title="Two-factor authentication is required">
          After you join, you&apos;ll sign in to the {consoleKind === "admin" ? "Admin" : "Support"}{" "}
          Console and set up an authenticator app before you can use it.
        </InlineAlert>
      ) : null}
    </>
  );

  if (signedInEmail) {
    if (signedInEmail.toLowerCase() !== invite.email.toLowerCase()) {
      return (
        <Shell testId="invite-mismatch" icon={<MailOpen size={24} />}>
          {intro}
          <InlineAlert tone="warning" title="You're signed in with a different email">
            You&apos;re signed in as {signedInEmail}. This invitation is for {invite.email}. Sign out,
            then sign in or create the account for {invite.email}.
          </InlineAlert>
          <SignOutButton next={here} />
        </Shell>
      );
    }
    return <AcceptExisting token={token} invite={invite} intro={intro} consoleKind={consoleKind} />;
  }

  if (invite.accountExists) {
    return (
      <Shell testId="invite-sign-in" icon={<MailOpen size={24} />}>
        {intro}
        <p className="t-body text-ink">
          You already have a Tenzen account for {invite.email}. Sign in to accept the invitation.
        </p>
        <Button asChild variant="primary" size="lg" fullWidth>
          <Link href={withNextParam("/auth/sign-in", here)} data-testid="invite-sign-in-link">
            Sign In to Accept
          </Link>
        </Button>
      </Shell>
    );
  }

  return (
    <RegisterForm
      token={token}
      invite={invite}
      intro={intro}
      consoleKind={consoleKind}
      passwordMinLength={passwordMinLength}
    />
  );
}

function SignOutButton({ next }: { next: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="primary"
      size="lg"
      fullWidth
      loading={busy}
      onClick={async () => {
        setBusy(true);
        await signOut();
        window.location.assign(next);
      }}
    >
      Sign Out and Continue
    </Button>
  );
}

function Joined({
  heading,
  body,
  href,
  label,
}: {
  heading: string;
  body: string;
  href: string;
  label: string;
}) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <Shell testId="invite-joined" icon={<CircleCheck size={24} />} tone="success">
      <h1 ref={ref} tabIndex={-1} className="t-h2 text-ink outline-none">
        {heading}
      </h1>
      <p className="t-body text-ink-muted">{body}</p>
      <Button asChild variant="primary" size="lg" fullWidth>
        <a href={href} data-testid="invite-continue">
          {label}
        </a>
      </Button>
    </Shell>
  );
}

/** TEAM-06 failure → plain language (spec 10; never blames the user). */
function acceptFailure(r: ApiFailure, invite: InvitationPreview): string {
  if (r.reason === "invitation_email_mismatch")
    return `This invitation is for ${invite.email}. Sign in with that account to accept it.`;
  if (r.reason === "email_not_verified")
    return "Verify your email address first, then open this link again.";
  if (r.reason === "already_exists")
    return `You already belong to a ${invite.company?.kind ?? "supplier"} company on Tenzen, and an account can join only one. Ask ${invite.invitedBy.name} to invite a different email address.`;
  if (r.reason === "staff_account") return "Staff accounts can't join a company.";
  if (r.reason === "invitation_expired") return "This invitation has expired. Ask for a new one.";
  if (r.reason === "invitation_revoked") return "This invitation was withdrawn.";
  if (r.reason === "invitation_accepted") return "This invitation has already been used.";
  return describeFailure(r, "accept the invitation");
}

function AcceptExisting({
  token,
  invite,
  intro,
  consoleKind,
}: {
  token: string;
  invite: InvitationPreview;
  intro: ReactNode;
  consoleKind: Console;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [joined, setJoined] = useState<{ href: string; staff: boolean } | null>(null);

  if (joined) {
    return joined.staff ? (
      <Joined
        heading="You've joined the Tenzen staff team"
        body="Next, sign in to the console and set up two-factor authentication. You can't use the console until it's on."
        href={joined.href}
        label="Set Up Two-Factor Authentication"
      />
    ) : (
      <Joined
        heading={`Welcome to ${invite.company?.name ?? "your team"}`}
        body={`You're now a ${roleLabel(invite.role ?? "viewer")} in this workspace.`}
        href={joined.href}
        label="Open Workspace"
      />
    );
  }

  const accept = async () => {
    setBusy(true);
    setError(null);
    const r = await acceptInvitation(token);
    setBusy(false);
    if (!r.ok) {
      if (r.status === 401) {
        window.location.assign(withNextParam("/auth/sign-in", `/auth/invite/${token}`));
        return;
      }
      return setError(acceptFailure(r, invite));
    }
    const staff = r.data.membership === null;
    const kind = r.data.workspace.kind === "support" ? "support" : consoleKind;
    setJoined({
      staff,
      href: staff ? `/${kind}/sign-in?step=two-factor` : r.data.workspace.homePath,
    });
  };

  return (
    <Shell testId="invite-accept" icon={invite.kind === "staff" ? <ShieldCheck size={24} /> : <MailOpen size={24} />}>
      {intro}
      {error ? (
        <div data-testid="invite-accept-error">
          <InlineAlert tone="error">{error}</InlineAlert>
        </div>
      ) : null}
      <Button
        variant="primary"
        size="lg"
        fullWidth
        loading={busy}
        onClick={() => void accept()}
        data-testid="invite-accept-button"
      >
        Accept Invitation
      </Button>
    </Shell>
  );
}

function RegisterForm({
  token,
  invite,
  intro,
  consoleKind,
  passwordMinLength,
}: {
  token: string;
  invite: InvitationPreview;
  intro: ReactNode;
  consoleKind: Console;
  passwordMinLength: number;
}) {
  const form = useForm(
    { name: "", password: "" },
    {
      name: (v) =>
        !v.trim() ? "Enter your full name." : v.trim().length > 120 ? "Use at most 120 characters." : null,
      password: (v) =>
        !v
          ? "Create a password."
          : v.length < passwordMinLength
            ? `Use at least ${passwordMinLength} characters.`
            : v.length > 128
              ? "Use at most 128 characters."
              : null,
    },
  );
  const [terms, setTerms] = useState(false);
  const [termsTouched, setTermsTouched] = useState(false);
  const termsRef = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [joined, setJoined] = useState<{ href: string; staff: boolean } | null>(null);
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const termsError = termsTouched && !terms ? "Accept the terms to create your account." : undefined;

  if (joined) {
    return joined.staff ? (
      <Joined
        heading="Your staff account is ready"
        body="Next, set up two-factor authentication with an authenticator app. You can't use the console until it's on."
        href={joined.href}
        label="Set Up Two-Factor Authentication"
      />
    ) : (
      <Joined
        heading={`Welcome to ${invite.company?.name ?? "your team"}`}
        body={
          needsSignIn
            ? "Your account is ready. Sign in with your new password to open the workspace."
            : `Your account is ready and you're now a ${roleLabel(invite.role ?? "viewer")} in this workspace.`
        }
        href={joined.href}
        label={needsSignIn ? "Sign In" : "Open Workspace"}
      />
    );
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTermsTouched(true);
    const ok = form.submitAttempt();
    if (ok && !terms) deferFocus(() => termsRef.current);
    if (!ok || !terms) return;
    setBusy(true);
    setFailure(null);
    const r = await registerFromInvitation({
      token,
      name: form.values.name.trim(),
      password: form.values.password,
      acceptTerms: true,
    });
    if (!r.ok) {
      setBusy(false);
      if (r.status === 422 && r.issues.length) {
        const errs: Record<string, string> = {};
        for (const i of r.issues) if (!errs[i.path]) errs[i.path] = i.message;
        if (form.setServerErrors(errs) > 0) return;
      }
      if (r.reason === "account_exists") {
        setFailure(`An account already exists for ${invite.email}. Sign in to accept the invitation.`);
        return;
      }
      setFailure(acceptFailure(r, invite));
      return;
    }
    // TEAM-09 creates no session: sign in now (staff with portal "staff", which opens the 2FA enrolment step).
    const staff = r.data.kind === "staff";
    const s = await signInEmail({
      email: invite.email,
      password: form.values.password,
      ...(staff ? { portal: "staff" as const } : {}),
    });
    setBusy(false);
    if (staff) {
      setJoined({ staff: true, href: `/${consoleKind}/sign-in${s.ok ? "?step=two-factor" : ""}` });
      return;
    }
    if (!s.ok) {
      setNeedsSignIn(true);
      setJoined({ staff: false, href: withNextParam("/auth/sign-in", "/supplier") });
      return;
    }
    setJoined({
      staff: false,
      href: invite.company?.kind === "buyer" ? "/buyer" : "/supplier",
    });
  };

  const summary = [
    ...form.summary({ name: "Full name", password: "Password" }),
    ...(termsError
      ? [{ key: "terms", label: "Terms and Privacy Policy", focus: () => termsRef.current?.focus() }]
      : []),
  ];

  return (
    <Shell testId="invite-register" icon={invite.kind === "staff" ? <ShieldCheck size={24} /> : <MailOpen size={24} />}>
      {intro}
      <form {...form.formProps} noValidate onSubmit={submit} className="flex flex-col gap-4">
        <ErrorSummary items={summary} />
        {failure ? (
          <div data-testid="invite-register-error">
            <InlineAlert tone="error">{failure}</InlineAlert>
          </div>
        ) : null}
        <FormField label="Work email" hint="The invitation is for this address.">
          <Input type="email" value={invite.email} readOnly aria-readonly="true" />
        </FormField>
        <FormField label="Full name" error={form.error("name")} required>
          <Input autoComplete="name" {...form.input("name")} data-testid="invite-name" />
        </FormField>
        <FormField
          label="Password"
          hint={`At least ${passwordMinLength} characters. Don't reuse your email.`}
          error={form.error("password")}
          required
        >
          <PasswordInput
            autoComplete="new-password"
            {...form.input("password")}
            data-testid="invite-password"
          />
        </FormField>
        <Checkbox
          ref={termsRef}
          error={termsError}
          label={
            <>
              I agree to the Tenzen{" "}
              <Link href="/legal/terms" className="text-brand-orange-ink underline">
                Terms
              </Link>{" "}
              and{" "}
              <Link href="/legal/privacy" className="text-brand-orange-ink underline">
                Privacy Policy
              </Link>
              .
            </>
          }
          checked={terms}
          onCheckedChange={(v) => {
            setTerms(v === true);
            setTermsTouched(true);
          }}
          required
        />
        <SubmitButton
          variant="primary"
          size="lg"
          fullWidth
          loading={busy}
          data-testid="invite-register-submit"
        >
          Create Account and Join
        </SubmitButton>
      </form>
      <p className="t-small text-ink-muted">
        Already have an account for {invite.email}?{" "}
        <Link
          href={withNextParam("/auth/sign-in", `/auth/invite/${token}`)}
          className="text-brand-orange-ink underline"
        >
          Sign in instead
        </Link>
        .
      </p>
    </Shell>
  );
}

