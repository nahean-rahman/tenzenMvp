"use client";
import { Building2, Users } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { EMPLOYEE_RANGES, type SupplierCompanyUpdateInput } from "@tenzen/shared";
import {
  Button,
  Card,
  CardHeader,
  Chip,
  Combobox,
  ConflictBanner,
  DatePicker,
  FileUpload,
  FormField,
  IMAGE_RULE,
  InlineAlert,
  Input,
  Select,
  StatusBadge,
  Textarea,
  UnsavedChangesDialog,
  useToast,
  useUnsavedChangesGuard,
} from "@tenzen/ui";
import { ErrorSummary } from "@/components/auth/error-summary";
import { SubmitButton } from "@/components/auth/submit-button";
import { useForm } from "@/components/auth/use-form";
import type { CountryOption } from "@/lib/countries";
import {
  describeFailure,
  getCompany,
  getVerification,
  issuesByPath,
  updateCompany,
  uploadFile,
  type ApiFailure,
  type SupplierCompany,
  type SupplierVerification,
} from "./api";
import { CAPACITY_UNITS, EMPLOYEE_RANGE_LABELS, docLabel } from "./copy";
import { latestDoc } from "./documents";
import { LoadFailure, PageSkeleton, SessionExpired, useResource } from "./states";
import { SubmitPanel } from "./verification/submit-panel";

type Key =
  | "brandName"
  | "primaryCategory"
  | "about"
  | "factory.monthlyCapacity.quantity"
  | "factory.monthlyCapacity.unit"
  | "factory.productionLines"
  | "factory.factoryAreaSqft"
  | "factory.employeeRange"
  | "legal.tradeLicense.number"
  | "legal.tradeLicense.expiresAt"
  | "legal.erc.number"
  | "legal.erc.expiresAt"
  | "legal.tinBin";

const LABELS: Record<Key, string> = {
  brandName: "Trading name",
  primaryCategory: "Primary category",
  about: "About",
  "factory.monthlyCapacity.quantity": "Monthly capacity",
  "factory.monthlyCapacity.unit": "Capacity unit",
  "factory.productionLines": "Production lines",
  "factory.factoryAreaSqft": "Floor area (sq ft)",
  "factory.employeeRange": "Workers",
  "legal.tradeLicense.number": "Trade License number",
  "legal.tradeLicense.expiresAt": "Trade License expiry",
  "legal.erc.number": "ERC number",
  "legal.erc.expiresAt": "ERC expiry",
  "legal.tinBin": "TIN / BIN",
};
const LEGAL_KEYS: Key[] = [
  "legal.tradeLicense.number",
  "legal.tradeLicense.expiresAt",
  "legal.erc.number",
  "legal.erc.expiresAt",
  "legal.tinBin",
];
const LICENCE_RE = /^[A-Za-z0-9 /-]{3,50}$/;
const licence = (v: string) =>
  !v.trim() || LICENCE_RE.test(v.trim()) ? null : "Use 3 to 50 letters, digits, spaces, / or -.";
const wholeNumber = (what: string) => (v: string) =>
  !v.trim() || /^\d{1,9}$/.test(v.replace(/,/g, "").trim())
    ? null
    : `Enter the ${what} as a whole number.`;
const num = (v: string) => Number(v.replace(/,/g, "").trim());
const max = (n: number) => (v: string) => (v.length > n ? `Use at most ${n} characters.` : null);
const NEXT = "/supplier/company";

/** WF-036 Company Profile: loads SUP-01, saves changed fields with SUP-02 (ADR-005 version). */
export function CompanyProfile(props: {
  canEdit: boolean;
  canEditLegal: boolean;
  canSubmit: boolean;
  workspaceKey: string | null;
  categories: { id: string; name: string }[] | null;
  countries: CountryOption[];
}) {
  const company = useResource(getCompany);
  const verification = useResource(getVerification);
  const [epoch, setEpoch] = useState(0);
  if (company.res.state === "loading")
    return <PageSkeleton label="Loading your company profile" cards={3} />;
  if (company.res.state === "error") {
    return (
      <LoadFailure
        failure={company.res.failure}
        onRetry={() => void company.reload()}
        resource="the company profile"
        next={NEXT}
        exit={{ href: "/supplier", label: "Go to Supplier Dashboard" }}
      />
    );
  }
  return (
    <ProfileForm
      key={`${company.res.data.version}-${epoch}`}
      {...props}
      company={company.res.data}
      verification={verification.res.state === "ready" ? verification.res.data : null}
      onSaved={(c) => company.set(c)}
      onReload={async () => {
        await Promise.all([company.reload({ quiet: true }), verification.reload({ quiet: true })]);
        setEpoch((e) => e + 1);
      }}
      onVerificationChange={(v) => verification.set(v)}
    />
  );
}

function ProfileForm({
  company: c,
  verification,
  canEdit,
  canEditLegal,
  canSubmit,
  workspaceKey,
  categories,
  countries,
  onSaved,
  onReload,
  onVerificationChange,
}: {
  company: SupplierCompany;
  verification: SupplierVerification | null;
  canEdit: boolean;
  canEditLegal: boolean;
  canSubmit: boolean;
  workspaceKey: string | null;
  categories: { id: string; name: string }[] | null;
  countries: CountryOption[];
  onSaved: (c: SupplierCompany) => void;
  onReload: () => Promise<void>;
  onVerificationChange: (v: SupplierVerification) => void;
}) {
  const toast = useToast();
  const [extraCategories, setExtraCategories] = useState<string[]>(c.mainCategoryIds.slice(1));
  const [markets, setMarkets] = useState<string[]>(c.exportMarkets);
  const [logoUploadId, setLogoUploadId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [reloading, setReloading] = useState(false);
  const banner = useRef<HTMLDivElement>(null);
  const legalLocked = c.lockedFields.length > 0;
  const legalEditable = canEdit && canEditLegal && !legalLocked;

  const form = useForm<Key>(
    {
      brandName: c.brandName ?? "",
      primaryCategory: c.mainCategoryIds[0] ?? "",
      about: c.about ?? "",
      "factory.monthlyCapacity.quantity": c.factory.monthlyCapacity?.quantity.toString() ?? "",
      "factory.monthlyCapacity.unit": c.factory.monthlyCapacity?.unit ?? "",
      "factory.productionLines": c.factory.productionLines?.toString() ?? "",
      "factory.factoryAreaSqft": c.factory.factoryAreaSqft?.toString() ?? "",
      "factory.employeeRange": c.factory.employeeRange ?? "",
      "legal.tradeLicense.number": c.legal.tradeLicense?.number ?? "",
      "legal.tradeLicense.expiresAt": c.legal.tradeLicense?.expiresAt ?? "",
      "legal.erc.number": c.legal.erc?.number ?? "",
      "legal.erc.expiresAt": c.legal.erc?.expiresAt ?? "",
      "legal.tinBin": c.legal.tinBin ?? "",
    },
    {
      brandName: max(200),
      primaryCategory: (v) => (v ? null : "Choose the category you sell most in."),
      about: max(5000),
      "factory.monthlyCapacity.quantity": wholeNumber("monthly capacity"),
      "factory.monthlyCapacity.unit": (v, all) =>
        all["factory.monthlyCapacity.quantity"].trim() && !v
          ? "Choose the unit for the monthly capacity."
          : null,
      "factory.productionLines": wholeNumber("number of production lines"),
      "factory.factoryAreaSqft": wholeNumber("floor area"),
      "legal.tradeLicense.number": (v) =>
        !v.trim() && c.legal.tradeLicense ? "Enter the Trade License number." : licence(v),
      "legal.erc.number": licence,
      "legal.erc.expiresAt": (v, all) =>
        v && !all["legal.erc.number"].trim() ? "Enter the ERC number for this expiry date." : null,
      "legal.tinBin": (v) => (!v.trim() && c.legal.tinBin ? "Enter the TIN or BIN." : max(30)(v)),
    },
  );

  const initial = useRef(form.values).current;
  const changed = (keys: Key[]) => keys.some((k) => initial[k] !== form.values[k]);
  const catsNow = [form.values.primaryCategory, ...extraCategories].filter(Boolean);
  const catsChanged = JSON.stringify(catsNow) !== JSON.stringify(c.mainCategoryIds);
  const marketsChanged = JSON.stringify(markets) !== JSON.stringify(c.exportMarkets);
  const dirty = form.dirty || catsChanged || marketsChanged || logoUploadId !== null;
  const { dialogProps } = useUnsavedChangesGuard(dirty && !busy);
  useEffect(() => {
    if (failure?.reason === "stale_version") banner.current?.focus();
  }, [failure]);

  const body = (): SupplierCompanyUpdateInput | null => {
    const v = form.values;
    const out: Record<string, unknown> = { version: c.version };
    if (changed(["brandName"])) out.brandName = v.brandName.trim() || null;
    if (changed(["about"])) out.about = v.about.trim() || null;
    if (changed(["primaryCategory"]) || catsChanged) out.mainCategoryIds = [...new Set(catsNow)];
    if (marketsChanged) out.exportMarkets = markets;
    if (logoUploadId) out.logoUploadId = logoUploadId;
    const factoryKeys: Key[] = [
      "factory.monthlyCapacity.quantity",
      "factory.monthlyCapacity.unit",
      "factory.productionLines",
      "factory.factoryAreaSqft",
      "factory.employeeRange",
    ];
    if (changed(factoryKeys)) {
      const qty = v["factory.monthlyCapacity.quantity"].trim();
      out.factory = {
        ...(qty
          ? { monthlyCapacity: { quantity: num(qty), unit: v["factory.monthlyCapacity.unit"] } }
          : {}),
        ...(v["factory.productionLines"].trim()
          ? { productionLines: num(v["factory.productionLines"]) }
          : {}),
        ...(v["factory.factoryAreaSqft"].trim()
          ? { factoryAreaSqft: num(v["factory.factoryAreaSqft"]) }
          : {}),
        ...(v["factory.employeeRange"] ? { employeeRange: v["factory.employeeRange"] } : {}),
      };
    }
    if (legalEditable && changed(LEGAL_KEYS)) {
      const tl = v["legal.tradeLicense.number"].trim();
      const erc = v["legal.erc.number"].trim();
      out.legal = {
        ...(tl
          ? {
              tradeLicense: {
                number: tl,
                ...(c.legal.tradeLicense?.issuingAuthority
                  ? { issuingAuthority: c.legal.tradeLicense.issuingAuthority }
                  : {}),
                ...(v["legal.tradeLicense.expiresAt"]
                  ? { expiresAt: v["legal.tradeLicense.expiresAt"] }
                  : {}),
              },
            }
          : {}),
        ...(erc
          ? {
              erc: {
                number: erc,
                ...(v["legal.erc.expiresAt"] ? { expiresAt: v["legal.erc.expiresAt"] } : {}),
              },
            }
          : {}),
        ...(v["legal.tinBin"].trim() ? { tinBin: v["legal.tinBin"].trim() } : {}),
      };
    }
    return Object.keys(out).length > 1 ? (out as SupplierCompanyUpdateInput) : null;
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!form.validate(Object.keys(LABELS) as Key[])) return;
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
    setFailure(null);
    const r = await updateCompany(b);
    setBusy(false);
    if (r.ok) {
      const heldForReview = "legal" in b && verification?.status === "approved";
      toast.toast({
        tone: "success",
        title: "Company profile saved",
        ...(heldForReview
          ? {
              description:
                "Licence changes were sent for re-verification. Your badge stays until the review completes.",
            }
          : {}),
      });
      onSaved(r.data);
      return;
    }
    if (r.status === 422 && r.issues.length) {
      const errs = issuesByPath(r.issues);
      if (errs.mainCategoryIds) errs.primaryCategory = errs.mainCategoryIds;
      if (form.setServerErrors(errs) > 0) return;
    }
    setFailure(r);
  };

  const field = (k: Key) => ({
    ...form.input(k),
    disabled: !canEdit || (LEGAL_KEYS.includes(k) && !legalEditable),
  });
  const catOptions = (categories ?? []).map((x) => ({ value: x.id, label: x.name }));
  const catName = (id: string) => categories?.find((x) => x.id === id)?.name ?? "Category";
  const licenceStatus = (kind: string) => {
    const d = verification ? latestDoc(verification, kind) : undefined;
    return d ? <StatusBadge domain="document" status={d.status} /> : null;
  };

  return (
    <form
      {...form.formProps}
      noValidate
      onSubmit={submit}
      className="flex flex-col gap-6"
      data-testid="company-profile"
    >
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="t-h1 text-ink">Company Profile</h1>
          <p className="t-body-lg mt-1 text-ink-muted">What buyers see on your public profile.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* WF-036 "Preview Public Profile": the public supplier profile pages are not built yet, so the action is
              shown with the reason instead of being left out (UX-12). */}
          <Button
            variant="outline"
            size="lg"
            disabledReason="Your public profile page isn't available yet. It opens with the marketplace supplier pages."
            data-testid="company-preview"
          >
            Preview Public Profile
          </Button>
          {canEdit ? (
            <SubmitButton variant="primary" size="lg" loading={busy} data-testid="company-save">
              Save Changes
            </SubmitButton>
          ) : null}
        </div>
      </header>

      {!canEdit ? (
        <InlineAlert tone="info" title="View only">
          <span data-testid="company-read-only">
            Only the Owner or a Manager can edit the company profile.
          </span>
        </InlineAlert>
      ) : null}
      {failure ? (
        <div data-testid="company-error">
          {failure.status === 401 ? (
            <SessionExpired next={NEXT} />
          ) : failure.reason === "stale_version" ? (
            <ConflictBanner
              ref={banner}
              resource="this company profile"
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

      <div className="grid grid-cols-1 gap-6 @5xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex min-w-0 flex-col gap-6">
          <Card as="section" aria-labelledby="cp-overview">
            <CardHeader title={<span id="cp-overview">Public Overview</span>} />
            <div className="grid grid-cols-1 gap-5 @2xl:grid-cols-2">
              <FormField label="Trading name" optional error={form.error("brandName")}>
                <Input {...field("brandName")} />
              </FormField>
              <FormField label="Primary category" error={form.error("primaryCategory")} required>
                <Select
                  name="primaryCategory"
                  placeholder="Choose a category"
                  options={catOptions}
                  disabled={!canEdit || !categories}
                  value={form.values.primaryCategory || undefined}
                  onValueChange={(v) => {
                    form.set("primaryCategory", v);
                    setExtraCategories((prev) => prev.filter((x) => x !== v));
                  }}
                />
              </FormField>
              {canEdit ? (
                <FormField
                  label="More categories"
                  optional
                  hint="Up to 4 more (5 in total)"
                  className="@2xl:col-span-2"
                >
                  <Combobox
                    name="moreCategories"
                    options={catOptions.filter(
                      (o) =>
                        o.value !== form.values.primaryCategory &&
                        !extraCategories.includes(o.value),
                    )}
                    value={null}
                    onValueChange={(v) => {
                      if (v && extraCategories.length < 4)
                        setExtraCategories((prev) => [...prev, v]);
                    }}
                    placeholder="Add a category"
                  />
                </FormField>
              ) : null}
              {extraCategories.length ? (
                <ul
                  className="flex flex-wrap gap-2 @2xl:col-span-2"
                  aria-label="Additional categories"
                >
                  {extraCategories.map((id) => (
                    <li key={id}>
                      <Chip
                        {...(canEdit
                          ? {
                              removeLabel: `Remove ${catName(id)}`,
                              onRemove: () =>
                                setExtraCategories((prev) => prev.filter((x) => x !== id)),
                            }
                          : {})}
                      >
                        {catName(id)}
                      </Chip>
                    </li>
                  ))}
                </ul>
              ) : null}
              <FormField
                label="About"
                optional
                error={form.error("about")}
                className="@2xl:col-span-2"
              >
                <Textarea rows={5} {...field("about")} />
              </FormField>
              <div className="flex flex-col gap-2 @2xl:col-span-2">
                <p className="t-body-strong text-ink" id="cp-logo-label">
                  Logo
                </p>
                <div className="flex flex-wrap items-start gap-4">
                  <span className="flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-line bg-surface-raised">
                    {c.logoUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={c.logoUrl}
                        alt={`${c.brandName ?? c.legalName} logo`}
                        className="size-full object-contain"
                      />
                    ) : (
                      <Building2 aria-hidden="true" size={28} className="text-ink-muted" />
                    )}
                  </span>
                  {canEdit ? (
                    <div
                      className="min-w-0 flex-1 basis-64"
                      role="group"
                      aria-labelledby="cp-logo-label"
                    >
                      <FileUpload
                        multiple={false}
                        rules={[IMAGE_RULE]}
                        onUpload={async (file, ctx) => {
                          const id = await uploadFile(file, "company_logo", ctx, workspaceKey);
                          setLogoUploadId(id);
                          return { id };
                        }}
                      />
                      {logoUploadId ? (
                        <p className="t-small mt-1 text-ink-muted">
                          The new logo is saved when you select Save Changes.
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          </Card>

          <Card as="section" aria-labelledby="cp-factory">
            <CardHeader title={<span id="cp-factory">Factory & Capacity</span>} />
            <div className="grid grid-cols-1 gap-5 @2xl:grid-cols-2">
              <FormField
                label="Monthly capacity"
                optional
                error={form.error("factory.monthlyCapacity.quantity")}
              >
                <Input inputMode="numeric" {...field("factory.monthlyCapacity.quantity")} />
              </FormField>
              <FormField
                label="Capacity unit"
                optional
                error={form.error("factory.monthlyCapacity.unit")}
              >
                <Select
                  name="factory.monthlyCapacity.unit"
                  placeholder="Choose a unit"
                  disabled={!canEdit}
                  options={[
                    ...CAPACITY_UNITS.map((u) => ({
                      value: u,
                      label: u[0]!.toUpperCase() + u.slice(1),
                    })),
                    ...(c.factory.monthlyCapacity &&
                    !(CAPACITY_UNITS as readonly string[]).includes(c.factory.monthlyCapacity.unit)
                      ? [
                          {
                            value: c.factory.monthlyCapacity.unit,
                            label: c.factory.monthlyCapacity.unit,
                          },
                        ]
                      : []),
                  ]}
                  value={form.values["factory.monthlyCapacity.unit"] || undefined}
                  onValueChange={(v) => form.set("factory.monthlyCapacity.unit", v)}
                />
              </FormField>
              <FormField label="Workers" optional>
                <Select
                  name="factory.employeeRange"
                  placeholder="Choose a range"
                  disabled={!canEdit}
                  options={EMPLOYEE_RANGES.map((r) => ({
                    value: r,
                    label: EMPLOYEE_RANGE_LABELS[r],
                  }))}
                  value={form.values["factory.employeeRange"] || undefined}
                  onValueChange={(v) => form.set("factory.employeeRange", v)}
                />
              </FormField>
              <FormField
                label="Production lines"
                optional
                hint="Lines, looms or machines"
                error={form.error("factory.productionLines")}
              >
                <Input inputMode="numeric" {...field("factory.productionLines")} />
              </FormField>
              <FormField
                label="Floor area (sq ft)"
                optional
                error={form.error("factory.factoryAreaSqft")}
              >
                <Input inputMode="numeric" {...field("factory.factoryAreaSqft")} />
              </FormField>
              {canEdit ? (
                <FormField label="Export markets" optional className="@2xl:col-span-2">
                  <Combobox
                    name="exportMarkets"
                    options={countries.filter((o) => !markets.includes(o.value))}
                    value={null}
                    onValueChange={(v) => {
                      if (v && markets.length < 50) setMarkets((prev) => [...prev, v]);
                    }}
                    placeholder="Add a country"
                  />
                </FormField>
              ) : (
                <p className="t-body-strong text-ink @2xl:col-span-2">Export markets</p>
              )}
              {markets.length ? (
                <ul className="flex flex-wrap gap-2 @2xl:col-span-2" aria-label="Export markets">
                  {markets.map((m) => {
                    const label = countries.find((o) => o.value === m)?.label ?? m;
                    return (
                      <li key={m}>
                        <Chip
                          {...(canEdit
                            ? {
                                removeLabel: `Remove ${label}`,
                                onRemove: () => setMarkets((p) => p.filter((x) => x !== m)),
                              }
                            : {})}
                        >
                          {label}
                        </Chip>
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </div>
          </Card>

          <Card as="section" aria-labelledby="cp-licences" data-testid="company-licences">
            <CardHeader
              title={<span id="cp-licences">Licenses</span>}
              subtitle="Changing a licence sends it for re-verification; your badge stays until the review completes."
            />
            {legalLocked ? (
              <InlineAlert tone="info" className="mb-4">
                <span data-testid="company-legal-locked">
                  Legal details are locked while verification is in review.
                </span>
              </InlineAlert>
            ) : canEdit && !canEditLegal ? (
              <p className="t-body mb-4 text-ink-muted">
                Only the company Owner can change legal details.
              </p>
            ) : null}
            <div className="grid grid-cols-1 gap-5 @2xl:grid-cols-2">
              <FormField
                label={
                  <span className="inline-flex flex-wrap items-center gap-2">
                    Trade License number {licenceStatus("trade_license")}
                  </span>
                }
                optional={!c.legal.tradeLicense}
                error={form.error("legal.tradeLicense.number")}
              >
                <Input autoComplete="off" {...field("legal.tradeLicense.number")} />
              </FormField>
              <FormField
                label="Trade License expiry"
                optional
                error={form.error("legal.tradeLicense.expiresAt")}
              >
                <DatePicker
                  name="legal.tradeLicense.expiresAt"
                  value={form.values["legal.tradeLicense.expiresAt"]}
                  onValueChange={(iso) => form.set("legal.tradeLicense.expiresAt", iso)}
                  disabled={!legalEditable}
                />
              </FormField>
              <FormField
                label={
                  <span className="inline-flex flex-wrap items-center gap-2">
                    ERC number {licenceStatus("erc")}
                  </span>
                }
                optional
                error={form.error("legal.erc.number")}
              >
                <Input autoComplete="off" {...field("legal.erc.number")} />
              </FormField>
              <FormField label="ERC expiry" optional error={form.error("legal.erc.expiresAt")}>
                <DatePicker
                  name="legal.erc.expiresAt"
                  value={form.values["legal.erc.expiresAt"]}
                  onValueChange={(iso) => form.set("legal.erc.expiresAt", iso)}
                  disabled={!legalEditable}
                />
              </FormField>
              <FormField
                label={
                  <span className="inline-flex flex-wrap items-center gap-2">
                    TIN / BIN {licenceStatus("tin_bin")}
                  </span>
                }
                optional={!c.legal.tinBin}
                error={form.error("legal.tinBin")}
              >
                <Input autoComplete="off" {...field("legal.tinBin")} />
              </FormField>
            </div>
            <p className="t-body mt-4 text-ink-muted">
              Replace licence files in the{" "}
              <Link
                href="/supplier/verification"
                className="text-brand-orange-ink underline underline-offset-2"
              >
                Verification Center
              </Link>
              .
            </p>
          </Card>
        </div>

        <div className="flex flex-col gap-6">
          <Card as="section" aria-labelledby="cp-team">
            <h2 id="cp-team" className="t-h3 text-ink">
              Team
            </h2>
            <p className="t-body mt-1 text-ink-muted">
              Manage roles and access for your colleagues.
            </p>
            <Button asChild variant="secondary" className="mt-3">
              <Link href="/supplier/settings/team">
                <Users aria-hidden="true" size={16} />
                Manage Team & Access
              </Link>
            </Button>
          </Card>
          {verification?.status === "not_started" ? (
            <Card as="section" aria-labelledby="cp-submit" data-testid="company-submit-review">
              <h2 id="cp-submit" className="t-h3 mb-1 text-ink">
                Submit profile for review
              </h2>
              <p className="t-body mb-4 text-ink-muted">
                Ready? Send your documents to our verification team. Documents still missing:{" "}
                {verification.checklist
                  .filter((x) => x.requiredFor !== "optional" && x.status === "not_uploaded")
                  .map((x) => docLabel(x.kind))
                  .join(", ") || "none"}
                .
              </p>
              <SubmitPanel
                verification={verification}
                canSubmit={canSubmit}
                onSubmitted={(v) => {
                  onVerificationChange(v);
                  toast.toast({ tone: "success", title: "Submitted for review" });
                }}
                onFailure={setFailure}
              />
            </Card>
          ) : null}
        </div>
      </div>
      {canEdit ? (
        <div className="flex justify-end">
          <SubmitButton
            variant="primary"
            size="lg"
            loading={busy}
            data-testid="company-save-bottom"
          >
            Save Changes
          </SubmitButton>
        </div>
      ) : null}
      <UnsavedChangesDialog {...dialogProps} formName="Company Profile" />
    </form>
  );
}
