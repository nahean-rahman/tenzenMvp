"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  ANNUAL_VOLUME_RANGES,
  BUYER_BUSINESS_TYPES,
  BUYER_COMPANY_SIZES,
  emailSchema,
  phoneSchema,
  urlSchema,
  type BuyerCompanyUpdateInput,
} from "@tenzen/shared";
import {
  Card,
  CardHeader,
  Checkbox,
  Chip,
  Combobox,
  ConflictBanner,
  FormField,
  InlineAlert,
  Input,
  Select,
  UnsavedChangesDialog,
  useToast,
  useUnsavedChangesGuard,
} from "@tenzen/ui";
import { ErrorSummary } from "@/components/auth/error-summary";
import { useForm } from "@/components/auth/use-form";
import type { CountryOption } from "@/lib/countries";
import {
  describeFailure,
  getCompany,
  issuesByPath,
  updateCompany,
  type ApiFailure,
  type BuyerCompany,
} from "./api";
import { normalisePhone } from "./profile-settings";
import { PanelLoadFailure, PanelSkeleton, SessionExpired, useResource } from "./states";
import { UnsavedBar } from "./unsaved-bar";

const NEXT = "/buyer/settings/company";

export const BUSINESS_TYPE_LABELS: Record<(typeof BUYER_BUSINESS_TYPES)[number], string> = {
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

type Key =
  | "name"
  | "businessType"
  | "industry"
  | "website"
  | "size"
  | "country"
  | "region"
  | "city"
  | "address"
  | "contactName"
  | "contactJobTitle"
  | "contactPhone"
  | "contactEmail"
  | "annualVolumeRange";

const LABELS: Record<Key, string> = {
  name: "Company name",
  businessType: "Business type",
  industry: "Industry",
  website: "Website",
  size: "Company size",
  country: "Country",
  region: "Region or state",
  city: "City",
  address: "Address",
  contactName: "Contact person",
  contactJobTitle: "Job title",
  contactPhone: "Contact phone",
  contactEmail: "Contact email",
  annualVolumeRange: "Annual sourcing volume",
};
/** Fields the API stores as null when cleared (BuyerCompanyUpdate). */
const NULLABLE: readonly Key[] = [
  "industry",
  "website",
  "size",
  "region",
  "address",
  "contactJobTitle",
  "annualVolumeRange",
];

const max = (n: number) => (v: string) =>
  v.trim().length > n ? `Use at most ${n} characters.` : null;
const normaliseWebsite = (v: string) => {
  const t = v.trim();
  if (!t) return "";
  return /^https?:\/\//i.test(t) ? t : `https://${t}`;
};

function initialValues(c: BuyerCompany): Record<Key, string> {
  return {
    name: c.name,
    businessType: c.businessType,
    industry: c.industry ?? "",
    website: c.website ?? "",
    size: c.size ?? "",
    country: c.country,
    region: c.region ?? "",
    city: c.city,
    address: c.address ?? "",
    contactName: c.contactName,
    contactJobTitle: c.contactJobTitle ?? "",
    contactPhone: c.contactPhone,
    contactEmail: c.contactEmail,
    annualVolumeRange: c.annualVolumeRange ?? "",
  };
}

/**
 * WF-029 "Company Profile" + "Contact info" (spec 04 §13): BUY-01 read, BUY-02 save with the ADR-005 version. Only the
 * Owner edits (BR-ACC-14, `canEdit` from the API); Manager and Viewer see the same fields read-only. A 409
 * `stale_version` shows the ConflictBanner (focused) with Reload Latest Version.
 */
export function CompanySettings({
  countries,
  categories,
}: {
  countries: CountryOption[];
  /** Top-level categories from CAT-01 (null when the category service failed). */
  categories: { id: string; name: string }[] | null;
}) {
  const company = useResource(getCompany);
  if (company.res.state === "loading")
    return <PanelSkeleton label="Loading your company profile" cards={2} />;
  if (company.res.state === "error") {
    return (
      <PanelLoadFailure
        failure={company.res.failure}
        onRetry={() => void company.reload()}
        resource="your company profile"
        next={NEXT}
      />
    );
  }
  const c = company.res.data;
  return (
    <CompanyForm
      key={c.version}
      company={c}
      countries={countries}
      categories={categories}
      onSaved={(next) => company.set(next)}
      onReload={async () => {
        await company.reload({ quiet: true });
      }}
    />
  );
}

function CompanyForm({
  company: c,
  countries,
  categories,
  onSaved,
  onReload,
}: {
  company: BuyerCompany;
  countries: CountryOption[];
  categories: { id: string; name: string }[] | null;
  onSaved: (c: BuyerCompany) => void;
  onReload: () => Promise<void>;
}) {
  const toast = useToast();
  const canEdit = c.canEdit;
  const [categoryIds, setCategoryIds] = useState<string[]>(c.sourcingCategoryIds);
  const [markets, setMarkets] = useState<string[]>(c.targetMarkets);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [reloading, setReloading] = useState(false);
  const banner = useRef<HTMLDivElement>(null);
  const form = useForm<Key>(initialValues(c), {
    name: (v) => (v.trim().length < 2 ? "Enter your company name." : max(160)(v)),
    industry: max(120),
    website: (v) =>
      v.trim() && !urlSchema.safeParse(normaliseWebsite(v)).success
        ? "Enter a website like example.com."
        : null,
    country: (v) => (v ? null : "Choose your country."),
    region: max(120),
    city: (v) => (!v.trim() ? "Enter your city." : max(120)(v)),
    address: max(300),
    contactName: (v) => (!v.trim() ? "Enter the contact person's name." : max(120)(v)),
    contactJobTitle: max(120),
    contactPhone: (v) =>
      !v.trim()
        ? "Enter a contact phone number."
        : !phoneSchema.safeParse(normalisePhone(v)).success
          ? "Enter the number with its country code, e.g. +49 40 3009 1122."
          : null,
    contactEmail: (v) =>
      !v.trim()
        ? "Enter a contact email."
        : !emailSchema.safeParse(v.trim()).success
          ? "Enter an email address like name@company.com."
          : null,
  });
  const initial = useRef(form.values).current;
  const catsChanged =
    JSON.stringify([...categoryIds].sort()) !== JSON.stringify([...c.sourcingCategoryIds].sort());
  const marketsChanged = JSON.stringify(markets) !== JSON.stringify(c.targetMarkets);
  const dirty = canEdit && (form.dirty || catsChanged || marketsChanged);
  const { dialogProps } = useUnsavedChangesGuard(dirty && !busy);
  useEffect(() => {
    if (failure?.reason === "stale_version") banner.current?.focus();
  }, [failure]);

  const body = (): BuyerCompanyUpdateInput | null => {
    const v = form.values;
    const out: Record<string, unknown> = { version: c.version };
    for (const k of Object.keys(LABELS) as Key[]) {
      if (v[k] === initial[k]) continue;
      let val: string = v[k].trim();
      if (k === "website") val = normaliseWebsite(val);
      if (k === "contactPhone") val = normalisePhone(val);
      out[k] = val === "" && NULLABLE.includes(k) ? null : val;
    }
    if (catsChanged) out.sourcingCategoryIds = categoryIds;
    if (marketsChanged) out.targetMarkets = markets;
    return Object.keys(out).length > 1 ? (out as BuyerCompanyUpdateInput) : null;
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    setFailure(null);
    if (!form.submitAttempt()) return;
    const b = body();
    if (!b) {
      toast.toast({
        tone: "info",
        title: "Nothing to save",
        description: "You haven't changed anything yet.",
      });
      return;
    }
    setBusy(true);
    const r = await updateCompany(b);
    setBusy(false);
    if (r.ok) {
      toast.toast({ tone: "success", title: "Company profile saved" });
      onSaved(r.data);
      return;
    }
    if (r.status === 422 && r.issues.length) {
      if (form.setServerErrors(issuesByPath(r.issues)) > 0) return;
    }
    setFailure(r);
  };

  const field = (k: Key) => ({ ...form.input(k), disabled: !canEdit });
  const select = (
    k: Key,
    options: { value: string; label: string }[],
    placeholder = "Choose an option",
  ) => (
    <Select
      name={k}
      placeholder={placeholder}
      options={options}
      disabled={!canEdit}
      value={form.values[k] || undefined}
      onValueChange={(v) => form.set(k, v)}
    />
  );
  const countryName = (code: string) => countries.find((x) => x.value === code)?.label ?? code;

  return (
    <form
      {...form.formProps}
      noValidate
      onSubmit={submit}
      className="flex flex-col gap-6"
      data-testid="company-settings"
      data-can-edit={canEdit ? "true" : "false"}
    >
      {!canEdit ? (
        <div data-testid="company-read-only">
          <InlineAlert tone="info" title="View only">
            Only your company Owner can edit the company profile.
          </InlineAlert>
        </div>
      ) : null}
      {failure ? (
        <div data-testid="company-error">
          {failure.status === 401 ? (
            <SessionExpired next={NEXT} />
          ) : failure.reason === "stale_version" ? (
            <ConflictBanner
              ref={banner}
              resource="your company profile"
              reloading={reloading}
              onReload={async () => {
                setReloading(true);
                await onReload();
                setReloading(false);
              }}
            />
          ) : (
            <InlineAlert tone="error" title="Your changes weren't saved">
              {describeFailure(failure)}
            </InlineAlert>
          )}
        </div>
      ) : null}
      <ErrorSummary items={form.summary(LABELS)} />

      <Card as="section" aria-labelledby="co-profile" className="flex flex-col gap-5">
        <CardHeader
          title={<span id="co-profile">Company Profile</span>}
          subtitle={
            <>
              Shown to suppliers on your inquiries and RFQs. Company ID{" "}
              <span className="t-mono-id text-ink" data-testid="company-id">
                {c.id}
              </span>
            </>
          }
        />
        <div className="grid grid-cols-1 gap-5 @2xl:grid-cols-2">
          <FormField label={LABELS.name} error={form.error("name")} required>
            <Input autoComplete="organization" {...field("name")} data-testid="company-name" />
          </FormField>
          <FormField label={LABELS.businessType} required>
            {select(
              "businessType",
              BUYER_BUSINESS_TYPES.map((t) => ({ value: t, label: BUSINESS_TYPE_LABELS[t] })),
            )}
          </FormField>
          <FormField label={LABELS.industry} optional error={form.error("industry")}>
            <Input {...field("industry")} />
          </FormField>
          <FormField label={LABELS.website} optional error={form.error("website")}>
            <Input type="url" autoComplete="url" inputMode="url" {...field("website")} />
          </FormField>
          <FormField label={LABELS.size} optional>
            {select(
              "size",
              BUYER_COMPANY_SIZES.map((s) => ({ value: s, label: `${s} employees` })),
              "Choose a size",
            )}
          </FormField>
          <FormField label={LABELS.country} error={form.error("country")} required>
            {canEdit ? (
              <Combobox
                name="country"
                options={countries}
                value={form.values.country || null}
                onValueChange={(v) => form.set("country", v ?? "")}
                placeholder="Search countries"
                invalid={!!form.error("country")}
              />
            ) : (
              <Input value={countryName(c.country)} disabled readOnly />
            )}
          </FormField>
          <FormField label={LABELS.region} optional error={form.error("region")}>
            <Input autoComplete="address-level1" {...field("region")} />
          </FormField>
          <FormField label={LABELS.city} error={form.error("city")} required>
            <Input autoComplete="address-level2" {...field("city")} />
          </FormField>
          <FormField
            label={LABELS.address}
            optional
            error={form.error("address")}
            className="@2xl:col-span-2"
          >
            <Input autoComplete="street-address" {...field("address")} />
          </FormField>
        </div>
      </Card>

      <Card as="section" aria-labelledby="co-contact" className="flex flex-col gap-5">
        <CardHeader
          title={<span id="co-contact">Contact Info</span>}
          subtitle="Who suppliers and Tenzen contact about your orders."
        />
        <div className="grid grid-cols-1 gap-5 @2xl:grid-cols-2">
          <FormField label={LABELS.contactName} error={form.error("contactName")} required>
            <Input autoComplete="name" {...field("contactName")} />
          </FormField>
          <FormField label={LABELS.contactJobTitle} optional error={form.error("contactJobTitle")}>
            <Input autoComplete="organization-title" {...field("contactJobTitle")} />
          </FormField>
          <FormField
            label={LABELS.contactPhone}
            hint="With country code, e.g. +49 40 3009 1122"
            error={form.error("contactPhone")}
            required
          >
            <Input type="tel" autoComplete="tel" {...field("contactPhone")} />
          </FormField>
          <FormField label={LABELS.contactEmail} error={form.error("contactEmail")} required>
            <Input
              type="email"
              autoComplete="email"
              autoCapitalize="none"
              {...field("contactEmail")}
            />
          </FormField>
        </div>
      </Card>

      <Card as="section" aria-labelledby="co-sourcing" className="flex flex-col gap-5">
        <CardHeader title={<span id="co-sourcing">Sourcing Interests</span>} />
        <fieldset className="flex flex-col gap-3" disabled={!canEdit}>
          <legend className="t-body-strong mb-2 text-ink">
            Categories you source <span className="font-normal text-ink-muted">(optional)</span>
          </legend>
          {categories === null ? (
            <InlineAlert tone="warning">
              We couldn&apos;t load categories right now. Try again later.
            </InlineAlert>
          ) : categories.length === 0 ? (
            <p className="t-body text-ink-muted">No categories are available yet.</p>
          ) : (
            <div
              className="grid grid-cols-1 gap-2 @2xl:grid-cols-2 @5xl:grid-cols-3"
              data-testid="company-categories"
            >
              {categories.map((cat) => (
                <Checkbox
                  key={cat.id}
                  label={cat.name}
                  disabled={!canEdit}
                  checked={categoryIds.includes(cat.id)}
                  onCheckedChange={(v) =>
                    setCategoryIds((prev) =>
                      v === true
                        ? prev.includes(cat.id) || prev.length >= 20
                          ? prev
                          : [...prev, cat.id]
                        : prev.filter((x) => x !== cat.id),
                    )
                  }
                />
              ))}
            </div>
          )}
        </fieldset>
        <div className="grid grid-cols-1 gap-5 @2xl:grid-cols-2">
          <FormField label={LABELS.annualVolumeRange} optional>
            {select(
              "annualVolumeRange",
              ANNUAL_VOLUME_RANGES.map((r) => ({ value: r, label: VOLUME_LABELS[r] })),
              "Choose a range",
            )}
          </FormField>
          {canEdit ? (
            <FormField label="Target markets" optional hint="Countries you sell into. Up to 30.">
              <Combobox
                name="targetMarkets"
                options={countries.filter((x) => !markets.includes(x.value))}
                value={null}
                onValueChange={(v) => {
                  if (v && markets.length < 30) setMarkets((prev) => [...prev, v]);
                }}
                placeholder="Add a country"
              />
            </FormField>
          ) : null}
        </div>
        {markets.length ? (
          <div className="flex flex-col gap-2">
            {canEdit ? null : <p className="t-body-strong text-ink">Target markets</p>}
            <ul
              className="flex flex-wrap gap-2"
              aria-label="Selected target markets"
              data-testid="company-markets"
            >
              {markets.map((m) => (
                <li key={m}>
                  {canEdit ? (
                    <Chip
                      removeLabel={`Remove ${countryName(m)}`}
                      onRemove={() => setMarkets((prev) => prev.filter((x) => x !== m))}
                    >
                      {countryName(m)}
                    </Chip>
                  ) : (
                    <Chip>{countryName(m)}</Chip>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </Card>

      {canEdit ? (
        <UnsavedBar
          dirty={dirty}
          busy={busy}
          testId="company"
          onDiscard={() => {
            for (const k of Object.keys(initial) as Key[]) form.set(k, initial[k]);
            setCategoryIds(c.sourcingCategoryIds);
            setMarkets(c.targetMarkets);
          }}
        />
      ) : null}
      <UnsavedChangesDialog {...dialogProps} formName="Company Profile" />
    </form>
  );
}
