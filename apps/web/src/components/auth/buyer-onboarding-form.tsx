"use client";
import { CircleCheck } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  ANNUAL_VOLUME_RANGES,
  BUYER_BUSINESS_TYPES,
  BUYER_COMPANY_SIZES,
  buyerOnboardingSchema,
  emailSchema,
  phoneSchema,
  urlSchema,
  type BuyerOnboardingInput,
} from "@tenzen/shared";
import {
  Badge,
  Button,
  Card,
  Checkbox,
  Chip,
  Combobox,
  FormField,
  InlineAlert,
  Input,
  Select,
  Stepper,
  UnsavedChangesDialog,
  useUnsavedChangesGuard,
} from "@tenzen/ui";
import type { CountryOption } from "@/lib/countries";
import { withNextParam } from "@/lib/safe-next";
import {
  createBuyerOnboarding,
  describeAuthFailure,
  issuesToErrors,
  type AuthFailure,
} from "./auth-api";
import { ErrorSummary } from "./error-summary";
import { useForm } from "./use-form";
import { SubmitButton } from "./submit-button";

const BUSINESS_TYPE_LABELS: Record<(typeof BUYER_BUSINESS_TYPES)[number], string> = {
  importer: "Importer",
  brand: "Brand",
  retailer: "Retailer",
  wholesaler: "Wholesaler",
  sourcing_agent: "Sourcing agent",
  distributor: "Distributor",
};
const VOLUME_LABELS: Record<(typeof ANNUAL_VOLUME_RANGES)[number], string> = {
  "<50k": "Under $50,000",
  "50k-250k": "$50,000 to $250,000",
  "250k-1m": "$250,000 to $1 million",
  "1m-5m": "$1 million to $5 million",
  ">5m": "Over $5 million",
};

const STEPS = [
  { id: "company", label: "Company" },
  { id: "location", label: "Location" },
  { id: "contact", label: "Contact" },
  { id: "sourcing", label: "Sourcing Interests" },
] as const;

type Key =
  | "company.name"
  | "company.businessType"
  | "company.industry"
  | "company.website"
  | "company.size"
  | "location.country"
  | "location.region"
  | "location.city"
  | "location.address"
  | "contact.contactName"
  | "contact.jobTitle"
  | "contact.phone"
  | "contact.email"
  | "sourcing.annualVolumeRange";

/** Visible labels, for the error summary (spec 10 §1). */
const LABELS: Record<Key, string> = {
  "company.name": "Company name",
  "company.businessType": "Business type",
  "company.industry": "Industry",
  "company.website": "Website",
  "company.size": "Company size",
  "location.country": "Country",
  "location.region": "Region or state",
  "location.city": "City",
  "location.address": "Address",
  "contact.contactName": "Contact person",
  "contact.jobTitle": "Job title",
  "contact.phone": "Phone",
  "contact.email": "Contact email",
  "sourcing.annualVolumeRange": "Annual sourcing volume",
};

const STEP_FIELDS: readonly (readonly Key[])[] = [
  ["company.name", "company.businessType", "company.industry", "company.website", "company.size"],
  ["location.country", "location.region", "location.city", "location.address"],
  ["contact.contactName", "contact.jobTitle", "contact.phone", "contact.email"],
  ["sourcing.annualVolumeRange"],
];

const S = buyerOnboardingSchema.shape;
const max = (n: number) => (v: string) =>
  v.trim().length > n ? `Use at most ${n} characters.` : null;
const normalizePhone = (v: string) => v.replace(/[\s()-]/g, "");
const normalizeWebsite = (v: string) => {
  const t = v.trim();
  if (!t) return "";
  return /^https?:\/\//i.test(t) ? t : `https://${t}`;
};

export interface OnboardingDefaults {
  contactName: string;
  email: string;
  phone: string;
}

/** ONB-01 buyer company setup (WF-132 step 3; spec 04 §6 stepper: Company, Location, Contact, Sourcing). */
export function BuyerOnboardingForm({
  defaults,
  countries,
  categories,
}: {
  defaults: OnboardingDefaults;
  countries: CountryOption[];
  /** Top-level categories from CAT-01 (null when the category service failed). */
  categories: { id: string; name: string }[] | null;
}) {
  const [step, setStep] = useState(0);
  const [categoryIds, setCategoryIds] = useState<string[]>([]);
  const [markets, setMarkets] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<AuthFailure | null>(null);
  const [done, setDone] = useState<{ companyName: string; companyId: string } | null>(null);
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const doneHeading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);

  const form = useForm<Key>(
    {
      "company.name": "",
      "company.businessType": "",
      "company.industry": "",
      "company.website": "",
      "company.size": "",
      "location.country": "",
      "location.region": "",
      "location.city": "",
      "location.address": "",
      "contact.contactName": defaults.contactName,
      "contact.jobTitle": "",
      "contact.phone": defaults.phone,
      "contact.email": defaults.email,
      "sourcing.annualVolumeRange": "",
    },
    {
      "company.name": (v) =>
        S.company.shape.name.safeParse(v).success
          ? null
          : v.trim().length < 2
            ? "Enter your company name (at least 2 characters)."
            : "Use at most 160 characters.",
      "company.businessType": (v) => (v ? null : "Choose your business type."),
      "company.industry": max(120),
      "company.website": (v) =>
        !v.trim() || urlSchema.safeParse(normalizeWebsite(v)).success
          ? null
          : "Enter a website like www.example.com.",
      "location.country": (v) => (v ? null : "Choose your country."),
      "location.region": max(120),
      "location.city": (v) => (v.trim() ? max(120)(v) : "Enter your city."),
      "location.address": max(300),
      "contact.contactName": (v) => (v.trim() ? max(120)(v) : "Enter the contact person's name."),
      "contact.jobTitle": max(120),
      "contact.phone": (v) =>
        !v.trim()
          ? "Enter a phone number with the country code."
          : phoneSchema.safeParse(normalizePhone(v)).success
            ? null
            : "Use international format with the country code, e.g. +4940300911.",
      "contact.email": (v) =>
        !v.trim()
          ? "Enter a contact email."
          : emailSchema.safeParse(v.trim()).success
            ? null
            : "Enter an email address like name@company.com.",
    },
  );

  const { dialogProps } = useUnsavedChangesGuard(form.dirty && !done);

  useEffect(() => {
    if (moved.current) stepHeading.current?.focus();
  }, [step]);
  useEffect(() => {
    if (done) doneHeading.current?.focus();
  }, [done]);

  const goTo = (i: number) => {
    moved.current = true;
    setFailure(null);
    setStep(i);
  };

  const buildPayload = (): BuyerOnboardingInput => {
    const v = form.values;
    const opt = (s: string) => (s.trim() ? s.trim() : undefined);
    const website = normalizeWebsite(v["company.website"]);
    const sourcing = {
      ...(categoryIds.length ? { categoryIds } : {}),
      ...(v["sourcing.annualVolumeRange"]
        ? {
            annualVolumeRange: v[
              "sourcing.annualVolumeRange"
            ] as (typeof ANNUAL_VOLUME_RANGES)[number],
          }
        : {}),
      ...(markets.length ? { targetMarkets: markets } : {}),
    };
    const payload = {
      company: {
        name: v["company.name"].trim(),
        businessType: v["company.businessType"] as BuyerOnboardingInput["company"]["businessType"],
        ...(opt(v["company.industry"]) ? { industry: opt(v["company.industry"]) } : {}),
        ...(website ? { website } : {}),
        ...(v["company.size"]
          ? { size: v["company.size"] as BuyerOnboardingInput["company"]["size"] }
          : {}),
      },
      location: {
        country: v["location.country"],
        ...(opt(v["location.region"]) ? { region: opt(v["location.region"]) } : {}),
        city: v["location.city"].trim(),
        ...(opt(v["location.address"]) ? { address: opt(v["location.address"]) } : {}),
      },
      contact: {
        contactName: v["contact.contactName"].trim(),
        ...(opt(v["contact.jobTitle"]) ? { jobTitle: opt(v["contact.jobTitle"]) } : {}),
        phone: normalizePhone(v["contact.phone"]),
        email: v["contact.email"].trim(),
      },
      ...(Object.keys(sourcing).length ? { sourcing } : {}),
    };
    return payload as BuyerOnboardingInput;
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (step < STEPS.length - 1) {
      if (form.validate(STEP_FIELDS[step])) goTo(step + 1);
      return;
    }
    // Final step: everything must be valid (earlier steps could have been skipped back to).
    for (let i = 0; i < STEP_FIELDS.length; i++) {
      if (!form.validate(STEP_FIELDS[i])) {
        if (i !== step) goTo(i);
        return;
      }
    }
    setBusy(true);
    setFailure(null);
    const r = await createBuyerOnboarding(buildPayload());
    setBusy(false);
    if (r.ok) {
      setDone({ companyName: r.data.company.name, companyId: r.data.company.id });
      return;
    }
    setFailure(r);
    if (r.status === 422 && r.issues.length) {
      const errs = issuesToErrors(r.issues);
      const firstStep = STEP_FIELDS.findIndex((keys) => keys.some((k) => errs[k]));
      if (firstStep >= 0 && firstStep !== step) goTo(firstStep);
      form.setServerErrors(errs);
    }
  };

  if (done) {
    return (
      <Card tone="cool" className="flex flex-col gap-4 md:p-8" data-testid="onboarding-done">
        <Stepper steps={STEPS} current={STEPS.length} />
        <span
          aria-hidden="true"
          className="flex size-12 items-center justify-center rounded-lg bg-success-strong-tint text-success-strong"
        >
          <CircleCheck size={24} />
        </span>
        <h2 ref={doneHeading} tabIndex={-1} className="t-h2 text-ink outline-none">
          Your buyer account is active
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="success">Active</Badge>
          <span className="t-body text-ink">{done.companyName}</span>
          <span className="t-mono-id text-ink-muted">{done.companyId}</span>
        </div>
        <p className="t-body text-ink-muted">
          You can now contact suppliers, post RFQs and place orders from your Buyer Dashboard.
        </p>
        <Button asChild variant="primary" size="lg">
          <Link href="/buyer" data-testid="onboarding-go-dashboard">
            Go to Buyer Dashboard
          </Link>
        </Button>
      </Card>
    );
  }

  const sessionLost =
    failure && (failure.status === 401 || failure.reason === "session_idle_timeout");
  const field = (k: Key) => form.input(k);
  const toggleCategory = (id: string, on: boolean) =>
    setCategoryIds((prev) =>
      on ? (prev.length >= 20 ? prev : [...prev, id]) : prev.filter((x) => x !== id),
    );

  return (
    <Card
      tone="raised"
      className="flex min-w-0 flex-col gap-5 md:p-8"
      data-testid="onboarding-card"
    >
      <Stepper steps={STEPS} current={step} />
      <form {...form.formProps} noValidate onSubmit={submit} className="flex flex-col gap-5">
        <h2
          ref={stepHeading}
          tabIndex={-1}
          className="t-h3 text-ink outline-none"
          data-testid="onboarding-step"
        >
          Step {step + 1} of {STEPS.length}: {STEPS[step]!.label}
        </h2>
        {/* Only this step's fields are on screen, so only they are listed. */}
        <ErrorSummary
          items={form.summary(LABELS).filter((it) => STEP_FIELDS[step]!.includes(it.key))}
        />
        {failure ? (
          <div data-testid="onboarding-error">
            {sessionLost ? (
              <InlineAlert
                tone="warning"
                title="Your session ended"
                action={
                  <Button asChild variant="secondary" size="sm">
                    <Link href={withNextParam("/auth/sign-in", "/onboarding/buyer")}>
                      Sign In Again
                    </Link>
                  </Button>
                }
              >
                Sign in again to finish setting up your company. Your answers on this page will be
                lost.
              </InlineAlert>
            ) : failure.status === 409 ? (
              <InlineAlert
                tone="info"
                action={
                  <Button asChild variant="secondary" size="sm">
                    <Link href="/buyer">Go to Buyer Dashboard</Link>
                  </Button>
                }
              >
                You already belong to a buyer company.
              </InlineAlert>
            ) : failure.status === 403 ? (
              <InlineAlert tone="error">
                {failure.reason === "staff_account"
                  ? "Staff accounts can't create a buyer company."
                  : "You don't have permission to create a buyer company with this account."}
              </InlineAlert>
            ) : (
              <InlineAlert tone="error">{describeAuthFailure(failure)}</InlineAlert>
            )}
          </div>
        ) : null}

        {step === 0 ? (
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            <FormField label="Company name" error={form.error("company.name")} required>
              <Input
                autoComplete="organization"
                placeholder="e.g. Hamburg Home GmbH"
                {...field("company.name")}
              />
            </FormField>
            <FormField label="Business type" error={form.error("company.businessType")} required>
              <Select
                name="company.businessType"
                placeholder="Choose a type"
                options={BUYER_BUSINESS_TYPES.map((t) => ({
                  value: t,
                  label: BUSINESS_TYPE_LABELS[t],
                }))}
                value={form.values["company.businessType"] || undefined}
                onValueChange={(v) => {
                  form.set("company.businessType", v);
                  form.blur("company.businessType");
                }}
              />
            </FormField>
            <FormField label="Industry" optional error={form.error("company.industry")}>
              <Input placeholder="e.g. Home textiles" {...field("company.industry")} />
            </FormField>
            <FormField label="Website" optional error={form.error("company.website")}>
              <Input
                type="url"
                autoComplete="url"
                placeholder="www.example.com"
                {...field("company.website")}
              />
            </FormField>
            <FormField label="Company size" optional>
              <Select
                name="company.size"
                placeholder="Choose a size"
                options={BUYER_COMPANY_SIZES.map((s) => ({ value: s, label: `${s} employees` }))}
                value={form.values["company.size"] || undefined}
                onValueChange={(v) => form.set("company.size", v)}
              />
            </FormField>
          </div>
        ) : step === 1 ? (
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            <FormField label="Country" error={form.error("location.country")} required>
              <Combobox
                name="location.country"
                options={countries}
                value={form.values["location.country"] || null}
                onValueChange={(v) => {
                  form.set("location.country", v ?? "");
                  form.blur("location.country");
                }}
                placeholder="Search countries"
              />
            </FormField>
            <FormField label="Region or state" optional error={form.error("location.region")}>
              <Input autoComplete="address-level1" {...field("location.region")} />
            </FormField>
            <FormField label="City" error={form.error("location.city")} required>
              <Input autoComplete="address-level2" {...field("location.city")} />
            </FormField>
            <FormField label="Address" optional error={form.error("location.address")}>
              <Input autoComplete="street-address" {...field("location.address")} />
            </FormField>
          </div>
        ) : step === 2 ? (
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            <FormField label="Contact person" error={form.error("contact.contactName")} required>
              <Input autoComplete="name" {...field("contact.contactName")} />
            </FormField>
            <FormField label="Job title" optional error={form.error("contact.jobTitle")}>
              <Input autoComplete="organization-title" {...field("contact.jobTitle")} />
            </FormField>
            <FormField
              label="Phone"
              hint="With country code, e.g. +49 40 3009 1122"
              error={form.error("contact.phone")}
              required
            >
              <Input type="tel" autoComplete="tel" {...field("contact.phone")} />
            </FormField>
            <FormField label="Contact email" error={form.error("contact.email")} required>
              <Input
                type="email"
                autoComplete="email"
                autoCapitalize="none"
                {...field("contact.email")}
              />
            </FormField>
          </div>
        ) : (
          <div className="flex flex-col gap-5">
            <fieldset className="flex flex-col gap-3">
              <legend className="t-body-strong mb-2 text-ink">
                Categories you source <span className="font-normal text-ink-muted">(optional)</span>
              </legend>
              {categories === null ? (
                <InlineAlert tone="warning">
                  We couldn&apos;t load categories right now. You can add them later from your
                  profile.
                </InlineAlert>
              ) : categories.length === 0 ? (
                <p className="t-body text-ink-muted">
                  No categories are available yet. You can add them later.
                </p>
              ) : (
                <div
                  className="grid grid-cols-1 gap-2 md:grid-cols-2 lg:grid-cols-3"
                  data-testid="onboarding-categories"
                >
                  {categories.map((c) => (
                    <Checkbox
                      key={c.id}
                      label={c.name}
                      checked={categoryIds.includes(c.id)}
                      onCheckedChange={(v) => toggleCategory(c.id, v === true)}
                    />
                  ))}
                </div>
              )}
            </fieldset>
            <FormField label="Annual sourcing volume" optional>
              <Select
                name="sourcing.annualVolumeRange"
                placeholder="Choose a range"
                options={ANNUAL_VOLUME_RANGES.map((r) => ({ value: r, label: VOLUME_LABELS[r] }))}
                value={form.values["sourcing.annualVolumeRange"] || undefined}
                onValueChange={(v) => form.set("sourcing.annualVolumeRange", v)}
              />
            </FormField>
            <FormField label="Target markets" optional hint="Countries you sell into. Up to 30.">
              <Combobox
                name="sourcing.targetMarkets"
                options={countries.filter((c) => !markets.includes(c.value))}
                value={null}
                onValueChange={(v) => {
                  if (v && markets.length < 30) setMarkets((prev) => [...prev, v]);
                }}
                placeholder="Add a country"
              />
            </FormField>
            {markets.length ? (
              <ul className="flex flex-wrap gap-2" aria-label="Selected target markets">
                {markets.map((m) => {
                  const label = countries.find((c) => c.value === m)?.label ?? m;
                  return (
                    <li key={m}>
                      <Chip
                        removeLabel={`Remove ${label}`}
                        onRemove={() => setMarkets((prev) => prev.filter((x) => x !== m))}
                      >
                        {label}
                      </Chip>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </div>
        )}

        <div className="flex flex-col-reverse gap-3 md:flex-row md:justify-between">
          {step > 0 ? (
            <Button variant="outline" size="lg" onClick={() => goTo(step - 1)}>
              Back
            </Button>
          ) : (
            <span />
          )}
          <SubmitButton
            variant="primary"
            size="lg"
            loading={busy}
            data-testid="onboarding-next"
          >
            {step < STEPS.length - 1 ? "Continue" : "Finish Setup"}
          </SubmitButton>
        </div>
      </form>
      <UnsavedChangesDialog {...dialogProps} formName="Set up your buyer company" />
    </Card>
  );
}
