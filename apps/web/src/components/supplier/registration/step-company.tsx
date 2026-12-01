"use client";
import { ArrowRight } from "lucide-react";
import { useState, type FormEvent } from "react";
import {
  ANNUAL_EXPORT_RANGES,
  EMPLOYEE_RANGES,
  SUPPLIER_COMPANY_TYPES,
  emailSchema,
  phoneSchema,
  supplierCompanyBasicsSchema,
  urlSchema,
  type SupplierCompanyBasicsInput,
  EXPORT_MARKET_OPTIONS,
  exportMarketLabel,
  isExportMarket,
  type ExportMarket,
} from "@tenzen/shared";
import {
  Button,
  Chip,
  Combobox,
  FormField,
  Input,
  Select,
  Textarea,
  UnsavedChangesDialog,
  useUnsavedChangesGuard,
} from "@tenzen/ui";
import { ErrorSummary } from "@/components/auth/error-summary";
import { SubmitButton } from "@/components/auth/submit-button";
import { useForm } from "@/components/auth/use-form";
import {
  issuesByPath,
  saveOnboardingStep,
  startOnboarding,
  updateCompany,
  type ApiFailure,
  type SupplierOnboarding,
} from "../api";
import {
  BD_DIVISIONS,
  COMPANY_TYPE_LABELS,
  EMPLOYEE_RANGE_LABELS,
  EXPORT_RANGE_LABELS,
} from "../copy";
import type { StepProps } from "./wizard";

type Key =
  | "companyType"
  | "legalName"
  | "brandName"
  | "primaryCategory"
  | "establishedYear"
  | "employeeRange"
  | "annualExportRange"
  | "website"
  | "address.division"
  | "address.district"
  | "address.area"
  | "address.addressLine"
  | "address.postcode"
  | "contactPerson.name"
  | "contactPerson.designation"
  | "contactPerson.email"
  | "contactPerson.phone"
  | "about";

const LABELS: Record<Key, string> = {
  companyType: "Business type",
  legalName: "Legal company name",
  brandName: "Trading name",
  primaryCategory: "Primary category",
  establishedYear: "Year established",
  employeeRange: "Company size",
  annualExportRange: "Annual export turnover",
  website: "Website",
  "address.division": "Division",
  "address.district": "District",
  "address.area": "Area or upazila",
  "address.addressLine": "Street address",
  "address.postcode": "Postcode",
  "contactPerson.name": "Contact person",
  "contactPerson.designation": "Designation",
  "contactPerson.email": "Business email",
  "contactPerson.phone": "Mobile number",
  about: "Company description",
};

const B = supplierCompanyBasicsSchema.shape;
const max = (n: number) => (v: string) =>
  v.trim().length > n ? `Use at most ${n} characters.` : null;
const normalizePhone = (v: string) => v.replace(/[\s()-]/g, "");
const normalizeWebsite = (v: string) => {
  const t = v.trim();
  if (!t) return "";
  return /^https?:\/\//i.test(t) ? t : `https://${t}`;
};
const thisYear = new Date().getUTCFullYear();

/** WF-031 Step 1: company basics, address, contact and markets (SONB-01 first time, then SONB-03 `company`). */
export function StepCompany({
  data,
  categories,
  defaults,
  onSaved,
  onFailure,
}: StepProps & {
  categories: { id: string; name: string }[] | null;
  defaults: { name: string; email: string; phone: string };
}) {
  const c = data?.company ?? null;
  const [extraCategories, setExtraCategories] = useState<string[]>(
    c?.mainCategoryIds.slice(1) ?? [],
  );
  const [markets, setMarkets] = useState<ExportMarket[]>((c?.exportMarkets ?? []).filter(isExportMarket));
  const [busy, setBusy] = useState<"continue" | "exit" | null>(null);
  const initialCats = c?.mainCategoryIds ?? [];
  const initialMarkets = c?.exportMarkets ?? [];

  const form = useForm<Key>(
    {
      // Key order is the error summary's order (UX-28): the order the fields appear in the form.
      legalName: c?.legalName ?? "",
      brandName: c?.brandName ?? "",
      companyType: c?.companyType ?? "",
      primaryCategory: c?.mainCategoryIds[0] ?? "",
      establishedYear: c?.establishedYear ? String(c.establishedYear) : "",
      employeeRange: c?.factory.employeeRange ?? "",
      annualExportRange: c?.annualExportRange ?? "",
      website: c?.website ?? "",
      "address.division": c?.address.division ?? "",
      "address.district": c?.address.district ?? "",
      "address.area": c?.address.area ?? "",
      "address.addressLine": c?.address.addressLine ?? "",
      "address.postcode": c?.address.postcode ?? "",
      "contactPerson.name": c?.contactPerson?.name ?? defaults.name,
      "contactPerson.designation": c?.contactPerson?.designation ?? "",
      "contactPerson.email": c?.contactPerson?.email ?? defaults.email,
      "contactPerson.phone": c?.contactPerson?.phone ?? defaults.phone,
      about: c?.about ?? "",
    },
    {
      companyType: (v) => (v ? null : "Choose your business type."),
      legalName: (v) =>
        B.legalName.safeParse(v).success
          ? null
          : v.trim().length < 2
            ? "Enter the legal company name as it appears on your Trade License."
            : "Use at most 200 characters.",
      brandName: max(200),
      primaryCategory: (v) => (v ? null : "Choose the category you sell most in."),
      establishedYear: (v) => {
        if (!v.trim()) return null;
        const n = Number(v);
        return Number.isInteger(n) && n >= 1900 && n <= thisYear
          ? null
          : `Enter a year between 1900 and ${thisYear}.`;
      },
      website: (v) =>
        !v.trim() || urlSchema.safeParse(normalizeWebsite(v)).success
          ? null
          : "Enter a website like www.example.com.bd.",
      "address.division": (v) => (v ? null : "Choose the division."),
      "address.district": (v) => (v.trim() ? max(60)(v) : "Enter the district."),
      "address.area": max(120),
      "address.addressLine": max(300),
      "address.postcode": (v) =>
        !v.trim() || /^[0-9]{4}$/.test(v.trim()) ? null : "Use the 4-digit postcode, e.g. 9204.",
      "contactPerson.name": (v) => (v.trim() ? max(120)(v) : "Enter the contact person's name."),
      "contactPerson.designation": max(120),
      "contactPerson.email": (v) =>
        !v.trim()
          ? "Enter a business email."
          : emailSchema.safeParse(v.trim()).success
            ? null
            : "Enter an email address like export@company.com.bd.",
      // BR-ACC-08 (approved): supplier mobile numbers are Bangladeshi (+880).
      "contactPerson.phone": (v) => {
        const p = normalizePhone(v);
        if (!p) return "Enter a mobile number starting with +880.";
        if (!p.startsWith("+880")) return "Use a Bangladeshi mobile number starting with +880.";
        return phoneSchema.safeParse(p).success ? null : "Enter the number like +880 1711 223344.";
      },
      about: max(5000),
    },
  );

  const catsNow = [form.values.primaryCategory, ...extraCategories].filter(Boolean);
  const dirty =
    form.dirty ||
    JSON.stringify(catsNow) !== JSON.stringify(initialCats) ||
    JSON.stringify(markets) !== JSON.stringify(initialMarkets);
  const { dialogProps } = useUnsavedChangesGuard(dirty && busy === null);

  const payload = (): SupplierCompanyBasicsInput => {
    const v = form.values;
    const opt = (s: string) => (s.trim() ? s.trim() : undefined);
    const website = normalizeWebsite(v.website);
    const area = opt(v["address.area"]);
    const line = opt(v["address.addressLine"]);
    const post = opt(v["address.postcode"]);
    const designation = opt(v["contactPerson.designation"]);
    return {
      companyType: v.companyType as SupplierCompanyBasicsInput["companyType"],
      legalName: v.legalName.trim(),
      ...(opt(v.brandName) ? { brandName: opt(v.brandName)! } : {}),
      ...(v.establishedYear.trim() ? { establishedYear: Number(v.establishedYear) } : {}),
      ...(v.employeeRange
        ? { employeeRange: v.employeeRange as (typeof EMPLOYEE_RANGES)[number] }
        : {}),
      ...(website ? { website } : {}),
      address: {
        division: v["address.division"],
        district: v["address.district"].trim(),
        ...(area ? { area } : {}),
        ...(line ? { addressLine: line } : {}),
        ...(post ? { postcode: post } : {}),
      },
      contactPerson: {
        name: v["contactPerson.name"].trim(),
        ...(designation ? { designation } : {}),
        phone: normalizePhone(v["contactPerson.phone"]),
        email: v["contactPerson.email"].trim(),
      },
      mainCategoryIds: [...new Set([v.primaryCategory, ...extraCategories])].filter(Boolean),
      ...(markets.length ? { exportMarkets: markets } : {}),
      ...(v.annualExportRange
        ? { annualExportRange: v.annualExportRange as (typeof ANNUAL_EXPORT_RANGES)[number] }
        : {}),
    };
  };

  const save = async (mode: "continue" | "exit") => {
    if (!form.validate(Object.keys(LABELS) as Key[])) return;
    setBusy(mode);
    const body = payload();
    const r = c
      ? await saveOnboardingStep({ step: "company", version: c.version, data: body })
      : await startOnboarding(body);
    if (!r.ok) {
      setBusy(null);
      handleFailure(r, c ? "data." : "");
      return;
    }
    let next: SupplierOnboarding = r.data;
    const about = form.values.about.trim();
    if (about !== (next.company.about ?? "")) {
      // The public description is a profile field (SUP-02), saved right after the step.
      const u = await updateCompany({ version: next.company.version, about: about || null });
      if (!u.ok) {
        setBusy(null);
        handleFailure(u, "");
        return;
      }
      next = { ...next, company: u.data };
    }
    setBusy(null);
    onSaved(next, mode);
  };

  const handleFailure = (f: ApiFailure, prefix: string) => {
    if (f.status === 422 && f.issues.length) {
      const errs = issuesByPath(f.issues, prefix);
      if (errs.mainCategoryIds) errs.primaryCategory = errs.mainCategoryIds;
      if (form.setServerErrors(errs) > 0) return;
    }
    onFailure(f);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void save("continue");
  };

  const field = (k: Key) => form.input(k);
  const catOptions = (categories ?? []).map((x) => ({ value: x.id, label: x.name }));
  const catName = (id: string) => categories?.find((x) => x.id === id)?.name ?? "Category";

  return (
    <form
      {...form.formProps}
      noValidate
      onSubmit={submit}
      className="flex flex-col gap-6"
      data-testid="step-company"
    >
      <ErrorSummary items={form.summary(LABELS)} />
      <fieldset className="grid grid-cols-1 gap-5 md:grid-cols-2">
        <legend className="t-h3 mb-4 text-ink">Company</legend>
        <FormField
          label="Legal company name"
          hint="Exactly as on your Trade License"
          error={form.error("legalName")}
          required
        >
          <Input autoComplete="organization" {...field("legalName")} />
        </FormField>
        <FormField
          label="Trading name"
          optional
          hint="Shown to buyers"
          error={form.error("brandName")}
        >
          <Input {...field("brandName")} />
        </FormField>
        <FormField label="Business type" error={form.error("companyType")} required>
          <Select
            name="companyType"
            placeholder="Choose a type"
            options={SUPPLIER_COMPANY_TYPES.map((t) => ({
              value: t,
              label: COMPANY_TYPE_LABELS[t],
            }))}
            value={form.values.companyType || undefined}
            onValueChange={(v) => {
              form.set("companyType", v);
              form.blur("companyType");
            }}
          />
        </FormField>
        <FormField label="Primary category" error={form.error("primaryCategory")} required>
          {categories && categories.length > 0 ? (
            <Select
              name="primaryCategory"
              placeholder="Choose a category"
              options={catOptions}
              value={form.values.primaryCategory || undefined}
              onValueChange={(v) => {
                form.set("primaryCategory", v);
                form.blur("primaryCategory");
                setExtraCategories((prev) => prev.filter((x) => x !== v));
              }}
            />
          ) : (
            <Input
              name="primaryCategory"
              disabled
              value=""
              placeholder="Categories couldn't load. Reload the page to try again."
              readOnly
            />
          )}
        </FormField>
        <FormField
          label="More categories"
          optional
          hint="Up to 4 more (5 in total)"
          className="md:col-span-2"
        >
          <Combobox
            name="moreCategories"
            options={catOptions.filter(
              (o) => o.value !== form.values.primaryCategory && !extraCategories.includes(o.value),
            )}
            value={null}
            onValueChange={(v) => {
              if (v && extraCategories.length < 4) setExtraCategories((prev) => [...prev, v]);
            }}
            placeholder={
              extraCategories.length >= 4 ? "You've added the maximum" : "Add a category"
            }
          />
        </FormField>
        {extraCategories.length ? (
          <ul className="flex flex-wrap gap-2 md:col-span-2" aria-label="Additional categories">
            {extraCategories.map((id) => (
              <li key={id}>
                <Chip
                  removeLabel={`Remove ${catName(id)}`}
                  onRemove={() => setExtraCategories((prev) => prev.filter((x) => x !== id))}
                >
                  {catName(id)}
                </Chip>
              </li>
            ))}
          </ul>
        ) : null}
        <FormField label="Year established" optional error={form.error("establishedYear")}>
          <Input
            inputMode="numeric"
            maxLength={4}
            placeholder="e.g. 2004"
            {...field("establishedYear")}
          />
        </FormField>
        <FormField label="Company size" optional>
          <Select
            name="employeeRange"
            placeholder="Choose a size"
            options={EMPLOYEE_RANGES.map((r) => ({ value: r, label: EMPLOYEE_RANGE_LABELS[r] }))}
            value={form.values.employeeRange || undefined}
            onValueChange={(v) => form.set("employeeRange", v)}
          />
        </FormField>
        <FormField label="Annual export turnover" optional>
          <Select
            name="annualExportRange"
            placeholder="Choose a range"
            options={ANNUAL_EXPORT_RANGES.map((r) => ({ value: r, label: EXPORT_RANGE_LABELS[r] }))}
            value={form.values.annualExportRange || undefined}
            onValueChange={(v) => form.set("annualExportRange", v)}
          />
        </FormField>
        <FormField label="Website" optional error={form.error("website")}>
          <Input
            type="url"
            autoComplete="url"
            placeholder="www.example.com.bd"
            {...field("website")}
          />
        </FormField>
        <FormField
          label="Main export markets"
          optional
          hint="Regions you export to"
          className="md:col-span-2"
        >
          <Combobox
            name="exportMarkets"
            options={EXPORT_MARKET_OPTIONS.filter((o) => !markets.includes(o.value))}
            value={null}
            onValueChange={(v) => {
              if (v && isExportMarket(v) && !markets.includes(v)) setMarkets((prev) => [...prev, v]);
            }}
            placeholder="Add a market"
          />
        </FormField>
        {markets.length ? (
          <ul className="flex flex-wrap gap-2 md:col-span-2" aria-label="Selected export markets">
            {markets.map((m) => {
              const label = exportMarketLabel(m);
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
      </fieldset>

      <fieldset className="grid grid-cols-1 gap-5 md:grid-cols-2">
        <legend className="t-h3 mb-4 text-ink">Registered address</legend>
        <FormField label="Division" error={form.error("address.division")} required>
          <Select
            name="address.division"
            placeholder="Choose a division"
            options={BD_DIVISIONS.map((d) => ({ value: d, label: d }))}
            value={form.values["address.division"] || undefined}
            onValueChange={(v) => {
              form.set("address.division", v);
              form.blur("address.division");
            }}
          />
        </FormField>
        <FormField label="District" error={form.error("address.district")} required>
          <Input autoComplete="address-level2" {...field("address.district")} />
        </FormField>
        <FormField label="Area or upazila" optional error={form.error("address.area")}>
          <Input autoComplete="address-level3" {...field("address.area")} />
        </FormField>
        <FormField label="Postcode" optional error={form.error("address.postcode")}>
          <Input
            inputMode="numeric"
            maxLength={4}
            autoComplete="postal-code"
            {...field("address.postcode")}
          />
        </FormField>
        <FormField
          label="Street address"
          optional
          error={form.error("address.addressLine")}
          className="md:col-span-2"
        >
          <Input autoComplete="street-address" {...field("address.addressLine")} />
        </FormField>
      </fieldset>

      <fieldset className="grid grid-cols-1 gap-5 md:grid-cols-2">
        <legend className="t-h3 mb-4 text-ink">Contact</legend>
        <FormField label="Contact person" error={form.error("contactPerson.name")} required>
          <Input autoComplete="name" {...field("contactPerson.name")} />
        </FormField>
        <FormField label="Designation" optional error={form.error("contactPerson.designation")}>
          <Input
            autoComplete="organization-title"
            placeholder="e.g. Managing Director"
            {...field("contactPerson.designation")}
          />
        </FormField>
        <FormField label="Business email" error={form.error("contactPerson.email")} required>
          <Input
            type="email"
            autoComplete="email"
            autoCapitalize="none"
            {...field("contactPerson.email")}
          />
        </FormField>
        <FormField
          label="Mobile number"
          hint="Bangladeshi number with +880"
          error={form.error("contactPerson.phone")}
          required
        >
          <Input
            type="tel"
            autoComplete="tel"
            placeholder="e.g. +880 1711 223344"
            {...field("contactPerson.phone")}
          />
        </FormField>
        <FormField
          label="Company description"
          optional
          hint="Shown on your public profile"
          error={form.error("about")}
          className="md:col-span-2"
        >
          <Textarea rows={4} {...field("about")} />
        </FormField>
      </fieldset>

      <div className="flex flex-col-reverse gap-3 md:flex-row md:justify-end">
        <Button
          variant="outline"
          size="lg"
          loading={busy === "exit"}
          disabled={busy !== null}
          onClick={() => void save("exit")}
          data-testid="registration-save-exit"
        >
          Save & Exit
        </Button>
        <SubmitButton
          variant="primary"
          size="lg"
          loading={busy === "continue"}
          disabled={busy !== null}
          iconRight={<ArrowRight aria-hidden="true" size={18} />}
          data-testid="registration-continue"
        >
          Continue
        </SubmitButton>
      </div>
      <UnsavedChangesDialog {...dialogProps} formName="Supplier registration" />
    </form>
  );
}
