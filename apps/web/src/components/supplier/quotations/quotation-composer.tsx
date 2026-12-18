"use client";
// WF-047 quotation composer (spec 05 §9 "Create quotation form"): `/supplier/quotations/new?rfq=RFQ-…|?inquiry=INQ-…`
// and `/supplier/quotations/:id` for a draft (edit) or a quotation in Revision Requested (revise). Fields: linked
// RFQ / inquiry and buyer (read-only), product (own catalog or custom item), quantity + unit, unit price, total
// (auto preview, BR-QT-08; the server computes the stored total), MOQ, lead time, incoterm + port, payment terms,
// validity (empty = submission + 14 days, BR-QT-02; valid through the end of that day in UTC, BR-QT-13), sample cost
// and time, attachments (`quotation_attachment`, lazy island C2), notes to buyer. Drafts autosave every 10 s and on
// blur (BR-GEN-13, SQT-02 then SQT-04 with ADR-005 `editVersion`; a 409 stale_version offers reload or
// keep-my-changes). Submit (SQT-05) and Revise (SQT-07, shows the version diff after) follow the server's `actions`;
// when the company can't quote, the server's quote-lock reason is shown and nothing can be submitted (BR-VER-13).
// Templates and the freight line are FF_QUOTATION_TEMPLATES (off: not shown, B-08).
import { deferFocus } from "@tenzen/ui/focus";
import { Send, Trash2 } from "lucide-react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CURRENCIES, INCOTERMS, type Currency } from "@tenzen/shared";
import {
  Breadcrumbs,
  Button,
  Card,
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
  PermissionDenied,
  QuotationLineEditor,
  QuotationStatusBadge,
  RecordId,
  Select,
  Skeleton,
  SkeletonCard,
  SummaryRail,
  Textarea,
  UnsavedChangesDialog,
  ValidityChip,
  formatClock,
  useUnsavedChangesGuard,
  type ComboboxOption,
} from "@tenzen/ui";
import Link from "@/components/link";
import { SaveAnnouncer } from "@/components/save-announcer";
import { SessionExpired } from "@/components/supplier/states";
import {
  describeFailure,
  getQuotation,
  getSupplierInquiry,
  getSupplierRfq,
  listProducts,
  reviseQuotation,
  submitQuotation,
  type ApiFailure,
  type FieldIssue,
  type SupplierInquiry,
  type SupplierQuotation,
  type SupplierRfq,
} from "./api";
import {
  LIST_PATH,
  buyerText,
  countryLabel,
  describeActionFailure,
  rfqBuyerText,
  sourceText,
} from "./labels";
import {
  DEFAULT_VALIDITY_DAYS,
  FIELD_LABELS,
  MAX_LENGTH,
  addDaysIso,
  allErrors,
  applyTemplate,
  changedFields,
  dateText,
  diffBody,
  emptyValues,
  errorsFromIssues,
  fieldError,
  minorText,
  moneyText,
  previewTotalMinor,
  quantityText,
  templateTermsFromValues,
  todayUtc,
  valuesFromTerms,
  type Errors,
  type FieldKey,
  type FormValues,
} from "./quotation-model";
import { DeleteDraftDialog } from "./quotation-dialogs";
import { QuoteLockAlert, QuotationView } from "./quotation-view";
import { TemplatesPanel } from "./templates-panel";
import { useQuotationDraft } from "./use-quotation-draft";

// ---- Lazy island (carry-over C2) ----------------------------------------------------------------------------------
const AttachmentsField = dynamic(() => import("./attachments-field"), {
  ssr: false,
  loading: function AttachmentsLoading() {
    return (
      <LoadingRegion label="Loading attachments">
        <Skeleton className="h-24 w-full" />
      </LoadingRegion>
    );
  },
});

interface ScreenFlags {
  workspaceKey: string | null;
  /** View-as (impersonation) sessions are read-only. */
  readOnly: boolean;
  /** FF_QUOTATION_TEMPLATES (B-08): the freight line. */
  freight: boolean;
  /** FF_RFQ_MESSAGES (B-71): the Messages panel on a submitted RFQ quotation (SQT-13/14). */
  messages?: boolean;
}

type ProductOption = ComboboxOption;
const CUSTOM = "__custom__";

/** The composer's read-only context: what is being quoted and for whom. */
interface SourceInfo {
  kind: "rfq" | "inquiry";
  id: string;
  title: string | null;
  lines: string[];
  buyer: string | null;
}

function rfqSource(r: SupplierRfq): SourceInfo {
  const dest = [r.destinationPort, countryLabel(r.destinationCountry)].filter(Boolean).join(", ");
  return {
    kind: "rfq",
    id: r.id,
    title: r.title,
    lines: [
      quantityText(r.quantity, r.unit),
      [r.incoterm, dest].filter(Boolean).join(" ") || null,
      r.targetUnitPrice ? `Target ${moneyText(r.targetUnitPrice)} per ${r.unit}` : null,
    ].filter((x): x is string => !!x),
    buyer: rfqBuyerText(r.buyer),
  };
}

function inquirySource(i: SupplierInquiry): SourceInfo {
  return {
    kind: "inquiry",
    id: i.id,
    title: i.product?.name ?? null,
    lines: [quantityText(i.quantity, i.unit)].filter((x): x is string => !!x),
    buyer: [i.buyer.companyName, countryLabel(i.buyer.country)].filter(Boolean).join(" · "),
  };
}

function quotationSource(q: SupplierQuotation): SourceInfo {
  const s = sourceText(q);
  return {
    kind: q.source.kind,
    id: s.id ?? "—",
    title: s.title,
    lines: [],
    buyer: buyerText(q.buyer),
  };
}

const currentHref = () =>
  typeof window === "undefined"
    ? LIST_PATH
    : `${window.location.pathname}${window.location.search}`;

function Frame({ children }: { children: ReactNode }) {
  return (
    <div
      className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6"
      data-testid="quotation-composer-page"
    >
      {children}
    </div>
  );
}

function ScreenSkeleton({ label }: { label: string }) {
  return (
    <Frame>
      <LoadingRegion label={label} className="flex flex-col gap-6">
        <div aria-hidden="true" className="flex flex-col gap-2">
          <Skeleton className="h-8 w-64 max-w-full" />
          <Skeleton className="h-4 w-96 max-w-full" />
        </div>
        <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <SkeletonCard />
          <SkeletonCard />
        </div>
      </LoadingRegion>
    </Frame>
  );
}

function LoadError({
  failure,
  onRetry,
  what,
}: {
  failure: ApiFailure;
  onRetry: () => void;
  what: string;
}) {
  if (failure.status === 401) return <SessionExpired next={currentHref()} />;
  if (failure.status === 403) {
    return (
      <Frame>
        <div data-testid="permission-denied">
          <PermissionDenied
            headingLevel={1}
            resource={what}
            hint="Your role in this company doesn't include it. Ask your company Owner for access."
            exit={{ href: "/supplier", label: "Go to Supplier Dashboard" }}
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
          title={`We couldn't load ${what}`}
          message={describeFailure(failure, "load")}
          {...(failure.requestId ? { errorRef: failure.requestId } : {})}
          onRetry={onRetry}
          supportHref="/help"
        />
      </div>
    </Frame>
  );
}

function NotFound({ title, description }: { title: string; description: string }) {
  return (
    <Frame>
      <div data-testid="quotation-not-found">
        <EmptyState
          headingLevel={1}
          title={title}
          description={description}
          action={
            <Button asChild variant="primary">
              <Link href={LIST_PATH}>Go to Quotations</Link>
            </Button>
          }
        />
      </div>
    </Frame>
  );
}

function ReadOnlyDenied() {
  return (
    <Frame>
      <div data-testid="permission-denied">
        <PermissionDenied
          headingLevel={1}
          resource="sending quotations"
          hint="View-as sessions are read-only, so nothing can be saved or submitted."
          exit={{ href: LIST_PATH, label: "Go to Quotations" }}
        />
      </div>
    </Frame>
  );
}

async function loadProducts(): Promise<{ ok: true; options: ProductOption[] } | ApiFailure> {
  const r = await listProducts({ sort: "name_asc", limit: 100 });
  if (!r.ok) return r;
  return {
    ok: true,
    options: r.data.items
      .filter((p) => p.status !== "archived")
      .map((p) => ({ value: p.id, label: p.name })),
  };
}

// ---- /supplier/quotations/new ------------------------------------------------------------------------------------

type NewLoad =
  | { state: "loading" }
  | { state: "error"; failure: ApiFailure }
  | { state: "not_found" }
  | {
      state: "ready";
      source: SourceInfo;
      values: FormValues;
      products: ProductOption[];
      lock: { reason: string; message: string | null } | null;
      existing: { id: string; status: string } | null;
    };

/** Loads the source (SRFQ-02 with its quote lock, or SINQ-02) and the product list, then renders the composer. */
export function QuotationNewScreen({
  rfqId,
  inquiryId,
  defaultCurrency,
  ...flags
}: ScreenFlags & { rfqId: string | null; inquiryId: string | null; defaultCurrency: Currency }) {
  const router = useRouter();
  const [load, setLoad] = useState<NewLoad>({ state: "loading" });
  const [epoch, setEpoch] = useState(0);
  const [done, setDone] = useState<{ q: SupplierQuotation; flash: ReactNode } | null>(null);

  useEffect(() => {
    if (!rfqId && !inquiryId) return;
    let live = true;
    void (async () => {
      const [src, products] = await Promise.all([
        rfqId ? getSupplierRfq(rfqId) : getSupplierInquiry(inquiryId!),
        loadProducts(),
      ]);
      if (!live) return;
      if (!src.ok) {
        return setLoad(
          src.status === 404 || src.status === 422
            ? { state: "not_found" }
            : { state: "error", failure: src },
        );
      }
      if (!products.ok) return setLoad({ state: "error", failure: products });
      let values = emptyValues(defaultCurrency);
      let source: SourceInfo;
      let lock: { reason: string; message: string | null } | null = null;
      let existing: { id: string; status: string } | null = null;
      if (rfqId) {
        const r = src.data as SupplierRfq;
        source = rfqSource(r);
        // The server prefills the same fields from the RFQ (SQT-02); the form shows them from the start.
        values = {
          ...values,
          quantity: r.quantity,
          unit: r.unit,
          incoterm: r.incoterm ?? "",
          currency: r.targetUnitPrice?.currency ?? defaultCurrency,
        };
        if (r.quoteLock)
          lock = { reason: r.quoteLock.reason, message: r.quoteLock.message ?? null };
        if (r.myQuotation) existing = { id: r.myQuotation.id, status: r.myQuotation.status };
      } else {
        const i = src.data as SupplierInquiry;
        source = inquirySource(i);
        values = {
          ...values,
          product: i.product ? { id: i.product.id, name: i.product.name } : null,
          quantity: i.quantity,
          unit: i.unit ?? "",
        };
        if (!["sent", "awaiting_supplier", "replied", "quoted"].includes(i.status)) {
          lock = { reason: "inquiry_closed", message: "This inquiry is closed." };
        }
        const open = i.quotations.find((x) => x.status === "draft");
        if (open) existing = { id: open.id, status: open.status };
      }
      setLoad({ state: "ready", source, values, products: products.options, lock, existing });
    })();
    return () => {
      live = false;
    };
  }, [rfqId, inquiryId, defaultCurrency, epoch]);

  if (flags.readOnly) return <ReadOnlyDenied />;
  if (!rfqId && !inquiryId) {
    return (
      <Frame>
        <div data-testid="quotation-no-source">
          <EmptyState
            headingLevel={1}
            title="Choose what to quote"
            description="A quotation answers an RFQ or a buyer's inquiry. Open the RFQ or inquiry and choose Send Quotation from there."
            action={
              <Button asChild variant="secondary">
                <Link href={LIST_PATH}>Go to Quotations</Link>
              </Button>
            }
          />
        </div>
      </Frame>
    );
  }
  if (done) {
    return (
      <QuotationView
        quotation={done.q}
        canWrite
        flash={done.flash}
        onChanged={(q, flash) => setDone({ q, flash })}
        onRevise={() => router.push(`${LIST_PATH}/${encodeURIComponent(done.q.id)}`)}
      />
    );
  }
  if (load.state === "loading") return <ScreenSkeleton label="Loading the quotation form" />;
  if (load.state === "error") {
    return (
      <LoadError
        failure={load.failure}
        what="the quotation form"
        onRetry={() => {
          setLoad({ state: "loading" });
          setEpoch((e) => e + 1);
        }}
      />
    );
  }
  if (load.state === "not_found") {
    return rfqId ? (
      <NotFound
        title="We couldn't find that RFQ"
        description={`${rfqId} isn't open to your company. It may have closed or been removed.`}
      />
    ) : (
      <NotFound
        title="We couldn't find that inquiry"
        description={`${inquiryId} isn't one of your company's inquiries.`}
      />
    );
  }
  return (
    <Composer
      key={epoch}
      mode="new"
      quotation={null}
      sourceRef={rfqId ? { rfqId } : { inquiryId: inquiryId! }}
      source={load.source}
      initialValues={load.values}
      products={load.products}
      initialLock={load.lock}
      existing={load.existing}
      flags={flags}
      onSubmitted={(q, flash) => setDone({ q, flash })}
      onReloadAll={() => {
        setLoad({ state: "loading" });
        setEpoch((e) => e + 1);
      }}
    />
  );
}

// ---- /supplier/quotations/:id -------------------------------------------------------------------------------------

type DetailLoad =
  | { state: "loading" }
  | { state: "error"; failure: ApiFailure }
  | { state: "not_found" }
  | { state: "ready"; q: SupplierQuotation; products: ProductOption[] | null };

/** SQT-03: a draft opens in the composer, Revision Requested in revise mode (writers), anything else read-only. */
export function QuotationDetailScreen({
  quotationId,
  canWrite,
  ...flags
}: ScreenFlags & { quotationId: string; canWrite: boolean }) {
  const [load, setLoad] = useState<DetailLoad>({ state: "loading" });
  const [epoch, setEpoch] = useState(0);
  const [flash, setFlash] = useState<ReactNode>(null);
  const [revising, setRevising] = useState(false);
  const writer = canWrite && !flags.readOnly;

  useEffect(() => {
    let live = true;
    void (async () => {
      const r = await getQuotation(quotationId);
      if (!live) return;
      if (!r.ok) {
        return setLoad(
          r.status === 404 || r.status === 422
            ? { state: "not_found" }
            : { state: "error", failure: r },
        );
      }
      const editable = writer && (r.data.actions.edit || r.data.status === "revision_requested");
      let products: ProductOption[] | null = null;
      if (editable) {
        const p = await loadProducts();
        if (!live) return;
        if (!p.ok) return setLoad({ state: "error", failure: p });
        products = p.options;
      }
      setLoad({ state: "ready", q: r.data, products });
    })();
    return () => {
      live = false;
    };
  }, [quotationId, writer, epoch]);

  const reloadAll = () => {
    setLoad({ state: "loading" });
    setFlash(null);
    setRevising(false);
    setEpoch((e) => e + 1);
  };

  if (load.state === "loading") return <ScreenSkeleton label="Loading the quotation" />;
  if (load.state === "error") {
    return <LoadError failure={load.failure} what="this quotation" onRetry={reloadAll} />;
  }
  if (load.state === "not_found") {
    return (
      <NotFound
        title="We couldn't find that quotation"
        description={`${quotationId} isn't one of your company's quotations. A deleted draft can't be opened.`}
      />
    );
  }
  const q = load.q;
  const show = (next: SupplierQuotation, message: ReactNode) => {
    setRevising(false);
    setFlash(message);
    setLoad({ state: "ready", q: next, products: load.products });
    requestAnimationFrame(() => document.getElementById("quotation-heading")?.focus());
  };
  const editDraft = writer && q.status === "draft" && q.actions.edit && load.products;
  const revise = writer && revising && q.status === "revision_requested" && load.products;
  if (editDraft || revise) {
    return (
      <Composer
        key={`${epoch}-${q.status}`}
        mode={revise ? "revise" : "draft"}
        quotation={q}
        sourceRef={null}
        source={quotationSource(q)}
        initialValues={valuesFromTerms(q)}
        products={load.products ?? []}
        initialLock={
          q.quoteLock ? { reason: q.quoteLock.reason, message: q.quoteLock.message ?? null } : null
        }
        existing={null}
        flags={flags}
        onSubmitted={show}
        onReloadAll={reloadAll}
        {...(revise ? { onCancelRevise: () => setRevising(false) } : {})}
      />
    );
  }
  return (
    <QuotationView
      quotation={q}
      canWrite={writer}
      messages={flags.messages ? { workspaceKey: flags.workspaceKey, readOnly: flags.readOnly } : null}
      flash={flash}
      onChanged={show}
      onRevise={() => {
        setFlash(null);
        setRevising(true);
      }}
    />
  );
}

// ---- The composer -------------------------------------------------------------------------------------------------

type Mode = "new" | "draft" | "revise";

function Composer({
  mode,
  quotation,
  sourceRef,
  source,
  initialValues,
  products,
  initialLock,
  existing,
  flags,
  onSubmitted,
  onReloadAll,
  onCancelRevise,
}: {
  mode: Mode;
  quotation: SupplierQuotation | null;
  sourceRef: { rfqId: string } | { inquiryId: string } | null;
  source: SourceInfo;
  initialValues: FormValues;
  products: ProductOption[];
  initialLock: { reason: string; message: string | null } | null;
  existing: { id: string; status: string } | null;
  flags: ScreenFlags;
  onSubmitted: (q: SupplierQuotation, flash: ReactNode) => void;
  onReloadAll: () => void;
  onCancelRevise?: () => void;
}) {
  const router = useRouter();
  const [errors, setErrors] = useState<Errors>({});
  const [alert, setAlert] = useState<{ tone: "error" | "warning"; text: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [templateNote, setTemplateNote] = useState<string | null>(null);
  const conflictRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const freight = { freight: flags.freight };

  const applyIssues = useCallback((issues: readonly FieldIssue[]) => {
    const next = errorsFromIssues(issues);
    if (Object.keys(next).length) setErrors((e) => ({ ...e, ...next }));
    return next;
  }, []);

  const staticLock = initialLock;
  const draft = useQuotationDraft({
    initialQuotation: quotation,
    initialValues,
    source: sourceRef,
    freight: flags.freight,
    extraErrors: {},
    // Revisions are one request (SQT-07), not a stored draft; a locked source can't hold a draft (SQT-02 403).
    enabled: mode !== "revise" && !staticLock,
    onCreated: (q) => {
      window.history.replaceState(
        window.history.state,
        "",
        `${LIST_PATH}/${encodeURIComponent(q.id)}`,
      );
      // replaceState skips the route's metadata, so match the detail page's tab title (A11Y-10: "QT-1040 · Quotation").
      document.title = document.title.replace(/^New Quotation/, `${q.id} · Quotation`);
    },
    onIssues: applyIssues,
  });
  const v = draft.values;
  const q = draft.quotation;
  const lock =
    draft.status === "locked" && draft.failure
      ? { reason: draft.failure.reason ?? "", message: draft.failure.message }
      : mode === "revise"
        ? q && !q.actions.revise
          ? q.quoteLock
            ? { reason: q.quoteLock.reason, message: q.quoteLock.message ?? null }
            : staticLock
          : null
        : staticLock;
  const disabled = !!lock && (mode === "new" || draft.status === "locked");
  const blocked = draft.status === "conflict" || draft.status === "closed" || submitting;

  const dirty = draft.dirtyFields.length > 0;
  const { dialogProps, requestLeave } = useUnsavedChangesGuard(dirty && !submitting);

  useEffect(() => {
    if (draft.status === "conflict") conflictRef.current?.focus();
  }, [draft.status]);

  // ---- field plumbing ----------------------------------------------------------------------------------------
  const clearError = (k: FieldKey) =>
    setErrors((e) => {
      if (!e[k]) return e;
      const n = { ...e };
      delete n[k];
      return n;
    });
  const set = <K extends keyof FormValues>(
    k: K,
    value: FormValues[K],
    key: FieldKey = k as FieldKey,
  ) => {
    draft.setValues((prev) => ({ ...prev, [k]: value }));
    clearError(key);
  };
  /** Blur-first: this field's format error, then autosave (BR-GEN-13). */
  const blurField = (k: FieldKey) => {
    const e = fieldError(k, draft.values);
    setErrors((prev) => {
      const n = { ...prev };
      if (e) n[k] = e;
      else delete n[k];
      return n;
    });
    if (mode !== "revise") void draft.save();
  };

  const showErrors = (e: Errors) => {
    setErrors(e);
    const labels = Object.keys(e).map((k) => FIELD_LABELS[k as FieldKey]);
    setAlert({ tone: "error", text: `Check these fields: ${labels.join(", ")}.` });
    deferFocus(() => formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]'));
  };

  // ---- actions -------------------------------------------------------------------------------------------------
  const saveDraft = async () => {
    setAlert(null);
    const fe = allErrors(draft.values, { complete: false });
    if (Object.keys(fe).length) return showErrors(fe);
    await draft.save({ force: mode === "new" });
  };

  const submit = async () => {
    setAlert(null);
    const fe = allErrors(draft.values, { complete: true });
    if (Object.keys(fe).length) return showErrors(fe);
    setSubmitting(true);
    if (mode === "revise") {
      const cur = quotation!;
      const { body } = diffBody(valuesFromTerms(cur), draft.values, {}, freight);
      const r = await reviseQuotation(cur.id, body);
      setSubmitting(false);
      if (!r.ok) {
        if (r.status === 422 && r.issues.length && Object.keys(applyIssues(r.issues)).length) {
          return setAlert({ tone: "error", text: "Check the highlighted fields." });
        }
        return setAlert({ tone: "error", text: describeActionFailure(r, "submit the revision") });
      }
      return onSubmitted(
        r.data.quotation,
        `Version ${r.data.quotation.version} of ${cur.id} was sent.`,
      );
    }
    const s = await draft.save({ force: mode === "new" });
    const id = draft.idNow();
    if (s === "failed" || s === "invalid" || !id) {
      setSubmitting(false);
      if (draft.statusNow() === "error") {
        setAlert({
          tone: "error",
          text: "We couldn't save your latest changes, so the quotation wasn't submitted. Try again.",
        });
      }
      return;
    }
    const r = await submitQuotation(id);
    setSubmitting(false);
    if (!r.ok) {
      if (r.status === 422 && r.issues.length && Object.keys(applyIssues(r.issues)).length) {
        return setAlert({ tone: "error", text: "Check the highlighted fields." });
      }
      return setAlert({ tone: "error", text: describeActionFailure(r, "submit the quotation") });
    }
    draft.adopt(r.data);
    onSubmitted(r.data, `${r.data.id} was submitted.`);
  };

  // ---- display -------------------------------------------------------------------------------------------------
  const productOptions = useMemo<ComboboxOption[]>(() => {
    const opts = [{ value: CUSTOM, label: "Custom item (describe it in the notes)" }, ...products];
    if (v.product && !products.some((p) => p.value === v.product!.id)) {
      opts.push({ value: v.product.id, label: v.product.name });
    }
    return opts;
  }, [products, v.product]);
  const total = previewTotalMinor(v, freight);
  const defaultValidity = addDaysIso(todayUtc(), DEFAULT_VALIDITY_DAYS);
  const id = q?.id ?? null;
  const title = mode === "revise" ? "Revise Quotation" : "Quotation Composer";
  const submitLabel = mode === "revise" ? "Submit Revision" : "Submit Quotation";
  const canSubmit =
    mode === "revise" ? !!q?.actions.revise : mode === "new" ? !lock : !!q?.actions.submit;

  const railItems = [
    { label: source.kind === "rfq" ? "RFQ" : "Inquiry", value: source.id },
    { label: "Buyer", value: source.buyer },
    { label: "Product", value: v.product?.name ?? "Custom item" },
    { label: "Quantity", value: quantityText(v.quantity, v.unit.trim() || null) },
    { label: "Unit price", value: minorText(v.unitPriceMinor, v.currency) },
    {
      label: "Valid until",
      value: v.validUntil ? dateText(v.validUntil) : `${dateText(defaultValidity)} if left empty`,
    },
  ];

  return (
    <Frame>
      <Breadcrumbs
        linkComponent={Link}
        items={[
          { label: "Dashboard", href: "/supplier" },
          { label: "Quotations", href: LIST_PATH },
          { label: id ?? "New Quotation" },
        ]}
      />
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="t-h1 text-ink">{title}</h1>
          <p
            className="t-body-lg mt-1 text-ink-muted [overflow-wrap:anywhere]"
            data-testid="quotation-source-line"
          >
            Quoting on <RecordId id={source.id} />
            {[source.title, ...source.lines].filter(Boolean).map((x) => ` · ${x}`)}
          </p>
        </div>
        <div className="flex flex-col items-start gap-1 md:items-end">
          {q ? <QuotationStatusBadge status={q.status} data-testid="quotation-status" /> : null}
          {mode !== "revise" ? (
            <SaveState status={draft.status} savedAt={draft.savedAt} dirty={dirty} id={id} />
          ) : (
            <p className="t-small text-ink-muted">Version {(q?.version ?? 1) + 1} on submit</p>
          )}
        </div>
      </header>

      {lock ? <QuoteLockAlert message={lock.message} reason={lock.reason} /> : null}
      {existing && mode === "new" ? (
        <div data-testid="quotation-existing">
          <InlineAlert
            tone="info"
            action={
              <Button asChild variant="outline" size="sm">
                <Link href={`${LIST_PATH}/${encodeURIComponent(existing.id)}`}>
                  Open {existing.id}
                </Link>
              </Button>
            }
          >
            Your company already has quotation {existing.id} on this{" "}
            {source.kind === "rfq" ? "RFQ" : "inquiry"}.
          </InlineAlert>
        </div>
      ) : null}
      {mode === "revise" && q?.revisionRequest ? (
        <div data-testid="quotation-revision-request">
          <InlineAlert tone="info" title="The buyer asked for a revision">
            <span className="whitespace-pre-line">{q.revisionRequest.note}</span>
          </InlineAlert>
        </div>
      ) : null}
      {draft.status === "conflict" ? (
        <ConflictBanner
          ref={conflictRef}
          resource="this quotation draft"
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
          <div data-testid="quotation-closed-alert">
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
                : draft.failure.status === 403
                  ? describeFailure(draft.failure, "save")
                  : "It was submitted or changed elsewhere. Reload to see where it stands."}
            </InlineAlert>
          </div>
        )
      ) : null}
      {draft.status === "error" && draft.failure && draft.failure.status !== 422 ? (
        <div data-testid="quotation-save-error">
          <InlineAlert tone="warning">
            {describeFailure(draft.failure, "save")} Your changes stay on this page and we&apos;ll
            try saving again shortly.
          </InlineAlert>
        </div>
      ) : null}
      {alert ? (
        <div data-testid="quotation-alert">
          <InlineAlert tone={alert.tone} onDismiss={() => setAlert(null)}>
            {alert.text}
          </InlineAlert>
        </div>
      ) : null}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <form
          ref={formRef}
          noValidate
          aria-label={title}
          data-testid="quotation-form"
          className="flex min-w-0 flex-col gap-6"
          onSubmit={(e) => {
            e.preventDefault();
            if (canSubmit && !blocked) void submit();
          }}
        >
          <Card className="flex flex-col gap-5">
            <fieldset disabled={disabled} className="m-0 flex min-w-0 flex-col gap-5 border-0 p-0">
              <legend className="t-h3 mb-1 text-ink">Product and price</legend>
              <FormField
                label="Product"
                hint="One of your catalog products, or a custom item you describe in the notes."
                error={errors.product}
              >
                <Combobox
                  options={productOptions}
                  value={v.product?.id ?? CUSTOM}
                  onValueChange={(val) => {
                    const p =
                      val && val !== CUSTOM ? productOptions.find((o) => o.value === val) : null;
                    set("product", p ? { id: p.value, name: p.label } : null);
                    queueMicrotask(() => blurField("product"));
                  }}
                  placeholder="Search your products"
                  emptyText="No products match"
                />
              </FormField>
              <div className="grid gap-4 md:grid-cols-2">
                <FormField
                  label="Unit"
                  required
                  hint="For example pcs, kg or m."
                  error={errors.unit}
                >
                  <Input
                    value={v.unit}
                    maxLength={MAX_LENGTH.unit}
                    onChange={(e) => set("unit", e.target.value)}
                    onBlur={() => blurField("unit")}
                    data-testid="quotation-unit"
                  />
                </FormField>
                <FormField label="Currency" required>
                  <Select
                    value={v.currency}
                    onValueChange={(c) => {
                      draft.setValues((prev) => ({ ...prev, currency: c as Currency }));
                      queueMicrotask(() => blurField("unitPrice"));
                    }}
                    options={CURRENCIES.map((c) => ({ value: c, label: c }))}
                  />
                </FormField>
              </div>
              {/* Blur inside the price lines autosaves too (BR-GEN-13); focusout bubbles in React. */}
              <div
                onBlur={() => {
                  if (mode !== "revise") void draft.save();
                }}
              >
                <QuotationLineEditor
                  legend="Price"
                  currency={v.currency}
                  unit={v.unit.trim() || "unit"}
                  showFreight={flags.freight}
                  disabled={disabled}
                  value={{
                    quantity: v.quantity,
                    unitPriceMinor: v.unitPriceMinor === null ? null : BigInt(v.unitPriceMinor),
                    freightMinor: v.freightMinor === null ? null : BigInt(v.freightMinor),
                  }}
                  errors={{
                    ...(errors.quantity ? { quantity: errors.quantity } : {}),
                    ...(errors.unitPrice ? { unitPrice: errors.unitPrice } : {}),
                    ...(errors.freight ? { freight: errors.freight } : {}),
                  }}
                  onChange={(next) => {
                    draft.setValues((prev) => ({
                      ...prev,
                      quantity: next.quantity,
                      unitPriceMinor:
                        next.unitPriceMinor === null ? null : String(next.unitPriceMinor),
                      freightMinor:
                        next.freightMinor === null || next.freightMinor === undefined
                          ? null
                          : String(next.freightMinor),
                    }));
                    if (next.quantity !== v.quantity) clearError("quantity");
                    if (String(next.unitPriceMinor) !== String(v.unitPriceMinor))
                      clearError("unitPrice");
                  }}
                />
              </div>
            </fieldset>
          </Card>

          <Card className="flex flex-col gap-5">
            <fieldset disabled={disabled} className="m-0 flex min-w-0 flex-col gap-5 border-0 p-0">
              <legend className="t-h3 mb-1 text-ink">Terms</legend>
              <div className="grid gap-4 md:grid-cols-2">
                <FormField label="MOQ" optional hint="Minimum order quantity." error={errors.moq}>
                  <Input
                    inputMode="numeric"
                    value={v.moq}
                    onChange={(e) => set("moq", e.target.value)}
                    onBlur={() => blurField("moq")}
                  />
                </FormField>
                <FormField label="Lead time (days)" optional error={errors.leadTimeDays}>
                  <Input
                    inputMode="numeric"
                    value={v.leadTimeDays}
                    onChange={(e) => set("leadTimeDays", e.target.value)}
                    onBlur={() => blurField("leadTimeDays")}
                  />
                </FormField>
                <FormField label="Incoterm" optional error={errors.incoterm}>
                  <Select
                    value={v.incoterm || "none"}
                    onValueChange={(val) => {
                      set("incoterm", val === "none" ? "" : val);
                      queueMicrotask(() => blurField("incoterm"));
                    }}
                    options={[
                      { value: "none", label: "Not set" },
                      ...INCOTERMS.map((i) => ({ value: i, label: i })),
                    ]}
                  />
                </FormField>
                <FormField label="Port" optional hint="For example Chattogram." error={errors.port}>
                  <Input
                    value={v.port}
                    maxLength={MAX_LENGTH.port}
                    onChange={(e) => set("port", e.target.value)}
                    onBlur={() => blurField("port")}
                  />
                </FormField>
              </div>
              <FormField label="Payment terms" optional error={errors.paymentTerms}>
                <Input
                  value={v.paymentTerms}
                  maxLength={MAX_LENGTH.paymentTerms}
                  onChange={(e) => set("paymentTerms", e.target.value)}
                  onBlur={() => blurField("paymentTerms")}
                />
              </FormField>
              <FormField
                label="Quote valid until"
                optional
                hint={`Valid through the end of that day (UTC). Leave it empty to use ${DEFAULT_VALIDITY_DAYS} days from submission (${dateText(defaultValidity)} if you submit today).`}
                error={errors.validUntil}
              >
                <DatePicker
                  value={v.validUntil}
                  min={todayUtc()}
                  onValueChange={(d) => set("validUntil", d)}
                  onBlur={() => blurField("validUntil")}
                  data-testid="quotation-valid-until"
                />
              </FormField>
              {v.validUntil && !errors.validUntil ? (
                <div data-testid="quotation-validity-preview">
                  <ValidityChip until={v.validUntil} />
                </div>
              ) : null}
              <FormField
                label="Sample cost and time"
                optional
                hint="For example: USD 40 per sample, ready in 7 days."
                error={errors.sampleTerms}
              >
                <Input
                  value={v.sampleTerms}
                  maxLength={MAX_LENGTH.sampleTerms}
                  onChange={(e) => set("sampleTerms", e.target.value)}
                  onBlur={() => blurField("sampleTerms")}
                />
              </FormField>
              <FormField label="Notes to buyer" optional error={errors.notes}>
                <Textarea
                  value={v.notes}
                  rows={4}
                  maxLength={MAX_LENGTH.notes}
                  showCount
                  onChange={(e) => set("notes", e.target.value)}
                  onBlur={() => blurField("notes")}
                />
              </FormField>
            </fieldset>
          </Card>

          <Card className="flex flex-col gap-3">
            <h2 className="t-h3 text-ink">Attachments</h2>
            <p className="t-small text-ink-muted">
              PI draft, spec sheet or photos. PDF up to 20 MB, JPG, PNG or WEBP up to 10 MB.
            </p>
            {errors.attachments ? (
              <p role="alert" className="t-small text-error-strong">
                {errors.attachments}
              </p>
            ) : null}
            <AttachmentsField
              attachments={v.attachments}
              workspaceKey={flags.workspaceKey}
              disabled={disabled}
              onChange={(update) => {
                draft.setValues((prev) => ({ ...prev, attachments: update(prev.attachments) }));
                clearError("attachments");
                if (mode !== "revise") queueMicrotask(() => void draft.save());
              }}
            />
          </Card>

          <div
            className="flex flex-wrap items-center justify-end gap-2"
            data-testid="quotation-actions"
          >
            {mode === "revise" ? (
              <Button variant="ghost" onClick={() => onCancelRevise?.()} disabled={submitting}>
                Cancel
              </Button>
            ) : id && q?.actions.delete ? (
              <Button
                variant="ghost"
                iconLeft={<Trash2 aria-hidden="true" size={16} />}
                onClick={() => setDiscardOpen(true)}
                disabled={submitting}
                data-testid="quotation-discard"
              >
                Discard
              </Button>
            ) : (
              <Button
                variant="ghost"
                onClick={() => requestLeave(() => router.push(LIST_PATH))}
                data-testid="quotation-discard"
              >
                Discard
              </Button>
            )}
            {mode !== "revise" ? (
              <Button
                variant="secondary"
                onClick={() => void saveDraft()}
                loading={draft.status === "saving" && !submitting}
                disabled={disabled || blocked}
                data-testid="quotation-save-draft"
              >
                Save Draft
              </Button>
            ) : null}
            <Button
              type="submit"
              variant="primary"
              loading={submitting}
              disabled={!canSubmit || blocked || draft.status === "locked"}
              iconLeft={<Send aria-hidden="true" size={16} />}
              data-testid="quotation-submit"
            >
              {submitLabel}
            </Button>
          </div>
        </form>

        {/* The rail stays sticky on its own; with the Templates panel under it the column scrolls with the page. */}
        <div className={flags.freight && !flags.readOnly ? "flex min-w-0 flex-col gap-6" : "contents"}>
          <SummaryRail
            title="Quotation Summary"
            sticky={!(flags.freight && !flags.readOnly)}
            items={railItems}
            total={{
              label: "Total quoted",
              value: total === null ? null : minorText(String(total), v.currency),
            }}
            note="Buyers see your verification level, response rate and this quotation. After submission you can revise it if the buyer requests a revision."
          />
          {/* FF_QUOTATION_TEMPLATES (B-08): the same flag as the freight line. Writers only (view-as is read-only). */}
          {flags.freight && !flags.readOnly ? (
            <>
              {templateNote ? (
                <div data-testid="template-applied" aria-live="polite">
                  <InlineAlert tone="info" onDismiss={() => setTemplateNote(null)}>
                    {templateNote}
                  </InlineAlert>
                </div>
              ) : null}
              <TemplatesPanel
                disabled={disabled || blocked}
                currentTerms={() => templateTermsFromValues(draft.values, { freight: flags.freight, today: todayUtc() })}
                onUse={(t) => {
                  const { values, skipped } = applyTemplate(draft.values, t.terms, {
                    freight: flags.freight,
                    today: todayUtc(),
                  });
                  draft.setValues(() => values);
                  setErrors({});
                  setTemplateNote(
                    `Terms from “${t.name}” filled in. Check them before you submit.` +
                      (skipped.includes("freight")
                        ? " Its freight is in another currency, so it was left out."
                        : ""),
                  );
                  if (mode !== "revise") queueMicrotask(() => void draft.save());
                }}
              />
            </>
          ) : null}
        </div>
      </div>

      <UnsavedChangesDialog {...dialogProps} />
      {id ? (
        <DeleteDraftDialog
          open={discardOpen}
          onOpenChange={setDiscardOpen}
          quotationId={id}
          onDeleted={() => {
            router.push(`${LIST_PATH}?tab=draft`);
          }}
        />
      ) : null}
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
              data-testid="quotation-keep-mine"
            >
              Keep My Changes
            </Button>
          </div>
        }
      >
        {draft.latest ? (
          <CompareList latest={valuesFromTerms(draft.latest)} mine={v} />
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

function fieldDisplay(k: FieldKey, x: FormValues): ReactNode {
  switch (k) {
    case "product":
      return x.product?.name ?? "Custom item";
    case "quantity":
      return quantityText(x.quantity, null);
    case "unitPrice":
      return minorText(x.unitPriceMinor, x.currency);
    case "freight":
      return minorText(x.freightMinor, x.currency);
    case "validUntil":
      return dateText(x.validUntil);
    case "attachments":
      return x.attachments.map((a) => a.fileName).join(", ") || null;
    default:
      return x[k].trim() || null;
  }
}

function CompareList({ latest, mine }: { latest: FormValues; mine: FormValues }) {
  const keys = changedFields(latest, mine);
  return (
    <FieldDiffList label="Your changes compared with the latest version" changedCount={keys.length}>
      {keys.map((k) => (
        <FieldDiff
          key={k}
          label={FIELD_LABELS[k]}
          current={fieldDisplay(k, latest)}
          proposed={fieldDisplay(k, mine)}
          currentLabel="Latest version"
          proposedLabel="Your changes"
          changed
        />
      ))}
    </FieldDiffList>
  );
}

/** "QT-1042 · Saved · 10:42" (BR-GEN-13), "Saving…", "Unsaved changes" or "Not saved yet". */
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
        : status === "error" || status === "locked"
          ? "Not saved"
          : dirty
            ? "Unsaved changes"
            : savedAt
              ? `Saved · ${formatClock(savedAt, tz)}`
              : id
                ? "Draft saved"
                : "Not saved yet";
  return (
    <p
      className="t-small flex items-center gap-2 text-ink-muted"
      data-testid="quotation-save-state"
    >
      {id ? <span className="t-body-strong text-ink">{id}</span> : null}
      <span>{text}</span>
      <SaveAnnouncer status={status} dirty={dirty} saved={savedAt !== null} />
    </p>
  );
}
