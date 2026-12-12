"use client";
import { deferFocus } from "@tenzen/ui/focus";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { phoneSchema } from "@tenzen/shared";
import {
  Breadcrumbs,
  Button,
  Card,
  Checkbox,
  Combobox,
  FormField,
  InlineAlert,
  Input,
  PasswordStrengthMeter,
  RadioGroup,
  Stepper,
} from "@tenzen/ui";
import type { CountryOption } from "@/lib/countries";
import { describeAuthFailure, issuesToErrors, signUpEmail, type AuthFailure } from "./auth-api";
import { ErrorSummary } from "./error-summary";
import { PasswordInput, validateEmail } from "./fields";
import { savePendingVerification } from "./pending-verification";
import { useForm } from "./use-form";
import { SubmitButton } from "./submit-button";

export type AccountType = "buyer" | "supplier";

export const SIGN_UP_STEPS: Record<AccountType, { id: string; label: string }[]> = {
  buyer: [
    { id: "account", label: "Account Details" },
    { id: "verify", label: "Verify Email" },
    { id: "start", label: "Start Sourcing" },
  ],
  supplier: [
    { id: "account", label: "Account Details" },
    { id: "verify", label: "Verify Email" },
    { id: "register", label: "Register Company" },
  ],
};

const TYPE_OPTIONS = [
  { value: "buyer", label: "Buyer", hint: "Source products from verified Bangladeshi suppliers." },
  {
    value: "supplier",
    label: "Supplier",
    hint: "Manufacturer or exporter selling to buyers worldwide.",
  },
];

/** WF-132 step 1 page body: heading, account form (AUTH-01) and the "why" panel; type switch updates all three. */
export function SignUpView({
  initialType,
  countries,
  passwordMinLength,
  strengthMeter = false,
}: {
  initialType: AccountType;
  countries: CountryOption[];
  passwordMinLength: number;
  /** BR-AUTH-12 (FF_AUTH_POLICY): show the password strength meter. */
  strengthMeter?: boolean;
}) {
  const [type, setType] = useState<AccountType>(initialType);
  return (
    <>
      <Breadcrumbs
        linkComponent={Link}
        items={[
          { label: "Home", href: "/" },
          { label: "Sign In", href: "/auth/sign-in" },
          { label: type === "buyer" ? "Create Buyer Account" : "Create Supplier Account" },
        ]}
      />
      <div>
        <h1 className="t-h1 text-ink">
          {type === "buyer" ? "Create a Buyer Account" : "Create a Supplier Account"}
        </h1>
        <p className="t-body-lg mt-1 text-ink-muted">
          {type === "buyer"
            ? "Source directly from verified manufacturers in Bangladesh."
            : "Reach importers, brands and retailers looking for Bangladeshi manufacturers."}
        </p>
      </div>
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <SignUpForm
          type={type}
          onTypeChange={setType}
          countries={countries}
          passwordMinLength={passwordMinLength}
          strengthMeter={strengthMeter}
        />
        <aside className="flex flex-col gap-4" aria-label="About this account">
          {type === "buyer" ? (
            <Card tone="warm" className="flex flex-col gap-2">
              <h2 className="t-body-strong text-ink">Why create a buyer account?</h2>
              <ul className="t-body flex list-disc flex-col gap-1 pl-5 text-ink-muted">
                <li>Contact verified Bangladeshi manufacturers directly</li>
                <li>Post RFQs and compare quotations side by side</li>
                <li>Request orders from suppliers and track every shipment</li>
                <li>Raise disputes reviewed by Tenzen staff</li>
              </ul>
            </Card>
          ) : (
            <Card tone="warm" className="flex flex-col gap-2">
              <h2 className="t-body-strong text-ink">What happens next?</h2>
              <ul className="t-body flex list-disc flex-col gap-1 pl-5 text-ink-muted">
                <li>Verify your email with a 6-digit code</li>
                <li>Register your company and upload documents for verification</li>
                <li>List products and answer buyer inquiries once verified</li>
              </ul>
            </Card>
          )}
          <Card tone="cool" className="flex flex-col gap-2">
            <h2 className="t-body-strong text-ink">Next: verify your email</h2>
            <p className="t-body text-ink-muted">
              We&apos;ll email you a 6-digit code to confirm the address before you continue.
            </p>
          </Card>
        </aside>
      </div>
    </>
  );
}

function SignUpForm({
  type,
  onTypeChange,
  countries,
  passwordMinLength,
  strengthMeter,
}: {
  type: AccountType;
  onTypeChange: (t: AccountType) => void;
  countries: CountryOption[];
  passwordMinLength: number;
  strengthMeter: boolean;
}) {
  const router = useRouter();
  const [terms, setTerms] = useState(false);
  const [termsTouched, setTermsTouched] = useState(false);
  const termsRef = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<AuthFailure | null>(null);
  const form = useForm(
    { name: "", email: "", phone: "", country: "", password: "" },
    {
      name: (v) =>
        v.trim()
          ? v.trim().length > 120
            ? "Use at most 120 characters."
            : null
          : "Enter your full name.",
      email: validateEmail,
      phone: (v) =>
        !v.trim() || phoneSchema.safeParse(v.replace(/[\s()-]/g, "")).success
          ? null
          : "Use international format with the country code, e.g. +4940300911.",
      password: (v, all) => {
        if (!v) return "Create a password.";
        if (v.length < passwordMinLength) return `Use at least ${passwordMinLength} characters.`;
        if (v.length > 128) return "Use at most 128 characters.";
        if (all.email && v.trim().toLowerCase() === all.email.trim().toLowerCase())
          return "Choose a password that is different from your email.";
        return null;
      },
    },
  );
  const termsError = termsTouched && !terms ? "Accept the terms to create an account." : undefined;

  const changeType = (t: AccountType) => {
    onTypeChange(t);
    const url = new URL(window.location.href);
    url.searchParams.set("type", t);
    window.history.replaceState(null, "", `${url.pathname}${url.search}`);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTermsTouched(true);
    const ok = form.submitAttempt();
    // The text fields come first in the form, so useForm focuses those; the Terms box is next (A11Y-03).
    if (ok && !terms) deferFocus(() => termsRef.current);
    if (!ok || !terms) return;
    setBusy(true);
    setFailure(null);
    const v = form.values;
    const email = v.email.trim();
    const phone = v.phone.replace(/[\s()-]/g, "");
    const r = await signUpEmail({
      email,
      password: v.password,
      name: v.name.trim(),
      accountType: type,
      ...(v.country ? { country: v.country } : {}),
      ...(phone ? { phone } : {}),
      acceptTerms: true,
    });
    if (r.ok) {
      savePendingVerification({ email, sentAt: Date.now() });
      router.push(`/auth/verify-email?type=${type}`);
      return;
    }
    setBusy(false);
    setFailure(r);
    if (r.code === "PASSWORD_EQUALS_EMAIL") {
      form.setServerErrors({ password: r.message ?? "Choose a password that is different from your email." });
    } else if (r.code === "PASSWORD_TOO_SHORT" || r.code === "PASSWORD_TOO_LONG") {
      form.setServerErrors({ password: r.message ?? "Choose a longer password." });
    } else if (
      r.code === "USER_ALREADY_EXISTS" ||
      r.code === "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL"
    ) {
      form.setServerErrors({ email: "An account with this email already exists." });
    } else if (r.issues.length) {
      form.setServerErrors(issuesToErrors(r.issues));
    }
  };

  const exists = failure?.code?.startsWith("USER_ALREADY_EXISTS");

  return (
    <Card tone="raised" className="flex min-w-0 flex-col gap-5 md:p-8" data-testid="sign-up-card">
      <Stepper steps={SIGN_UP_STEPS[type]} current={0} />
      <form {...form.formProps} noValidate onSubmit={submit} className="flex flex-col gap-5">
        <ErrorSummary
          items={[
            ...form.summary({
              name: "Full name",
              email: "Work email",
              phone: "Phone",
              country: "Country",
              password: "Password",
            }),
            ...(termsError
              ? [
                  {
                    key: "terms",
                    label: "Agreement to the Terms and Privacy Policy",
                    focus: () => termsRef.current?.focus(),
                  },
                ]
              : []),
          ]}
        />
        {failure ? (
          <div data-testid="sign-up-error">
            {exists ? (
              <InlineAlert
                tone="warning"
                action={
                  <Button asChild variant="secondary" size="sm">
                    <Link href="/auth/sign-in">Sign In</Link>
                  </Button>
                }
              >
                An account with this email already exists. Sign in instead, or use another email.
              </InlineAlert>
            ) : (
              <InlineAlert tone="error">{describeAuthFailure(failure)}</InlineAlert>
            )}
          </div>
        ) : null}
        <FormField label="Account type" required>
          <RadioGroup
            options={TYPE_OPTIONS}
            value={type}
            onValueChange={(v) => changeType(v === "supplier" ? "supplier" : "buyer")}
            orientation="horizontal"
            name="accountType"
          />
        </FormField>
        <h2 className="t-h3 text-ink">Your details</h2>
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
          <FormField label="Full name" error={form.error("name")} required>
            <Input autoComplete="name" {...form.input("name")} data-testid="sign-up-name" />
          </FormField>
          <FormField label="Work email" error={form.error("email")} required>
            <Input
              type="email"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="name@company.com"
              {...form.input("email")}
              data-testid="sign-up-email"
            />
          </FormField>
          <FormField
            label="Phone"
            optional
            hint="With country code, e.g. +880 1712 345678"
            error={form.error("phone")}
          >
            <Input
              type="tel"
              autoComplete="tel"
              {...form.input("phone")}
              data-testid="sign-up-phone"
            />
          </FormField>
          <FormField label="Country" optional error={form.error("country")}>
            <Combobox
              options={countries}
              value={form.values.country || null}
              onValueChange={(v) => form.set("country", v ?? "")}
              placeholder="Search countries"
              name="country"
            />
          </FormField>
        </div>
        <FormField
          label="Password"
          hint={`At least ${passwordMinLength} characters. Don't reuse your email.`}
          error={form.error("password")}
          required
        >
          <PasswordInput
            autoComplete="new-password"
            {...form.input("password")}
            data-testid="sign-up-password"
          />
          {strengthMeter ? (
            <PasswordStrengthMeter
              password={form.values.password}
              minLength={passwordMinLength}
              email={form.values.email}
            />
          ) : null}
        </FormField>
        <div className="flex flex-col gap-1">
          <Checkbox
            ref={termsRef}
            error={termsError ? <span data-testid="terms-error">{termsError}</span> : undefined}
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
        </div>
        <SubmitButton
          variant="primary"
          size="lg"
          fullWidth
          loading={busy}
          data-testid="sign-up-submit"
        >
          {type === "buyer" ? "Create Buyer Account" : "Create Supplier Account"}
        </SubmitButton>
        <div className="flex flex-wrap items-center gap-1.5">
          <p className="t-body text-ink-muted">Already have an account?</p>
          <Button asChild variant="link" size="sm">
            <Link href="/auth/sign-in">Sign In</Link>
          </Button>
        </div>
      </form>
    </Card>
  );
}
