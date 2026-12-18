"use client";
import { deferFocus } from "@tenzen/ui/focus";
import { ChevronLeft, Send } from "lucide-react";
import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import { requiredDocumentKinds } from "@tenzen/shared";
import {
  AssetList,
  Button,
  Checkbox,
  FileUpload,
  FormField,
  IMAGE_RULE,
  Input,
  RadioGroup,
  Select,
  Textarea,
  UnsavedChangesDialog,
  useToast,
  useUnsavedChangesGuard,
} from "@tenzen/ui";
import { ErrorSummary } from "@/components/auth/error-summary";
import { SubmitButton } from "@/components/auth/submit-button";
import { useForm } from "@/components/auth/use-form";
import {
  UploadError,
  addDocument,
  completeOnboarding,
  describeFailure,
  getVerification,
  issuesByPath,
  saveOnboardingStep,
  submitVerification,
  type ApiFailure,
  type RequestableLevel,
  type SupplierOnboarding,
  type SupplierVerification,
  uploadFile,
} from "../api";
import { CAPACITY_UNITS, docLabel, levelLabel } from "../copy";
import { VerificationDocuments } from "../documents";
import { useResource } from "../states";
import { TeamPanel } from "../team-panel";
import type { StepProps } from "./wizard";

type Key =
  | "factory.factoryAreaSqft"
  | "factory.productionLines"
  | "factory.monthlyCapacity.quantity"
  | "factory.monthlyCapacity.unit"
  | "factory.machinery"
  | "factory.qcProcess"
  | "certifications";

const LABELS: Record<Key, string> = {
  "factory.factoryAreaSqft": "Floor area (sq ft)",
  "factory.productionLines": "Production lines",
  "factory.monthlyCapacity.quantity": "Monthly capacity",
  "factory.monthlyCapacity.unit": "Capacity unit",
  "factory.machinery": "Main machinery",
  "factory.qcProcess": "Quality control process",
  certifications: "Certifications held",
};

const CONSENTS = [
  {
    key: "agreement",
    label: (
      <>
        I agree to the{" "}
        <Link
          href="/legal/supplier-terms"
          target="_blank"
          className="text-brand-orange-ink underline underline-offset-2"
        >
          Supplier Terms
        </Link>{" "}
        and confirm the information is accurate.
      </>
    ),
    error: "Accept the Supplier Terms to continue.",
  },
  {
    key: "prohibited",
    label: (
      <>
        I will not list items from the{" "}
        <Link
          href="/legal/prohibited-items"
          target="_blank"
          className="text-brand-orange-ink underline underline-offset-2"
        >
          Prohibited Items
        </Link>{" "}
        policy.
      </>
    ),
    error: "Accept the Prohibited Items policy to continue.",
  },
  {
    key: "data",
    label: (
      <>
        I consent to Tenzen processing my company&apos;s data as described in the{" "}
        <Link
          href="/legal/privacy"
          target="_blank"
          className="text-brand-orange-ink underline underline-offset-2"
        >
          Privacy Policy
        </Link>
        .
      </>
    ),
    error: "Give data processing consent to continue.",
  },
] as const;
type ConsentKey = (typeof CONSENTS)[number]["key"];

const LEVELS: RequestableLevel[] = ["verified", "verified_exporter", "audited"];
const wholeNumber = (what: string) => (v: string) =>
  !v.trim() || /^\d{1,9}$/.test(v.replace(/,/g, "").trim())
    ? null
    : `Enter the ${what} as a whole number.`;
const num = (v: string) => Number(v.replace(/,/g, "").trim());
const max = (n: number) => (v: string) => (v.length > n ? `Use at most ${n} characters.` : null);

export interface CompletionResult {
  onboarding: SupplierOnboarding;
  submitted: SupplierVerification | null;
  submitFailure: ApiFailure | null;
}

/**
 * WF-033 Step 3: factory (SONB-03 `factory_team`), factory evidence (VER-02), team invites (TEAM-02), the three
 * terms consents (SONB-04) and "Submit for Verification" (VER-05) with the level the supplier applies for.
 */
export function StepFactoryTeam({
  data,
  workspaceKey,
  ownerName,
  ownerEmail,
  onData,
  onComplete,
  onFailure,
  onBack,
}: Omit<StepProps, "onSaved"> & {
  data: SupplierOnboarding;
  workspaceKey: string | null;
  ownerName: string;
  ownerEmail: string;
  onData: (next: SupplierOnboarding) => void;
  onComplete: (r: CompletionResult) => void;
  onBack: () => void;
}) {
  const c = data.company;
  const docs = useResource(getVerification);
  const [consents, setConsents] = useState<Record<ConsentKey, boolean>>({
    agreement: false,
    prohibited: false,
    data: false,
  });
  const [consentTried, setConsentTried] = useState(false);
  const [level, setLevel] = useState<RequestableLevel>(
    c.legal.erc?.number ? "verified_exporter" : "verified",
  );
  const [busy, setBusy] = useState<"submit" | "finish" | null>(null);
  const consentRef = useRef<HTMLButtonElement>(null);

  const form = useForm<Key>(
    {
      "factory.factoryAreaSqft": c.factory.factoryAreaSqft?.toString() ?? "",
      "factory.productionLines": c.factory.productionLines?.toString() ?? "",
      "factory.monthlyCapacity.quantity": c.factory.monthlyCapacity?.quantity.toString() ?? "",
      "factory.monthlyCapacity.unit": c.factory.monthlyCapacity?.unit ?? "",
      "factory.machinery": c.factory.machinery ?? "",
      "factory.qcProcess": c.factory.qcProcess ?? "",
      certifications: c.certifications.map((x) => x.name).join(", "),
    },
    {
      "factory.factoryAreaSqft": wholeNumber("floor area"),
      "factory.productionLines": wholeNumber("number of production lines"),
      "factory.monthlyCapacity.quantity": wholeNumber("monthly capacity"),
      "factory.monthlyCapacity.unit": (v, all) =>
        all["factory.monthlyCapacity.quantity"].trim() && !v
          ? "Choose the unit for the monthly capacity."
          : null,
      "factory.machinery": max(2000),
      "factory.qcProcess": max(2000),
      certifications: (v) =>
        v
          .split(",")
          .map((s) => s.trim())
          .some((s) => s.length > 80)
          ? "Keep each certification name under 80 characters."
          : null,
    },
  );
  const { dialogProps, requestLeave } = useUnsavedChangesGuard(form.dirty && busy === null);

  const allConsented = CONSENTS.every((x) => consents[x.key]);
  // B-39 (FF_PRODUCT_LIFECYCLE_EXT): registration needs at least `minimum` factory photos; SONB-04 enforces it.
  const minPhotos = data.factoryPhotos?.minimum ?? 0;
  const photoCount =
    docs.res.state === "ready"
      ? docs.res.data.documents.filter(
          (d) =>
            d.kind === "factory_evidence" &&
            d.contentType.startsWith("image/") &&
            d.status !== "rejected" &&
            d.status !== "not_uploaded",
        ).length
      : (data.factoryPhotos?.uploaded ?? 0);
  const photosShort = minPhotos > 0 && photoCount < minPhotos;
  const [photosTried, setPhotosTried] = useState(false);
  const photosRef = useRef<HTMLElement>(null);
  const photosError = photosTried && photosShort ? `Upload at least ${minPhotos} factory photos (${photoCount} uploaded).` : null;
  const toast = useToast();
  const photos =
    docs.res.state === "ready"
      ? docs.res.data.documents.filter(
          (d) => d.kind === "factory_evidence" && d.contentType.startsWith("image/") && d.status !== "rejected",
        )
      : [];
  /** Each photo is its own `factory_evidence` document (UPL-01/02, then VER-02), so several can be added. */
  const uploadPhoto = async (file: File, ctx: Parameters<typeof uploadFile>[2]) => {
    const uploadId = await uploadFile(file, "verification_document", ctx, workspaceKey);
    const r = await addDocument({ kind: "factory_evidence", uploadId });
    if (!r.ok) throw new UploadError(describeFailure(r), r);
    toast.toast({ tone: "success", title: "Factory photo uploaded" });
    void docs.reload({ quiet: true });
    return { id: r.data.id };
  };

  const run = async (submit: boolean) => {
    setConsentTried(true);
    setPhotosTried(true);
    const fieldsOk = form.validate(Object.keys(LABELS) as Key[]);
    if (!fieldsOk) return;
    if (photosShort) {
      deferFocus(() => photosRef.current);
      return;
    }
    if (!allConsented) {
      deferFocus(() => consentRef.current);
      return;
    }
    setBusy(submit ? "submit" : "finish");
    const v = form.values;
    const qty = v["factory.monthlyCapacity.quantity"].trim();
    const certs = [
      ...new Set(
        v.certifications
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    ];
    const factory = {
      ...(v["factory.factoryAreaSqft"].trim()
        ? { factoryAreaSqft: num(v["factory.factoryAreaSqft"]) }
        : {}),
      ...(v["factory.productionLines"].trim()
        ? { productionLines: num(v["factory.productionLines"]) }
        : {}),
      ...(qty
        ? { monthlyCapacity: { quantity: num(qty), unit: v["factory.monthlyCapacity.unit"] } }
        : {}),
      ...(v["factory.machinery"].trim() ? { machinery: v["factory.machinery"].trim() } : {}),
      ...(v["factory.qcProcess"].trim() ? { qcProcess: v["factory.qcProcess"].trim() } : {}),
    };
    const saved = await saveOnboardingStep({
      step: "factory_team",
      version: c.version,
      data: { factory, certifications: certs.map((name) => ({ name })) },
    });
    if (!saved.ok) {
      setBusy(null);
      if (
        saved.status === 422 &&
        saved.issues.length &&
        form.setServerErrors(issuesByPath(saved.issues, "data.")) > 0
      )
        return;
      onFailure(saved);
      return;
    }
    onData(saved.data);
    const done = await completeOnboarding();
    if (!done.ok) {
      setBusy(null);
      onFailure(done);
      return;
    }
    if (!submit) {
      onComplete({ onboarding: done.data, submitted: null, submitFailure: null });
      return;
    }
    const sub = await submitVerification({ levelRequested: level });
    onComplete({
      onboarding: done.data,
      submitted: sub.ok ? sub.data : null,
      submitFailure: sub.ok ? null : sub,
    });
  };

  const submitForm = (e: FormEvent) => {
    e.preventDefault();
    void run(true);
  };
  const field = (k: Key) => form.input(k);

  return (
    <form
      {...form.formProps}
      noValidate
      onSubmit={submitForm}
      className="flex flex-col gap-6"
      data-testid="step-factory-team"
    >
      <ErrorSummary
        items={[
          ...form.summary(LABELS),
          ...(photosError
            ? [{ key: "factory-photos", label: "Factory photos", focus: () => photosRef.current?.focus() }]
            : []),
          ...(consentTried && !allConsented
            ? [
                {
                  key: "consents",
                  label: "Terms and consents",
                  focus: () => consentRef.current?.focus(),
                },
              ]
            : []),
        ]}
      />
      <fieldset className="grid grid-cols-1 gap-5 md:grid-cols-2">
        <legend className="t-h3 mb-4 text-ink">Factory</legend>
        <FormField
          label="Floor area (sq ft)"
          optional
          error={form.error("factory.factoryAreaSqft")}
        >
          <Input
            inputMode="numeric"
            placeholder="e.g. 85,000"
            {...field("factory.factoryAreaSqft")}
          />
        </FormField>
        <FormField
          label="Production lines"
          optional
          hint="Lines, looms or machines in use"
          error={form.error("factory.productionLines")}
        >
          <Input inputMode="numeric" {...field("factory.productionLines")} />
        </FormField>
        <FormField
          label="Monthly capacity"
          optional
          error={form.error("factory.monthlyCapacity.quantity")}
        >
          <Input
            inputMode="numeric"
            placeholder="e.g. 60,000"
            {...field("factory.monthlyCapacity.quantity")}
          />
        </FormField>
        <FormField
          label="Capacity unit"
          optional
          error={form.error("factory.monthlyCapacity.unit")}
        >
          <Select
            name="factory.monthlyCapacity.unit"
            placeholder="Choose a unit"
            options={CAPACITY_UNITS.map((u) => ({
              value: u,
              label: u[0]!.toUpperCase() + u.slice(1),
            }))}
            value={form.values["factory.monthlyCapacity.unit"] || undefined}
            onValueChange={(v) => {
              form.set("factory.monthlyCapacity.unit", v);
              form.blur("factory.monthlyCapacity.unit");
            }}
          />
        </FormField>
        <FormField
          label="Certifications held"
          optional
          hint="Separate with commas, e.g. ISO 9001:2015, OEKO-TEX Standard 100"
          error={form.error("certifications")}
          className="md:col-span-2"
        >
          <Input {...field("certifications")} />
        </FormField>
        <FormField label="Main machinery" optional error={form.error("factory.machinery")}>
          <Textarea rows={3} {...field("factory.machinery")} />
        </FormField>
        <FormField label="Quality control process" optional error={form.error("factory.qcProcess")}>
          <Textarea rows={3} {...field("factory.qcProcess")} />
        </FormField>
      </fieldset>

      <section
        ref={photosRef}
        tabIndex={-1}
        aria-labelledby="factory-docs-heading"
        className="flex flex-col gap-3 outline-none"
        data-testid="registration-factory-photos"
      >
        <div>
          <h3 id="factory-docs-heading" className="t-h3 text-ink">
            {minPhotos > 0 ? `Factory photos (min. ${minPhotos})` : "Factory photos"}
          </h3>
          <p className="t-body text-ink-muted">
            {minPhotos > 0
              ? `Upload at least ${minPhotos} photos of the production floor (JPG, PNG or WebP up to 10 MB each).`
              : "Photos of the production floor, or a factory lease or ownership document. JPG, PNG or WebP up to 10 MB, or a PDF up to 20 MB."}
          </p>
          {minPhotos > 0 ? (
            <p
              className={photosError ? "t-small mt-1 text-error-strong" : "t-small mt-1 text-ink-muted"}
              data-testid="registration-factory-photo-count"
              aria-live="polite"
            >
              {photosError ?? `${photoCount} of ${minPhotos} photos uploaded`}
            </p>
          ) : null}
        </div>
        {minPhotos > 0 ? (
          <div className="flex flex-col gap-3" data-testid="registration-factory-photo-list">
            {photos.length ? (
              <AssetList
                assets={photos.map((d) => ({
                  id: d.id,
                  name: d.fileName,
                  mime: d.contentType,
                  sizeBytes: d.sizeBytes,
                  url: d.contentUrl,
                }))}
              />
            ) : null}
            <FileUpload
              label="Add factory photos"
              multiple
              maxFiles={12}
              rules={[IMAGE_RULE]}
              onUpload={uploadPhoto}
              listTestId="registration-factory-photo-uploads"
            />
            {docs.res.state === "error" ? (
              <p className="t-small text-error-strong">{describeFailure(docs.res.failure, "load")}</p>
            ) : null}
          </div>
        ) : (
          <VerificationDocuments
            testId="registration-factory-documents"
            label="Factory evidence"
            verification={docs.res.state === "ready" ? docs.res.data : null}
            rows={[{ kind: "factory_evidence", required: true }]}
            canWrite
            workspaceKey={workspaceKey}
            onChanged={() => void docs.reload({ quiet: true })}
            loading={docs.res.state === "loading"}
            {...(docs.res.state === "error"
              ? {
                  error: describeFailure(docs.res.failure, "load"),
                  onRetry: () => void docs.reload(),
                }
              : {})}
            showSummary={false}
          />
        )}
      </section>

      <section aria-labelledby="team-heading" className="flex flex-col gap-3">
        <div>
          <h3 id="team-heading" className="t-h3 text-ink">
            Team
          </h3>
          <p className="t-body text-ink-muted">
            Invite colleagues now or later. They get an email to join with the role you choose.
          </p>
        </div>
        <TeamPanel ownerName={ownerName} ownerEmail={ownerEmail} />
      </section>

      <fieldset className="flex flex-col gap-3">
        <legend className="t-h3 mb-3 text-ink">Verification level</legend>
        <RadioGroup
          aria-label="Verification level to apply for"
          name="levelRequested"
          value={level}
          onValueChange={(v) => setLevel(v as RequestableLevel)}
          options={LEVELS.map((l) => ({
            value: l,
            label: levelLabel(l),
            hint: `Needs: ${requiredDocumentKinds(l).map(docLabel).join(", ")}`,
          }))}
        />
      </fieldset>

      <fieldset className="flex flex-col gap-3" data-testid="registration-consents">
        <legend className="t-h3 mb-3 text-ink">Terms</legend>
        {CONSENTS.map((x, i) => (
          <Checkbox
            key={x.key}
            {...(i === CONSENTS.findIndex((y) => !consents[y.key]) ? { ref: consentRef } : {})}
            label={x.label}
            checked={consents[x.key]}
            onCheckedChange={(v) => setConsents((prev) => ({ ...prev, [x.key]: v === true }))}
            required
            {...(consentTried && !consents[x.key] ? { error: x.error } : {})}
          />
        ))}
      </fieldset>

      <div className="flex flex-col-reverse gap-3 md:flex-row md:items-center md:justify-between">
        <Button
          variant="outline"
          size="lg"
          iconLeft={<ChevronLeft aria-hidden="true" size={18} />}
          onClick={() => requestLeave(onBack)}
          disabled={busy !== null}
          data-testid="registration-back"
        >
          Back
        </Button>
        <div className="flex flex-col-reverse gap-3 md:flex-row">
          <Button
            variant="ghost"
            size="lg"
            loading={busy === "finish"}
            disabled={busy !== null}
            onClick={() => void run(false)}
            data-testid="registration-finish-later"
          >
            Finish and Submit Later
          </Button>
          <SubmitButton
            variant="primary"
            size="lg"
            loading={busy === "submit"}
            disabled={busy !== null}
            iconLeft={<Send aria-hidden="true" size={18} />}
            data-testid="registration-submit"
          >
            Submit for Verification
          </SubmitButton>
        </div>
      </div>
      <UnsavedChangesDialog {...dialogProps} formName="Factory & team" />
    </form>
  );
}
