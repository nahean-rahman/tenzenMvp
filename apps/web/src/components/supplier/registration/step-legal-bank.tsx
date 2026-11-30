"use client";
import { ArrowRight, ChevronLeft, ShieldCheck } from "lucide-react";
import { useState, type FormEvent } from "react";
import { bankAccountInputSchema } from "@tenzen/shared";
import {
  Button,
  Card,
  DatePicker,
  FormField,
  InlineAlert,
  Input,
  UnsavedChangesDialog,
  useUnsavedChangesGuard,
} from "@tenzen/ui";
import { ErrorSummary } from "@/components/auth/error-summary";
import { SubmitButton } from "@/components/auth/submit-button";
import { useForm } from "@/components/auth/use-form";
import {
  describeFailure,
  getVerification,
  issuesByPath,
  saveOnboardingStep,
  type SupplierOnboarding,
} from "../api";
import { VerificationDocuments } from "../documents";
import { useResource } from "../states";
import type { StepProps } from "./wizard";

type Key =
  | "legal.tradeLicense.number"
  | "legal.tradeLicense.issuingAuthority"
  | "legal.tradeLicense.expiresAt"
  | "legal.tinBin"
  | "legal.registrationNumber"
  | "legal.erc.number"
  | "legal.erc.expiresAt"
  | "legal.irc.number"
  | "bankAccount.accountName"
  | "bankAccount.bankName"
  | "bankAccount.branchName"
  | "bankAccount.accountNumber"
  | "bankAccount.swiftCode"
  | "bankAccount.routingNumber";

const LABELS: Record<Key, string> = {
  "legal.tradeLicense.number": "Trade License number",
  "legal.tradeLicense.issuingAuthority": "Issuing authority",
  "legal.tradeLicense.expiresAt": "Trade License expiry",
  "legal.tinBin": "TIN / BIN",
  "legal.registrationNumber": "Company registration number",
  "legal.erc.number": "ERC number",
  "legal.erc.expiresAt": "ERC expiry",
  "legal.irc.number": "IRC number",
  "bankAccount.accountName": "Account name",
  "bankAccount.bankName": "Bank",
  "bankAccount.branchName": "Branch",
  "bankAccount.accountNumber": "Account number",
  "bankAccount.swiftCode": "SWIFT code",
  "bankAccount.routingNumber": "Routing number",
};
const BANK_KEYS = Object.keys(LABELS).filter((k) => k.startsWith("bankAccount.")) as Key[];

// B-41 default (applied, no flag): licence / registration numbers 3–50 characters of letters, digits, spaces, / and -.
const LICENCE_RE = /^[A-Za-z0-9 /-]{3,50}$/;
const licence = (what: string, required: boolean) => (v: string) => {
  const t = v.trim();
  if (!t) return required ? `Enter the ${what}.` : null;
  return LICENCE_RE.test(t) ? null : `Use 3 to 50 letters, digits, spaces, / or -.`;
};
const today = () => new Date().toISOString().slice(0, 10);
const notPast = (v: string) =>
  !v || v >= today() ? null : "This date has passed. Enter the current expiry date.";
const max = (n: number) => (v: string) =>
  v.trim().length > n ? `Use at most ${n} characters.` : null;
const BANK = bankAccountInputSchema.shape;
const compactAcct = (v: string) => v.replace(/\s+/g, "").toUpperCase();

/** WF-032 Step 2: legal registration (SONB-03 `legal_bank`), documents (VER-02/03) and the bank account (D-25 J4). */
export function StepLegalBank({
  data,
  canManageBank,
  workspaceKey,
  onSaved,
  onFailure,
  onBack,
}: StepProps & {
  data: SupplierOnboarding;
  canManageBank: boolean;
  workspaceKey: string | null;
  onBack: () => void;
}) {
  const c = data.company;
  const bank = data.bankAccount;
  const [editBank, setEditBank] = useState(!bank);
  const [busy, setBusy] = useState(false);
  const docs = useResource(getVerification);

  const bankFilled = (v: Record<Key, string>) => BANK_KEYS.some((k) => v[k].trim() !== "");
  const bankRequired =
    (what: string, check?: (v: string) => string | null) =>
    (v: string, all: Record<Key, string>) => {
      if (!editBank || !bankFilled(all)) return null;
      if (!v.trim()) return `Enter the ${what}.`;
      return check ? check(v) : null;
    };

  const form = useForm<Key>(
    {
      "legal.tradeLicense.number": c.legal.tradeLicense?.number ?? "",
      "legal.tradeLicense.issuingAuthority": c.legal.tradeLicense?.issuingAuthority ?? "",
      "legal.tradeLicense.expiresAt": c.legal.tradeLicense?.expiresAt ?? "",
      "legal.tinBin": c.legal.tinBin ?? "",
      "legal.registrationNumber": c.legal.registrationNumber ?? "",
      "legal.erc.number": c.legal.erc?.number ?? "",
      "legal.erc.expiresAt": c.legal.erc?.expiresAt ?? "",
      "legal.irc.number": c.legal.irc?.number ?? "",
      "bankAccount.accountName": "",
      "bankAccount.bankName": "",
      "bankAccount.branchName": "",
      "bankAccount.accountNumber": "",
      "bankAccount.swiftCode": "",
      "bankAccount.routingNumber": "",
    },
    {
      "legal.tradeLicense.number": licence("Trade License number", true),
      "legal.tradeLicense.issuingAuthority": max(160),
      "legal.tradeLicense.expiresAt": notPast,
      "legal.tinBin": (v) => (!v.trim() ? "Enter the TIN or BIN." : max(30)(v)),
      "legal.registrationNumber": licence("registration number", false),
      "legal.erc.number": licence("ERC number", false),
      "legal.erc.expiresAt": (v, all) =>
        v && !all["legal.erc.number"].trim()
          ? "Enter the ERC number for this expiry date."
          : notPast(v),
      "legal.irc.number": licence("IRC number", false),
      "bankAccount.accountName": bankRequired("account name", (v) =>
        BANK.accountName.safeParse(v).success ? null : "Use 2 to 160 characters.",
      ),
      "bankAccount.bankName": bankRequired("bank name", max(160)),
      "bankAccount.branchName": bankRequired("branch", max(160)),
      "bankAccount.accountNumber": bankRequired("account number", (v) =>
        BANK.accountNumber.safeParse(compactAcct(v)).success
          ? null
          : "Use 6 to 34 digits, capital letters or hyphens.",
      ),
      "bankAccount.swiftCode": (v, all) =>
        !editBank ||
        !bankFilled(all) ||
        !v.trim() ||
        BANK.swiftCode.safeParse(compactAcct(v)).success
          ? null
          : "Use the 8- or 11-character SWIFT code, e.g. TTBLBDDH.",
      "bankAccount.routingNumber": (v, all) =>
        !editBank || !bankFilled(all) || !v.trim() || BANK.routingNumber.safeParse(v.trim()).success
          ? null
          : "Use the 9-digit routing number.",
    },
  );
  const { dialogProps, requestLeave } = useUnsavedChangesGuard(form.dirty && !busy);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!form.validate(Object.keys(LABELS) as Key[])) return;
    const v = form.values;
    const opt = (s: string) => (s.trim() ? s.trim() : undefined);
    const lic = (num: Key, auth: Key | null, exp: Key | null) => {
      const n = opt(v[num]);
      if (!n) return undefined;
      return {
        number: n,
        ...(auth && opt(v[auth]) ? { issuingAuthority: opt(v[auth])! } : {}),
        ...(exp && v[exp] ? { expiresAt: v[exp] } : {}),
      };
    };
    const tl = lic(
      "legal.tradeLicense.number",
      "legal.tradeLicense.issuingAuthority",
      "legal.tradeLicense.expiresAt",
    );
    const erc = lic("legal.erc.number", null, "legal.erc.expiresAt");
    const irc = lic("legal.irc.number", null, null);
    const legal = {
      ...(tl ? { tradeLicense: tl } : {}),
      ...(erc ? { erc } : {}),
      ...(irc ? { irc } : {}),
      ...(opt(v["legal.tinBin"]) ? { tinBin: opt(v["legal.tinBin"])! } : {}),
      ...(opt(v["legal.registrationNumber"])
        ? { registrationNumber: opt(v["legal.registrationNumber"])! }
        : {}),
    };
    const bankAccount =
      canManageBank && editBank && bankFilled(v)
        ? {
            accountName: v["bankAccount.accountName"].trim(),
            bankName: v["bankAccount.bankName"].trim(),
            branchName: v["bankAccount.branchName"].trim(),
            accountNumber: compactAcct(v["bankAccount.accountNumber"]),
            ...(opt(v["bankAccount.swiftCode"])
              ? { swiftCode: compactAcct(v["bankAccount.swiftCode"]) }
              : {}),
            ...(opt(v["bankAccount.routingNumber"])
              ? { routingNumber: v["bankAccount.routingNumber"].trim() }
              : {}),
          }
        : undefined;
    setBusy(true);
    const r = await saveOnboardingStep({
      step: "legal_bank",
      version: c.version,
      data: { legal, ...(bankAccount ? { bankAccount } : {}) },
    });
    setBusy(false);
    if (r.ok) {
      onSaved(r.data, "continue");
      return;
    }
    if (
      r.status === 422 &&
      r.issues.length &&
      form.setServerErrors(issuesByPath(r.issues, "data.")) > 0
    )
      return;
    onFailure(r);
  };

  const field = (k: Key) => form.input(k);
  const date = (k: Key) => ({
    name: k,
    value: form.values[k],
    onValueChange: (iso: string) => form.set(k, iso),
    onBlur: () => form.blur(k),
    min: today(),
  });

  return (
    <form
      {...form.formProps}
      noValidate
      onSubmit={submit}
      className="flex flex-col gap-6"
      data-testid="step-legal-bank"
    >
      <ErrorSummary items={form.summary(LABELS)} />
      <fieldset className="grid grid-cols-1 gap-5 md:grid-cols-2">
        <legend className="t-h3 mb-4 text-ink">Legal details</legend>
        <FormField
          label="Trade License number"
          error={form.error("legal.tradeLicense.number")}
          required
        >
          <Input autoComplete="off" {...field("legal.tradeLicense.number")} />
        </FormField>
        <FormField
          label="Trade License expiry"
          optional
          error={form.error("legal.tradeLicense.expiresAt")}
        >
          <DatePicker {...date("legal.tradeLicense.expiresAt")} />
        </FormField>
        <FormField
          label="Issuing authority"
          optional
          hint="e.g. Khulna City Corporation"
          error={form.error("legal.tradeLicense.issuingAuthority")}
        >
          <Input {...field("legal.tradeLicense.issuingAuthority")} />
        </FormField>
        <FormField
          label="TIN / BIN"
          hint="Tax or VAT registration number"
          error={form.error("legal.tinBin")}
          required
        >
          <Input autoComplete="off" {...field("legal.tinBin")} />
        </FormField>
        <FormField
          label="Company registration number"
          optional
          hint="RJSC number, if registered"
          error={form.error("legal.registrationNumber")}
        >
          <Input autoComplete="off" {...field("legal.registrationNumber")} />
        </FormField>
        <FormField
          label="ERC number"
          optional
          hint="Required for Verified Exporter (ERC)"
          error={form.error("legal.erc.number")}
        >
          <Input autoComplete="off" {...field("legal.erc.number")} />
        </FormField>
        <FormField label="ERC expiry" optional error={form.error("legal.erc.expiresAt")}>
          <DatePicker {...date("legal.erc.expiresAt")} />
        </FormField>
        <FormField
          label="IRC number"
          optional
          hint="e.g. IRC 26 0112"
          error={form.error("legal.irc.number")}
        >
          <Input autoComplete="off" {...field("legal.irc.number")} />
        </FormField>
      </fieldset>

      <section aria-labelledby="legal-docs-heading" className="flex flex-col gap-3">
        <div>
          <h3 id="legal-docs-heading" className="t-h3 text-ink">
            Documents
          </h3>
          <p className="t-body text-ink-muted">
            Upload now or later from the Verification Center. Each file is saved as soon as it
            uploads.
          </p>
        </div>
        <VerificationDocuments
          testId="registration-legal-documents"
          label="Legal documents"
          verification={docs.res.state === "ready" ? docs.res.data : null}
          rows={[
            { kind: "trade_license", required: true },
            { kind: "tin_bin", required: true },
            {
              kind: "ownership",
              required: true,
              description: "e.g. partnership deed or memorandum of association",
            },
            { kind: "erc", required: false, description: "Required for Verified Exporter (ERC)" },
            { kind: "irc", required: false },
          ]}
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
      </section>

      {canManageBank ? (
        <fieldset className="flex flex-col gap-4">
          <legend className="t-h3 mb-4 text-ink">Bank details</legend>
          {bank && !editBank ? (
            <Card
              tone="cool"
              className="flex flex-wrap items-center justify-between gap-3"
              data-testid="bank-saved"
            >
              <div className="min-w-0">
                <p className="t-body-strong text-ink">
                  {bank.bankName}, {bank.branchName}
                </p>
                <p className="t-body text-ink-muted">
                  {bank.accountName} · account ending{" "}
                  <span className="t-mono-id text-ink">•••• {bank.last4}</span>
                </p>
              </div>
              <Button
                variant="outline"
                onClick={() => setEditBank(true)}
                data-testid="bank-replace"
              >
                Replace Bank Account
              </Button>
            </Card>
          ) : (
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2" data-testid="bank-form">
              <p className="t-body text-ink-muted md:col-span-2">
                Optional now. Settlements need a bank account in the company&apos;s name.
              </p>
              <FormField label="Account name" error={form.error("bankAccount.accountName")}>
                <Input autoComplete="off" {...field("bankAccount.accountName")} />
              </FormField>
              <FormField label="Bank" error={form.error("bankAccount.bankName")}>
                <Input
                  autoComplete="off"
                  placeholder="e.g. Trust Bank PLC"
                  {...field("bankAccount.bankName")}
                />
              </FormField>
              <FormField label="Branch" error={form.error("bankAccount.branchName")}>
                <Input autoComplete="off" {...field("bankAccount.branchName")} />
              </FormField>
              <FormField label="Account number" error={form.error("bankAccount.accountNumber")}>
                <Input
                  inputMode="numeric"
                  autoComplete="off"
                  {...field("bankAccount.accountNumber")}
                />
              </FormField>
              <FormField label="SWIFT code" optional error={form.error("bankAccount.swiftCode")}>
                <Input
                  autoCapitalize="characters"
                  autoComplete="off"
                  {...field("bankAccount.swiftCode")}
                />
              </FormField>
              <FormField
                label="Routing number"
                optional
                error={form.error("bankAccount.routingNumber")}
              >
                <Input
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={9}
                  {...field("bankAccount.routingNumber")}
                />
              </FormField>
              {bank ? (
                <div className="md:col-span-2">
                  <Button variant="ghost" onClick={() => setEditBank(false)}>
                    Keep the Saved Account
                  </Button>
                </div>
              ) : null}
            </div>
          )}
          <InlineAlert tone="info">
            <span className="inline-flex items-start gap-2">
              <ShieldCheck aria-hidden="true" size={18} className="mt-0.5 shrink-0" />
              Bank details are stored encrypted. Only your company Owner and Finance team can see
              them, and only the last 4 digits are shown.
            </span>
          </InlineAlert>
        </fieldset>
      ) : null}

      <div className="flex flex-col-reverse gap-3 md:flex-row md:justify-between">
        <Button
          variant="outline"
          size="lg"
          iconLeft={<ChevronLeft aria-hidden="true" size={18} />}
          onClick={() => requestLeave(onBack)}
          data-testid="registration-back"
        >
          Back
        </Button>
        <SubmitButton
          variant="primary"
          size="lg"
          loading={busy}
          iconRight={<ArrowRight aria-hidden="true" size={18} />}
          data-testid="registration-continue"
        >
          Continue
        </SubmitButton>
      </div>
      <UnsavedChangesDialog {...dialogProps} formName="Legal & bank details" />
    </form>
  );
}
