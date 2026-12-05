"use client";
// WF-014 / WF-015 RFQ create (`/buyer/rfqs/new`; spec 04 §9, CTO D1 in docs/reviews/M3/scope.md): one four-step
// stepper (Product · Quantity & price · Delivery & shipping · Payment & visibility; WF-014 draws steps 1–2, WF-015
// steps 3–4) with the live summary rail, then a read-only Preview with edit links, Submit RFQ (RFQ-03) and the
// confirmation. Drafts autosave every 10 s and on blur (BR-GEN-13, RFQ-01/02 with ADR-005 versions; a 409
// stale_version offers reload or keep-my-changes). `?draft=RFQ-…` reopens a draft (also the INQ-08 "Convert to RFQ"
// prefill), `?supplier=SUP-…` pre-selects an invite (WF-009 "Request Custom RFQ", BR-RFQ-03), `?category=<slug>` and
// `?q=` carry the M2 "Post RFQ" context; `?quantity=` / `?destination=` the home RFQ band's fields. Heavy islands (rich text, uploads, invite search) load lazily (C2).
import { deferFocus } from "@tenzen/ui/focus";
import {
  ArrowLeft,
  ArrowRight,
  CircleCheck,
  Eye,
  FileText,
  Package,
  Send,
  Truck,
  Wallet,
} from "lucide-react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CURRENCIES, type Currency } from "@tenzen/shared";
import {
  Breadcrumbs,
  Button,
  Card,
  Checkbox,
  Chip,
  Combobox,
  ConflictBanner,
  DatePicker,
  Dialog,
  EmptyState,
  ErrorState,
  FieldDiff,
  FieldDiffList,
  FormField,
  InlineAlert,
  Input,
  LoadingRegion,
  MoneyField,
  PermissionDenied,
  QuietFieldErrors,
  RadioGroup,
  Select,
  Skeleton,
  SkeletonCard,
  StepPreview,
  Stepper,
  SummaryRail,
  Textarea,
  UnsavedChangesDialog,
  formatClock,
  richTextToPlain,
  useToast,
  useUnsavedChangesGuard,
  type ComboboxOption,
} from "@tenzen/ui";
import Link from "@/components/link";
import { SaveAnnouncer } from "@/components/save-announcer";
import { SessionExpired } from "@/components/supplier/states";
import {
  describeFailure,
  getCategoryTree,
  getRfq,
  getSupplier,
  publishRfq,
  type ApiFailure,
  type CategoryNode,
  type FieldIssue,
  type Rfq,
} from "./api";
import {
  PREVIEW_STEP,
  RFQ_STEPS,
  UNIT_SELECT_OPTIONS,
  frequencyOptions,
  incotermOptions,
  paymentOptions,
  shippingOptions,
  visibilityOptions,
  type StepIndex,
} from "./labels";
import {
  FIELD_LABELS,
  FIELD_STEP,
  changedFields,
  dateText,
  emptyValues,
  estimatedTotalText,
  fieldError,
  fieldOfIssuePath,
  optionLabel,
  quantityText,
  requiredError,
  stepErrors,
  targetText,
  todayUtc,
  valuesFromRfq,
  type Errors,
  type FieldKey,
  type FormValues,
} from "./rfq-model";
import { useRfqDraft } from "./use-rfq-draft";

// ---- Lazy islands (carry-over C2) -------------------------------------------------------------------------------
const islandSkeleton = (label: string, h = "h-40") =>
  function IslandLoading() {
    return (
      <LoadingRegion label={label}>
        <Skeleton className={`${h} w-full`} />
      </LoadingRegion>
    );
  };
const DescriptionEditor = dynamic(() => import("./description-editor"), {
  ssr: false,
  loading: islandSkeleton("Loading the editor"),
});
const AttachmentsField = dynamic(() => import("./attachments-field"), {
  ssr: false,
  loading: islandSkeleton("Loading attachments", "h-24"),
});
const InvitePicker = dynamic(() => import("./invite-picker"), {
  ssr: false,
  loading: islandSkeleton("Loading the supplier search", "h-24"),
});

export interface RfqCreatePrefill {
  /** `?supplier=SUP-…` (WF-009 Request Custom RFQ). */
  supplierId: string | null;
  /** `?category=<slug>` (M2 category "Post RFQ"). */
  categorySlug: string | null;
  /** `?q=` (M2 filtered-empty "Post RFQ", the home RFQ band's Product). */
  title: string | null;
  /** `?quantity=` (home RFQ band), already validated by prefillQuantity. */
  quantity?: string | null;
  /** `?destination=` (home RFQ band) resolved to an ISO country code by prefillCountry. */
  destinationCountry?: string | null;
}

type Loaded = {
  categories: CategoryNode[];
  rfq: Rfq | null;
  values: FormValues;
  supplierMissing: boolean;
};

type LoadState =
  | { state: "loading" }
  | { state: "ready"; data: Loaded }
  | { state: "error"; failure: ApiFailure }
  | { state: "not_found" }
  | { state: "not_draft"; rfq: Rfq };

function flatten(
  nodes: readonly CategoryNode[],
  prefix = "",
): (ComboboxOption & { slug: string })[] {
  return nodes.flatMap((n) => {
    const label = prefix ? `${prefix} › ${n.name}` : n.name;
    return [{ value: n.id, label, slug: n.slug }, ...flatten(n.children ?? [], label)];
  });
}

const PAGE_PATH = "/buyer/rfqs/new";

/** Loads CAT-01, the draft (RFQ-05) or the pre-selected supplier (CATL-06), then renders the wizard. */
export function RfqCreateScreen({
  draftId,
  prefill,
  defaultCurrency,
  workspaceKey,
  initialStep,
  readOnly,
  countries,
}: {
  draftId: string | null;
  prefill: RfqCreatePrefill;
  /** ISO 3166-1 options rendered on the server (lib/countries.ts). */
  countries: readonly ComboboxOption[];
  defaultCurrency: Currency;
  workspaceKey: string | null;
  initialStep: number;
  readOnly: boolean;
}) {
  const [load, setLoad] = useState<LoadState>({ state: "loading" });
  const [epoch, setEpoch] = useState(0);

  useEffect(() => {
    let live = true;
    void (async () => {
      const [cats, draft, supplier] = await Promise.all([
        getCategoryTree(),
        draftId ? getRfq(draftId) : Promise.resolve(null),
        !draftId && prefill.supplierId ? getSupplier(prefill.supplierId) : Promise.resolve(null),
      ]);
      if (!live) return;
      if (!cats.ok) return setLoad({ state: "error", failure: cats });
      if (draft && !draft.ok) {
        return setLoad(
          draft.status === 404 ? { state: "not_found" } : { state: "error", failure: draft },
        );
      }
      if (draft?.ok && draft.data.status !== "draft")
        return setLoad({ state: "not_draft", rfq: draft.data });
      const categories = cats.data.items;
      let values = draft?.ok ? valuesFromRfq(draft.data) : emptyValues(defaultCurrency);
      if (!draft) {
        if (prefill.title) values = { ...values, title: prefill.title.slice(0, 200) };
        if (prefill.quantity) values = { ...values, quantity: prefill.quantity };
        if (prefill.destinationCountry)
          values = { ...values, destinationCountry: prefill.destinationCountry };
        if (prefill.categorySlug) {
          const c = flatten(categories).find((o) => o.slug === prefill.categorySlug);
          if (c) values = { ...values, categoryId: c.value };
        }
        // WF-009 "Request Custom RFQ": that supplier under "Invite specific suppliers"; the buyer may change both.
        if (supplier?.ok) {
          const s = supplier.data;
          values = {
            ...values,
            visibility: "invited",
            invited: [{ id: s.id, name: s.name, verificationLevel: s.verificationLevel }],
          };
        }
      }
      setLoad({
        state: "ready",
        data: {
          categories,
          rfq: draft?.ok ? draft.data : null,
          values,
          supplierMissing: !!supplier && !supplier.ok,
        },
      });
    })();
    return () => {
      live = false;
    };
  }, [
    draftId,
    prefill.supplierId,
    prefill.categorySlug,
    prefill.title,
    prefill.quantity,
    prefill.destinationCountry,
    defaultCurrency,
    epoch,
  ]);

  if (readOnly) {
    return (
      <Frame>
        <div data-testid="permission-denied">
          <PermissionDenied
            headingLevel={1}
            resource="creating RFQs"
            hint="View-as sessions are read-only, so nothing can be saved or submitted."
            exit={{ href: "/buyer", label: "Go to Buyer Dashboard" }}
          />
        </div>
      </Frame>
    );
  }
  if (load.state === "loading") {
    return (
      <Frame>
        <LoadingRegion label="Loading the RFQ form" className="flex flex-col gap-6">
          <div aria-hidden="true" className="flex flex-col gap-2">
            <Skeleton className="h-8 w-56 max-w-full" />
            <Skeleton className="h-4 w-96 max-w-full" />
          </div>
          <Skeleton className="h-12 w-full" />
          <div className="grid gap-6 @3xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <SkeletonCard />
            <SkeletonCard />
          </div>
        </LoadingRegion>
      </Frame>
    );
  }
  if (load.state === "error") {
    const f = load.failure;
    if (f.status === 401) return <SessionExpired next={currentHref()} />;
    if (f.status === 403 && f.reason !== "session_idle_timeout") {
      return (
        <Frame>
          <div data-testid="permission-denied">
            <PermissionDenied
              headingLevel={1}
              resource="this RFQ"
              hint="Your role in this company doesn't include it. Ask your company Owner for access."
              exit={{ href: "/buyer", label: "Go to Buyer Dashboard" }}
            />
          </div>
        </Frame>
      );
    }
    return (
      <Frame>
        <div data-testid="load-error">
          <ErrorState
            headingLevel={1}
            title="We couldn't load the RFQ form"
            message={describeFailure(f, "load")}
            {...(f.requestId ? { errorRef: f.requestId } : {})}
            onRetry={() => {
              setLoad({ state: "loading" });
              setEpoch((e) => e + 1);
            }}
            supportHref="/help"
          />
        </div>
      </Frame>
    );
  }
  if (load.state === "not_found") {
    return (
      <Frame>
        <div data-testid="rfq-not-found">
          <EmptyState
            headingLevel={1}
            title="We couldn't find that draft"
            description={`${draftId} isn't a draft in your company. It may have been deleted. You can start a new RFQ.`}
            action={
              <Button asChild variant="primary">
                <Link href={PAGE_PATH}>Create a New RFQ</Link>
              </Button>
            }
          />
        </div>
      </Frame>
    );
  }
  if (load.state === "not_draft") {
    return (
      <Frame>
        <div data-testid="rfq-not-draft">
          <EmptyState
            headingLevel={1}
            title={`${load.rfq.id} is already submitted`}
            description="Submitted RFQs are changed from their detail page."
            action={
              <Button asChild variant="primary">
                <Link href={`/buyer/rfqs/${encodeURIComponent(load.rfq.id)}`}>View RFQ</Link>
              </Button>
            }
          />
        </div>
      </Frame>
    );
  }
  return (
    <RfqWizard
      key={epoch}
      loaded={load.data}
      countries={countries}
      workspaceKey={workspaceKey}
      initialStep={load.data.rfq ? initialStep : 0}
      onReloadAll={() => {
        setLoad({ state: "loading" });
        setEpoch((e) => e + 1);
      }}
    />
  );
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <div
      className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6"
      data-testid="rfq-create"
    >
      {children}
    </div>
  );
}

const currentHref = () =>
  typeof window === "undefined"
    ? PAGE_PATH
    : `${window.location.pathname}${window.location.search}`;

/** `/buyer/rfqs/new?draft=RFQ-…&step=n` without a reload (reload keeps the draft and the step). */
function syncUrl(id: string | null, step: number) {
  if (typeof window === "undefined" || !id) return;
  const q = new URLSearchParams({ draft: id, step: String(step + 1) });
  window.history.replaceState(window.history.state, "", `${PAGE_PATH}?${q.toString()}`);
}

// ---- The wizard ---------------------------------------------------------------------------------------------------

function RfqWizard({
  loaded,
  countries,
  workspaceKey,
  initialStep,
  onReloadAll,
}: {
  loaded: Loaded;
  countries: readonly ComboboxOption[];
  workspaceKey: string | null;
  initialStep: number;
  onReloadAll: () => void;
}) {
  const toast = useToast();
  const router = useRouter();
  const categoryOptions = useMemo(() => flatten(loaded.categories), [loaded.categories]);
  const categoryName = useMemo(
    () => new Map(categoryOptions.map((o) => [o.value, o.label])),
    [categoryOptions],
  );
  const countryName = useMemo(() => new Map(countries.map((c) => [c.value, c.label])), [countries]);
  const regionName = (code: string) => countryName.get(code) ?? code;
  const [step, setStep] = useState<number>(Math.min(Math.max(initialStep, 0), PREVIEW_STEP));
  const [errors, setErrors] = useState<Errors>({});
  const [moneyError, setMoneyError] = useState<string | null>(null);
  const [summaryKeys, setSummaryKeys] = useState<FieldKey[]>([]);
  const [alert, setAlert] = useState<{ tone: "error" | "warning"; text: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [published, setPublished] = useState<{ id: string; notified: number } | null>(null);
  const [compareOpen, setCompareOpen] = useState(false);
  const [certText, setCertText] = useState("");
  const headingRef = useRef<HTMLHeadingElement>(null);
  const conflictRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const stepRef = useRef(step);
  useEffect(() => {
    stepRef.current = step;
  }, [step]);

  const applyIssues = useCallback((issues: readonly FieldIssue[]) => {
    const next: Errors = {};
    for (const i of issues) {
      const k = fieldOfIssuePath(i.path);
      if (k && !next[k]) next[k] = i.message;
    }
    if (Object.keys(next).length) setErrors((e) => ({ ...e, ...next }));
    return next;
  }, []);

  const draft = useRfqDraft({
    initialRfq: loaded.rfq,
    initialValues: loaded.values,
    extraErrors: moneyError ? { targetMinor: moneyError } : {},
    enabled: !published,
    onCreated: (r) => syncUrl(r.id, stepRef.current),
    onIssues: applyIssues,
  });
  const v = draft.values;
  const rfqId = draft.rfq?.id ?? null;

  // BR-RFQ-16: "dirty" = edits the server has not acknowledged yet (typed but not autosaved, a save in flight, or a
  // failed / conflicting save). While dirty, the WF-119 guard asks before leaving: the native beforeunload prompt on
  // reload / close, the Discard unsaved changes dialog on in-app links and Cancel.
  const dirty = draft.dirtyFields.length > 0 && !published;
  const { dialogProps, requestLeave } = useUnsavedChangesGuard(dirty && !submitting);

  useEffect(() => {
    if (draft.status === "conflict") conflictRef.current?.focus();
  }, [draft.status]);

  // ---- field plumbing ------------------------------------------------------------------------------------------
  const set = <K extends FieldKey>(k: K, value: FormValues[K]) => {
    draft.setValues((prev) => ({ ...prev, [k]: value }));
    // Errors clear as soon as the field is fixed (blur-first: they only appear on blur or submit).
    setErrors((e) => {
      if (!e[k]) return e;
      const n = { ...e };
      delete n[k];
      return n;
    });
  };
  /** On blur: show this field's format error (and its required error once touched), then autosave. */
  const blurField = (k: FieldKey, opts: { required?: boolean } = {}) => {
    const cur = draft.values;
    const e = fieldError(k, cur) ?? (opts.required ? requiredError(k, cur) : null);
    setErrors((prev) => {
      const n = { ...prev };
      if (e) n[k] = e;
      else delete n[k];
      return n;
    });
    void draft.save();
  };
  const err = (k: FieldKey) =>
    k === "targetMinor" ? (errors.targetMinor ?? moneyError ?? undefined) : errors[k];

  const focusField = (k: FieldKey) => {
    const s = FIELD_STEP[k];
    setStep(s);
    // Two frames: the step change renders first. Not if the person has moved focus since (C6-10).
    deferFocus(
      () => {
        const box = formRef.current?.querySelector<HTMLElement>(`[data-field="${k}"]`);
        const label = box?.querySelector<HTMLLabelElement>("label[for]");
        const target =
          (label ? document.getElementById(label.htmlFor) : null) ??
          box?.querySelector<HTMLElement>(
            "input,textarea,button,[contenteditable='true'],[role='radio']",
          );
        return target;
      },
      { frames: 2, then: (el) => el.closest<HTMLElement>("[data-field]")?.scrollIntoView({ block: "center" }) },
    );
  };
  const showErrors = (e: Errors) => {
    setErrors((prev) => ({ ...prev, ...e }));
    const keys = Object.keys(e) as FieldKey[];
    setSummaryKeys(keys);
    if (keys[0]) focusField(keys[0]);
  };

  const goTo = (s: number) => {
    setStep(s);
    setSummaryKeys([]);
    syncUrl(rfqId, s);
    requestAnimationFrame(() => headingRef.current?.focus());
  };

  const next = () => {
    const e = stepErrors(step as StepIndex, v, { complete: true });
    if (step === 1 && moneyError) e.targetMinor = moneyError;
    if (Object.keys(e).length) return showErrors(e);
    void draft.save();
    goTo(step + 1);
  };
  const review = () => {
    const e = stepErrors("all", v, { complete: true });
    if (moneyError) e.targetMinor = moneyError;
    if (Object.keys(e).length) return showErrors(e);
    void draft.save();
    goTo(PREVIEW_STEP);
  };

  const saveDraft = async () => {
    setAlert(null);
    const e = stepErrors("all", v, { complete: false });
    if (moneyError) e.targetMinor = moneyError;
    if (Object.keys(e).length) return showErrors(e);
    const r = await draft.save();
    if (r === "needs_title") {
      return showErrors({ title: requiredError("title", v) ?? "Enter the product name." });
    }
    if (r === "saved" || r === "unchanged") {
      toast.toast({
        tone: "success",
        title: "Draft saved",
        description: `${draft.idNow() ?? "Your RFQ"} is saved. You can come back to it any time.`,
      });
    }
  };

  const submit = async () => {
    setAlert(null);
    const e = stepErrors("all", v, { complete: true });
    if (moneyError) e.targetMinor = moneyError;
    if (Object.keys(e).length) return showErrors(e);
    setSubmitting(true);
    const s = await draft.save();
    const id = draft.idNow();
    if (s === "failed" || s === "invalid" || s === "needs_title" || !id) {
      setSubmitting(false);
      if (s === "needs_title") showErrors({ title: "Enter the product name." });
      else if (draft.statusNow() !== "conflict" && draft.statusNow() !== "closed") {
        setAlert({
          tone: "error",
          text: "We couldn't save your latest changes, so the RFQ wasn't submitted. Try again.",
        });
      }
      return;
    }
    const r = await publishRfq(id);
    setSubmitting(false);
    if (!r.ok) {
      if (r.status === 422 && r.issues.length) {
        const fe = applyIssues(r.issues);
        if (Object.keys(fe).length) return showErrors(fe);
      }
      if (r.status === 403 && r.reason === "email_not_verified") {
        return setAlert({
          tone: "warning",
          text: "Verify your email address before you submit an RFQ. Check your inbox for the code we sent.",
        });
      }
      return setAlert({ tone: "error", text: describeFailure(r, "submit") });
    }
    setPublished({ id: r.data.rfq.id, notified: r.data.notifiedSupplierCount });
    window.history.replaceState(
      window.history.state,
      "",
      `${PAGE_PATH}?draft=${encodeURIComponent(r.data.rfq.id)}`,
    );
    requestAnimationFrame(() => document.getElementById("rfq-confirmation-heading")?.focus());
  };

  // ---- certifications ---------------------------------------------------------------------------------------------
  const addCert = () => {
    const c = certText.trim();
    if (!c) return;
    if (!v.certifications.some((x) => x.toLowerCase() === c.toLowerCase())) {
      set("certifications", [...v.certifications, c]);
    }
    setCertText("");
    queueMicrotask(() => void draft.save());
  };

  // ---- display ---------------------------------------------------------------------------------------------------
  const display = (k: FieldKey, x: FormValues): ReactNode => {
    switch (k) {
      case "title":
        return x.title.trim() || null;
      case "categoryId":
        return x.categoryId ? (categoryName.get(x.categoryId) ?? null) : null;
      case "description":
        return richTextToPlain(x.description).trim() || null;
      case "attachments":
        return x.attachments.length ? x.attachments.map((a) => a.fileName).join(", ") : null;
      case "sampleRequired":
        return x.sampleRequired ? "Yes" : "No";
      case "quantity":
      case "unit":
        return quantityText(x);
      case "targetMinor":
      case "currency":
        return targetText(x);
      case "frequency":
        return optionLabel.frequency(x);
      case "destinationCountry":
        return x.destinationCountry ? regionName(x.destinationCountry) : null;
      case "destinationPort":
        return x.destinationPort.trim() || null;
      case "incoterm":
        return x.incoterm || null;
      case "requiredBy":
        return dateText(x.requiredBy);
      case "shippingMethod":
        return optionLabel.shipping(x);
      case "packaging":
        return x.packaging.trim() || null;
      case "paymentPreference":
        return optionLabel.payment(x);
      case "deadline":
        return x.deadline ? dateText(x.deadline) : "30 days after you submit";
      case "visibility":
        return optionLabel.visibility(x);
      case "invited":
        return x.visibility === "invited" && x.invited.length
          ? x.invited.map((s) => s.name).join(", ")
          : null;
      case "certifications":
        return x.certifications.length ? x.certifications.join(", ") : null;
    }
  };
  const destination = [
    v.destinationPort.trim(),
    v.destinationCountry ? regionName(v.destinationCountry) : "",
  ]
    .filter(Boolean)
    .join(", ");

  const railItems = [
    { label: "Product", value: display("title", v) },
    { label: "Category", value: display("categoryId", v) },
    { label: "Quantity", value: quantityText(v) },
    { label: "Target", value: targetText(v) },
    ...(step >= 2
      ? [
          { label: "Destination", value: destination || null },
          { label: "Incoterm", value: v.incoterm || null },
        ]
      : []),
    ...(step >= 3
      ? [
          { label: "Quote deadline", value: display("deadline", v) },
          { label: "Suppliers", value: optionLabel.visibility(v) },
          { label: "Status after submit", value: "Published" },
        ]
      : []),
  ];

  // ---- confirmation (success state) ----------------------------------------------------------------------------
  if (published) {
    const n = published.notified;
    return (
      <Frame>
        <Breadcrumbs
          linkComponent={Link}
          items={[
            { label: "Dashboard", href: "/buyer" },
            { label: "RFQs", href: "/buyer/rfqs" },
            { label: published.id },
          ]}
        />
        <Card className="flex flex-col items-start gap-4" data-testid="rfq-confirmation">
          <span
            aria-hidden="true"
            className="flex size-12 items-center justify-center rounded-pill bg-success-tint text-success-strong"
          >
            <CircleCheck size={28} />
          </span>
          <h1 id="rfq-confirmation-heading" tabIndex={-1} className="t-h1 text-ink outline-none">
            {published.id} is live.
          </h1>
          <p className="t-body-lg text-ink" data-testid="rfq-notified">
            We&apos;ve notified {n} matching {n === 1 ? "supplier" : "suppliers"}.
          </p>
          <p className="t-body text-ink-muted">
            Suppliers can quote until the deadline. You&apos;ll be notified when quotations arrive.
          </p>
          <div className="flex flex-wrap gap-3">
            <Button asChild variant="primary">
              <Link
                href={`/buyer/rfqs/${encodeURIComponent(published.id)}`}
                data-testid="rfq-view-detail"
              >
                View RFQ
                <ArrowRight aria-hidden="true" size={16} />
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href={PAGE_PATH}>Create Another RFQ</Link>
            </Button>
          </div>
        </Card>
      </Frame>
    );
  }

  const preview = step === PREVIEW_STEP;
  const lead =
    step <= 1
      ? "Describe what you need. Verified suppliers will send quotations."
      : "Set the commercial terms suppliers should quote against.";
  const summaryErrors = summaryKeys.filter((k) => err(k));

  return (
    <Frame>
      <Breadcrumbs
        linkComponent={Link}
        items={[
          { label: "Dashboard", href: "/buyer" },
          { label: "RFQs", href: "/buyer/rfqs" },
          { label: "New RFQ" },
        ]}
      />
      <header className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <h1 ref={headingRef} tabIndex={-1} className="t-h1 text-ink outline-none">
              Create RFQ
            </h1>
            <p className="t-body-lg mt-1 text-ink-muted">{lead}</p>
          </div>
          <SaveState status={draft.status} savedAt={draft.savedAt} dirty={dirty} id={rfqId} />
        </div>
        <Stepper
          steps={RFQ_STEPS}
          current={step}
          previewLabel="Preview"
          onStepSelect={(i) => goTo(i)}
          mobile="compact"
        />
      </header>

      {draft.status === "conflict" ? (
        <ConflictBanner
          ref={conflictRef}
          resource="this RFQ draft"
          onReload={() => void draft.reloadLatest()}
          reloading={draft.resolving}
          onViewChanges={() => setCompareOpen(true)}
        >
          Your edits on this page are kept but not saved. Reload to discard them, or compare and
          keep your changes.
        </ConflictBanner>
      ) : null}
      {draft.status === "closed" && draft.failure ? (
        draft.failure.status === 401 ? (
          <SessionExpired next={currentHref()} />
        ) : (
          <div data-testid="rfq-closed-alert">
            <InlineAlert
              tone="warning"
              title="This draft can't be saved any more"
              action={
                <Button variant="outline" size="sm" onClick={onReloadAll}>
                  Reload
                </Button>
              }
            >
              {draft.failure.status === 404
                ? "It was deleted, possibly by a teammate."
                : "It was submitted or changed elsewhere. Reload to see where it stands."}
            </InlineAlert>
          </div>
        )
      ) : null}
      {draft.status === "error" && draft.failure && draft.failure.status !== 422 ? (
        <div data-testid="rfq-save-error">
          <InlineAlert tone="warning">
            {describeFailure(draft.failure, "save")} Your changes stay on this page and we&apos;ll
            try saving again shortly.
          </InlineAlert>
        </div>
      ) : null}
      {alert ? (
        <div data-testid="rfq-alert">
          <InlineAlert tone={alert.tone} onDismiss={() => setAlert(null)}>
            {alert.text}
          </InlineAlert>
        </div>
      ) : null}
      {loaded.rfq?.sourceInquiryId ? (
        <div data-testid="rfq-prefill-note">
          <InlineAlert tone="info">
            Prefilled from inquiry {loaded.rfq.sourceInquiryId}. Check the details before you
            submit.
          </InlineAlert>
        </div>
      ) : null}
      {loaded.supplierMissing ? (
        <div data-testid="rfq-supplier-missing">
          <InlineAlert tone="info">
            The supplier from your link can&apos;t be invited right now. Choose who can quote in
            step 4.
          </InlineAlert>
        </div>
      ) : null}
      {summaryErrors.length ? (
        <div data-testid="error-summary">
          <InlineAlert
            tone="error"
            title={
              summaryErrors.length === 1
                ? "Check this field to continue:"
                : "Check these fields to continue:"
            }
          >
            <ul className="mt-1 flex flex-col gap-1">
              {summaryErrors.map((k) => (
                <li key={k}>
                  <button
                    type="button"
                    onClick={() => focusField(k)}
                    className="underline underline-offset-2 hover:text-brand-orange-ink"
                  >
                    {FIELD_LABELS[k]}: {err(k)}
                  </button>
                </li>
              ))}
            </ul>
          </InlineAlert>
        </div>
      ) : null}

      <div className="grid items-start gap-6 @3xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        {/* A11Y-08: while the error summary is up it is the one alert; the field errors stay linked, not live. */}
        <QuietFieldErrors quiet={summaryErrors.length > 0}>
          <form
            ref={formRef}
            noValidate
            className="flex min-w-0 flex-col gap-4"
            data-testid="rfq-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (preview) void submit();
              else if (step === 3) review();
              else next();
            }}
          >
            {preview ? (
              <section
                aria-labelledby="rfq-preview-h"
                className="flex flex-col gap-4"
                data-testid="rfq-preview"
              >
                <h2 id="rfq-preview-h" className="t-h2 text-ink">
                  Preview
                </h2>
                <p className="t-body text-ink-muted">
                  This is what suppliers will see. Use Edit to change a section before you submit.
                </p>
                <StepPreview
                  headingLevel={3}
                  sections={[
                    {
                      id: "product",
                      title: "Product",
                      onEdit: () => goTo(0),
                      items: (
                        [
                          "title",
                          "categoryId",
                          "description",
                          "attachments",
                          "sampleRequired",
                        ] as const
                      ).map((k) => ({ label: FIELD_LABELS[k], value: display(k, v) })),
                    },
                    {
                      id: "quantity",
                      title: "Quantity & price",
                      onEdit: () => goTo(1),
                      items: [
                        { label: "Quantity", value: quantityText(v) },
                        { label: FIELD_LABELS.targetMinor, value: targetText(v) },
                        { label: "Estimated total", value: estimatedTotalText(v) },
                        { label: FIELD_LABELS.frequency, value: display("frequency", v) },
                      ],
                    },
                    {
                      id: "delivery",
                      title: "Delivery & shipping",
                      onEdit: () => goTo(2),
                      items: (
                        [
                          "destinationCountry",
                          "destinationPort",
                          "incoterm",
                          "requiredBy",
                          "shippingMethod",
                          "packaging",
                        ] as const
                      ).map((k) => ({ label: FIELD_LABELS[k], value: display(k, v) })),
                    },
                    {
                      id: "payment",
                      title: "Payment & visibility",
                      onEdit: () => goTo(3),
                      items: [
                        ...(["paymentPreference", "deadline", "visibility"] as const).map((k) => ({
                          label: FIELD_LABELS[k],
                          value: display(k, v),
                        })),
                        ...(v.visibility === "invited"
                          ? [{ label: FIELD_LABELS.invited, value: display("invited", v) }]
                          : []),
                        { label: FIELD_LABELS.certifications, value: display("certifications", v) },
                      ],
                    },
                  ]}
                />
              </section>
            ) : (
              <Card className="flex min-w-0 flex-col gap-5" data-testid={`rfq-step-${step + 1}`}>
                <StepHeading step={step as StepIndex} />
                {step === 0 ? (
                  <>
                    <div data-field="title">
                      <FormField label="Product name" required error={err("title")}>
                        <Input
                          value={v.title}
                          maxLength={240}
                          autoComplete="off"
                          onChange={(e) => set("title", e.target.value)}
                          onBlur={() => blurField("title", { required: true })}
                          data-testid="rfq-title"
                        />
                      </FormField>
                    </div>
                    <div data-field="categoryId">
                      <FormField label="Category" required error={err("categoryId")}>
                        <Combobox
                          options={categoryOptions}
                          value={v.categoryId}
                          onValueChange={(id) => {
                            set("categoryId", id);
                            queueMicrotask(() => void draft.save());
                          }}
                          placeholder="Search categories"
                          emptyText="No category matches"
                        />
                      </FormField>
                    </div>
                    <div data-field="description">
                      <FormField
                        label="Description and specifications"
                        required
                        hint="Include materials, sizes and finish so quotes are comparable."
                        error={err("description")}
                      >
                        <DescriptionEditor
                          value={v.description}
                          onChange={(html) => set("description", html)}
                          onBlur={() => blurField("description", { required: true })}
                          invalid={!!err("description")}
                        />
                      </FormField>
                    </div>
                    <div data-field="attachments" className="flex flex-col gap-2">
                      <p className="t-body-strong text-ink">
                        Attachments <span className="font-normal text-ink-muted">(optional)</span>
                      </p>
                      <p className="t-small text-ink-muted">
                        Spec sheets, tech packs or reference images. PDF up to 20 MB; JPG, PNG or
                        WEBP up to 10 MB; up to 10 files.
                      </p>
                      <AttachmentsField
                        attachments={v.attachments}
                        workspaceKey={workspaceKey}
                        onChange={(update) => {
                          draft.setValues((prev) => ({
                            ...prev,
                            attachments: update(prev.attachments),
                          }));
                          queueMicrotask(() => void draft.save());
                        }}
                      />
                      {err("attachments") ? (
                        <p
                          className="t-small text-error-strong"
                          role={summaryErrors.length ? undefined : "alert"}
                        >
                          {err("attachments")}
                        </p>
                      ) : null}
                    </div>
                    <div data-field="sampleRequired">
                      <Checkbox
                        label="Sample required"
                        checked={v.sampleRequired}
                        onCheckedChange={(c) => {
                          set("sampleRequired", c === true);
                          queueMicrotask(() => void draft.save());
                        }}
                        data-testid="rfq-sample"
                      />
                    </div>
                  </>
                ) : null}

                {step === 1 ? (
                  <>
                    <div className="grid gap-5 @2xl:grid-cols-2">
                      <div data-field="quantity">
                        <FormField label="Quantity" required error={err("quantity")}>
                          <Input
                            inputMode="numeric"
                            autoComplete="off"
                            value={v.quantity}
                            onChange={(e) => set("quantity", e.target.value)}
                            onBlur={() => blurField("quantity", { required: true })}
                            data-testid="rfq-quantity"
                          />
                        </FormField>
                      </div>
                      <div data-field="unit">
                        <FormField label="Unit" required error={err("unit")}>
                          <Select
                            options={UNIT_SELECT_OPTIONS}
                            value={v.unit || undefined}
                            placeholder="Choose a unit"
                            onValueChange={(u) => {
                              set("unit", u);
                              queueMicrotask(() => void draft.save());
                            }}
                            data-testid="rfq-unit"
                          />
                        </FormField>
                      </div>
                    </div>
                    <div className="grid gap-5 @2xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
                      <div data-field="targetMinor">
                        <FormField
                          label="Target unit price"
                          optional
                          hint="Shared with suppliers. A target price helps them decide quickly."
                          error={err("targetMinor")}
                        >
                          <MoneyField
                            currency={v.currency}
                            valueMinor={v.targetMinor === null ? null : BigInt(v.targetMinor)}
                            onValueChange={(m) => {
                              set("targetMinor", m === null ? null : m.toString());
                              setMoneyError(null);
                            }}
                            onValidityChange={(e) => setMoneyError(e)}
                            onBlur={() => void draft.save()}
                            data-testid="rfq-target-price"
                          />
                        </FormField>
                      </div>
                      <div data-field="currency">
                        <FormField label="Currency">
                          <Select
                            options={CURRENCIES.map((c) => ({ value: c, label: c }))}
                            value={v.currency}
                            onValueChange={(c) => {
                              set("currency", c as Currency);
                              queueMicrotask(() => void draft.save());
                            }}
                          />
                        </FormField>
                      </div>
                    </div>
                    {estimatedTotalText(v) ? (
                      <p className="t-small text-ink-muted" data-testid="rfq-estimate">
                        Estimated total: {estimatedTotalText(v)} ({quantityText(v)} ×{" "}
                        {targetText(v)})
                      </p>
                    ) : null}
                    <div data-field="frequency">
                      <FormField label="Order frequency" optional>
                        <RadioGroup
                          orientation="horizontal"
                          options={frequencyOptions}
                          value={v.frequency || undefined}
                          onValueChange={(f) => {
                            set("frequency", f as FormValues["frequency"]);
                            queueMicrotask(() => void draft.save());
                          }}
                        />
                      </FormField>
                    </div>
                  </>
                ) : null}

                {step === 2 ? (
                  <>
                    <div className="grid gap-5 @2xl:grid-cols-2">
                      <div data-field="destinationCountry">
                        <FormField label="Destination country" optional>
                          <Combobox
                            options={countries}
                            value={v.destinationCountry || null}
                            onValueChange={(c) => {
                              set("destinationCountry", c ?? "");
                              queueMicrotask(() => void draft.save());
                            }}
                            placeholder="Search countries"
                            emptyText="No country matches"
                          />
                        </FormField>
                      </div>
                      <div data-field="destinationPort">
                        <FormField
                          label="Destination port or city"
                          optional
                          error={err("destinationPort")}
                        >
                          <Input
                            value={v.destinationPort}
                            onChange={(e) => set("destinationPort", e.target.value)}
                            onBlur={() => blurField("destinationPort")}
                            data-testid="rfq-port"
                          />
                        </FormField>
                      </div>
                      <div data-field="incoterm">
                        <FormField label="Incoterm preference" optional>
                          <Select
                            options={incotermOptions}
                            value={v.incoterm || undefined}
                            placeholder="Choose an incoterm"
                            onValueChange={(i) => {
                              set("incoterm", i as FormValues["incoterm"]);
                              queueMicrotask(() => void draft.save());
                            }}
                            data-testid="rfq-incoterm"
                          />
                        </FormField>
                      </div>
                      <div data-field="shippingMethod">
                        <FormField label="Shipping method" optional>
                          <Select
                            options={shippingOptions}
                            value={v.shippingMethod || undefined}
                            placeholder="Choose a method"
                            onValueChange={(m) => {
                              set("shippingMethod", m as FormValues["shippingMethod"]);
                              queueMicrotask(() => void draft.save());
                            }}
                          />
                        </FormField>
                      </div>
                      <div data-field="requiredBy">
                        <FormField
                          label="Required delivery date"
                          optional
                          error={err("requiredBy")}
                        >
                          <DatePicker
                            value={v.requiredBy}
                            onValueChange={(d) => set("requiredBy", d)}
                            onBlur={() => blurField("requiredBy")}
                          />
                        </FormField>
                      </div>
                    </div>
                    <div data-field="packaging">
                      <FormField label="Packaging requirements" optional error={err("packaging")}>
                        <Textarea
                          rows={3}
                          value={v.packaging}
                          onChange={(e) => set("packaging", e.target.value)}
                          onBlur={() => blurField("packaging")}
                        />
                      </FormField>
                    </div>
                  </>
                ) : null}

                {step === 3 ? (
                  <>
                    <div className="grid gap-5 @2xl:grid-cols-2">
                      <div data-field="paymentPreference">
                        <FormField
                          label="Payment preference"
                          optional
                          hint="Payment is settled off-platform."
                        >
                          <Select
                            options={paymentOptions}
                            value={v.paymentPreference || undefined}
                            placeholder="Choose a preference"
                            onValueChange={(p) => {
                              set("paymentPreference", p as FormValues["paymentPreference"]);
                              queueMicrotask(() => void draft.save());
                            }}
                          />
                        </FormField>
                      </div>
                      <div data-field="deadline">
                        <FormField
                          label="Quote deadline"
                          optional
                          hint="Leave empty to close quotes 30 days after you submit."
                          error={err("deadline")}
                        >
                          <DatePicker
                            value={v.deadline}
                            min={todayUtc()}
                            onValueChange={(d) => set("deadline", d)}
                            onBlur={() => blurField("deadline")}
                            data-testid="rfq-deadline"
                          />
                        </FormField>
                      </div>
                    </div>
                    <div data-field="visibility">
                      <FormField label="Supplier visibility" required>
                        <RadioGroup
                          options={visibilityOptions}
                          value={v.visibility}
                          onValueChange={(x) => {
                            set("visibility", x as FormValues["visibility"]);
                            queueMicrotask(() => void draft.save());
                          }}
                        />
                      </FormField>
                    </div>
                    {v.visibility === "invited" ? (
                      <div data-field="invited">
                        <InvitePicker
                          invited={v.invited}
                          error={err("invited")}
                          onChange={(update) => {
                            draft.setValues((prev) => ({ ...prev, invited: update(prev.invited) }));
                            setErrors((e) => {
                              if (!e.invited) return e;
                              const n = { ...e };
                              delete n.invited;
                              return n;
                            });
                            queueMicrotask(() => void draft.save());
                          }}
                        />
                      </div>
                    ) : null}
                    <div data-field="certifications" className="flex flex-col gap-2">
                      <FormField
                        label="Certifications required"
                        optional
                        hint="Add one at a time, for example GOTS or OEKO-TEX Standard 100."
                        error={err("certifications")}
                      >
                        <div className="flex flex-wrap gap-2">
                          <Input
                            value={certText}
                            maxLength={80}
                            className="min-w-0 flex-1"
                            onChange={(e) => setCertText(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                addCert();
                              }
                            }}
                            data-testid="rfq-cert-input"
                          />
                          <Button variant="outline" onClick={addCert} disabled={!certText.trim()}>
                            Add Certification
                          </Button>
                        </div>
                      </FormField>
                      {v.certifications.length ? (
                        <ul aria-label="Certifications required" className="flex flex-wrap gap-2">
                          {v.certifications.map((c) => (
                            <li key={c}>
                              <Chip
                                onRemove={() => {
                                  set(
                                    "certifications",
                                    v.certifications.filter((x) => x !== c),
                                  );
                                  queueMicrotask(() => void draft.save());
                                }}
                                removeLabel={`Remove ${c}`}
                              >
                                {c}
                              </Chip>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </div>
                  </>
                ) : null}
              </Card>
            )}

            <div
              className="flex flex-wrap items-center justify-end gap-2"
              data-testid="rfq-actions"
            >
              {step === 0 ? (
                <Button
                  variant="ghost"
                  onClick={() => requestLeave(() => router.push("/buyer/rfqs"))}
                >
                  Cancel
                </Button>
              ) : (
                <Button
                  variant="ghost"
                  iconLeft={<ArrowLeft aria-hidden="true" size={16} />}
                  onClick={() => goTo(step - 1)}
                >
                  Back
                </Button>
              )}
              <Button
                variant="secondary"
                onClick={() => void saveDraft()}
                loading={draft.status === "saving" && !submitting}
                disabled={draft.status === "conflict" || draft.status === "closed"}
                data-testid="rfq-save-draft"
              >
                Save as Draft
              </Button>
              {preview ? (
                <Button
                  type="submit"
                  variant="primary"
                  loading={submitting}
                  disabled={draft.status === "conflict" || draft.status === "closed"}
                  iconLeft={<Send aria-hidden="true" size={16} />}
                  data-testid="rfq-submit"
                >
                  Submit RFQ
                </Button>
              ) : (
                <Button
                  type="submit"
                  variant="primary"
                  iconLeft={step === 3 ? <Eye aria-hidden="true" size={16} /> : undefined}
                  data-testid="rfq-continue"
                >
                  {step === 3 ? "Review RFQ" : `Continue to ${RFQ_STEPS[step + 1]!.label}`}
                  {step < 3 ? <ArrowRight aria-hidden="true" size={16} /> : null}
                </Button>
              )}
            </div>
          </form>
        </QuietFieldErrors>

        <SummaryRail
          title="RFQ Summary"
          items={railItems}
          total={{ label: "Est. Total", value: estimatedTotalText(v) }}
          note="After you submit, the RFQ is published and suppliers can quote until the deadline."
        />
      </div>

      <UnsavedChangesDialog
        {...dialogProps}
        formName="Create RFQ"
        changedCount={draft.dirtyFields.length}
      />
      <Dialog
        open={compareOpen}
        onOpenChange={setCompareOpen}
        title="Compare your changes"
        description="Your unsaved edits next to the latest saved version of this draft."
        size="md"
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              variant="outline"
              onClick={() => {
                setCompareOpen(false);
                void draft.reloadLatest();
              }}
            >
              Use Latest Version
            </Button>
            <Button
              variant="primary"
              loading={draft.resolving}
              onClick={async () => {
                await draft.keepMine();
                setCompareOpen(false);
              }}
              data-testid="rfq-keep-mine"
            >
              Keep My Changes
            </Button>
          </div>
        }
      >
        {draft.latest ? (
          <CompareList latest={valuesFromRfq(draft.latest)} mine={v} display={display} />
        ) : (
          <p className="t-body text-ink-muted">
            We couldn&apos;t load the latest version to compare. You can still keep your changes or
            reload.
          </p>
        )}
      </Dialog>
    </Frame>
  );
}

function CompareList({
  latest,
  mine,
  display,
}: {
  latest: FormValues;
  mine: FormValues;
  display: (k: FieldKey, v: FormValues) => ReactNode;
}) {
  const keys = changedFields(latest, mine).filter((k) => k !== "currency");
  return (
    <FieldDiffList label="Your changes compared with the latest version" changedCount={keys.length}>
      {keys.map((k) => (
        <FieldDiff
          key={k}
          label={FIELD_LABELS[k]}
          current={display(k, latest)}
          proposed={display(k, mine)}
          currentLabel="Latest version"
          proposedLabel="Your changes"
          changed
        />
      ))}
    </FieldDiffList>
  );
}

const STEP_ICONS = [Package, FileText, Truck, Wallet] as const;

function StepHeading({ step }: { step: StepIndex }) {
  const Icon = STEP_ICONS[step];
  return (
    <div className="flex items-center gap-3">
      <span
        aria-hidden="true"
        className="flex size-10 shrink-0 items-center justify-center rounded-md bg-slate-teal-100 text-ink"
      >
        <Icon size={20} />
      </span>
      <h2 className="t-h3 text-ink">{RFQ_STEPS[step].label}</h2>
    </div>
  );
}

/** "Saved · 10:42" (BR-GEN-13), "Saving…", "Unsaved changes" or "Not saved yet". */
function SaveState({
  status,
  savedAt,
  dirty,
  id,
}: {
  status: string;
  savedAt: Date | null;
  dirty: boolean;
  id: string | null;
}) {
  const tz = typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : "UTC";
  const text =
    status === "saving"
      ? "Saving…"
      : status === "conflict"
        ? "Not saved: changed elsewhere"
        : status === "error"
          ? "Not saved yet"
          : dirty
            ? "Unsaved changes"
            : savedAt
              ? `Saved · ${formatClock(savedAt, tz)}`
              : id
                ? "Draft saved"
                : "Not saved yet";
  return (
    <p className="t-small flex items-center gap-2 text-ink-muted" data-testid="rfq-save-state">
      {id ? <span className="t-body-strong text-ink">{id}</span> : null}
      <span>{text}</span>
      <SaveAnnouncer status={status} dirty={dirty} saved={savedAt !== null} />
    </p>
  );
}
