"use client";
// Draft autosave for the quotation composer (BR-GEN-13 "drafts autosave every 10 s and on blur"), following the RFQ
// wizard's pattern (components/rfq/use-rfq-draft.ts) for the quotation contract. The first save creates the draft
// (SQT-02 with its RFQ or inquiry; the server prefills the omitted fields from the source); later saves send only the
// fields changed since the last acknowledged save (SQT-04) with the ADR-005 `editVersion`. Saves run one at a time.
// A 409 stale_version stops autosaving and hands the screen a reload / keep-my-changes choice; a 403 quote lock
// (BR-VER-13) stops it and shows the server's reason; a 422 shows the server's field messages and is not resent until
// the values change.
import { useCallback, useEffect, useRef, useState } from "react";
import {
  createQuotation,
  getQuotation,
  updateQuotation,
  type ApiFailure,
  type FieldIssue,
  type QuotationFieldsBody,
  type SupplierQuotation,
} from "./api";
import {
  acknowledge,
  allErrors,
  changedFields,
  createBody,
  diffBody,
  mergeLocal,
  valuesFromTerms,
  type Errors,
  type FieldKey,
  type FormValues,
} from "./quotation-model";

export const AUTOSAVE_INTERVAL_MS = 10_000;

/** The 403 reasons that mean "this company can't quote this source" (SQT-02/05, RfqQuoteLock). */
export const LOCK_REASONS = [
  "supplier_not_verified",
  "verified_exporter_required",
  "supplier_suspended",
] as const;

export type SaveStatus =
  | "idle" // nothing saved yet in this visit
  | "saving"
  | "saved"
  | "error" // retried on the next tick (network, 5xx, 429) or after a change (422)
  | "conflict" // 409 stale_version: waiting for the person's choice
  | "locked" // 403 quote lock: the company can't quote this source (reason in `failure`)
  | "closed"; // no longer an editable draft (409 invalid_state_transition, 404) or the session ended

export type SaveOutcome = "saved" | "unchanged" | "invalid" | "failed";

export interface DraftApi {
  values: FormValues;
  setValues: (update: (prev: FormValues) => FormValues) => void;
  quotation: SupplierQuotation | null;
  status: SaveStatus;
  savedAt: Date | null;
  failure: ApiFailure | null;
  dirtyFields: FieldKey[];
  /** Saves now (queued behind a running save); `force` creates the draft even without changes. */
  save: (opts?: { force?: boolean }) => Promise<SaveOutcome>;
  latest: SupplierQuotation | null;
  reloadLatest: () => Promise<void>;
  keepMine: () => Promise<void>;
  resolving: boolean;
  /** Replaces the stored copy after an action outside the hook (submit). */
  adopt: (q: SupplierQuotation) => void;
  idNow: () => string | null;
  statusNow: () => SaveStatus;
}

export function useQuotationDraft(opts: {
  initialQuotation: SupplierQuotation | null;
  initialValues: FormValues;
  /** The source of a new draft (SQT-02 needs exactly one). */
  source: { rfqId: string } | { inquiryId: string } | null;
  freight: boolean;
  extraErrors: Errors;
  onCreated: (q: SupplierQuotation) => void;
  onIssues: (issues: readonly FieldIssue[]) => void;
  enabled: boolean;
}): DraftApi {
  const [values, setValuesState] = useState<FormValues>(opts.initialValues);
  const [saved, setSaved] = useState<FormValues>(() =>
    opts.initialQuotation ? valuesFromTerms(opts.initialQuotation) : opts.initialValues,
  );
  const [quotation, setQuotation] = useState<SupplierQuotation | null>(opts.initialQuotation);
  const [status, setStatus] = useState<SaveStatus>("idle");
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [latest, setLatest] = useState<SupplierQuotation | null>(null);
  const [resolving, setResolving] = useState(false);

  const valuesRef = useRef(values);
  const savedRef = useRef(saved);
  const quotationRef = useRef(quotation);
  const statusRef = useRef(status);
  const extraRef = useRef(opts.extraErrors);
  const blockedRef = useRef<string | null>(null);
  const queue = useRef<Promise<SaveOutcome>>(Promise.resolve("unchanged"));
  const cfg = useRef({
    onCreated: opts.onCreated,
    onIssues: opts.onIssues,
    source: opts.source,
    freight: opts.freight,
  });
  useEffect(() => {
    extraRef.current = opts.extraErrors;
    cfg.current = {
      onCreated: opts.onCreated,
      onIssues: opts.onIssues,
      source: opts.source,
      freight: opts.freight,
    };
  });

  const setValues = useCallback((update: (prev: FormValues) => FormValues) => {
    const next = update(valuesRef.current);
    valuesRef.current = next;
    setValuesState(next);
  }, []);
  const putSaved = (v: FormValues) => {
    savedRef.current = v;
    setSaved(v);
  };
  const putQuotation = (q: SupplierQuotation | null) => {
    quotationRef.current = q;
    setQuotation(q);
  };
  const putStatus = (s: SaveStatus) => {
    statusRef.current = s;
    setStatus(s);
  };

  const runSave = useCallback(async (force: boolean): Promise<SaveOutcome> => {
    const st = statusRef.current;
    if (st === "conflict" || st === "closed" || st === "locked") return "failed";
    const cur = valuesRef.current;
    const errors: Errors = { ...allErrors(cur, { complete: false }), ...extraRef.current };
    const existing = quotationRef.current;
    const freight = { freight: cfg.current.freight };
    let body: QuotationFieldsBody;
    let fields: FieldKey[];
    if (!existing) {
      const source = cfg.current.source;
      if (!source) return "failed";
      if (!force && !changedFields(savedRef.current, cur).length) return "unchanged";
      ({ body, fields } = createBody(cur, errors, freight));
      body = { ...source, ...body } as QuotationFieldsBody;
    } else {
      ({ body, fields } = diffBody(savedRef.current, cur, errors, freight));
      if (!fields.length) return "unchanged";
    }
    const sig = JSON.stringify(body);
    if (blockedRef.current === sig) return "invalid";
    putStatus("saving");
    const r = existing
      ? await updateQuotation(existing.id, { ...body, editVersion: existing.editVersion })
      : await createQuotation(body as Parameters<typeof createQuotation>[0]);
    if (r.ok) {
      blockedRef.current = null;
      putQuotation(r.data);
      putSaved(acknowledge(savedRef.current, cur, fields));
      setFailure(null);
      setSavedAt(new Date());
      putStatus("saved");
      if (!existing) cfg.current.onCreated(r.data);
      return "saved";
    }
    setFailure(r);
    if (r.status === 409 && r.reason === "stale_version") {
      putStatus("conflict");
      if (existing) {
        const l = await getQuotation(existing.id);
        if (l.ok) setLatest(l.data);
      }
      return "failed";
    }
    if (r.status === 403 && (LOCK_REASONS as readonly string[]).includes(r.reason ?? "")) {
      putStatus("locked");
      return "failed";
    }
    if (r.status === 401 || r.status === 403 || r.status === 404 || r.status === 409) {
      putStatus("closed");
      return "failed";
    }
    if (r.status === 422) {
      blockedRef.current = sig;
      cfg.current.onIssues(r.issues);
      putStatus("error");
      return "invalid";
    }
    putStatus("error");
    return "failed";
  }, []);

  const save = useCallback(
    (o: { force?: boolean } = {}) => {
      const run = () => runSave(!!o.force);
      const next = queue.current.then(run, run);
      queue.current = next;
      return next;
    },
    [runSave],
  );

  // BR-GEN-13: every 10 s while something changed.
  const enabled = opts.enabled;
  useEffect(() => {
    if (!enabled) return;
    const t = setInterval(() => {
      if (changedFields(savedRef.current, valuesRef.current).length) void save();
    }, AUTOSAVE_INTERVAL_MS);
    return () => clearInterval(t);
  }, [enabled, save]);

  const reloadLatest = useCallback(async () => {
    const cur = quotationRef.current;
    if (!cur) return;
    setResolving(true);
    const r = await getQuotation(cur.id);
    setResolving(false);
    if (!r.ok) {
      setFailure(r);
      return;
    }
    const v = valuesFromTerms(r.data);
    putQuotation(r.data);
    putSaved(v);
    valuesRef.current = v;
    setValuesState(v);
    setLatest(null);
    setFailure(null);
    blockedRef.current = null;
    setSavedAt(new Date(r.data.updatedAt));
    putStatus(r.data.status === "draft" ? "saved" : "closed");
  }, []);

  const keepMine = useCallback(async () => {
    const cur = quotationRef.current;
    if (!cur) return;
    setResolving(true);
    const r = await getQuotation(cur.id);
    if (!r.ok) {
      setResolving(false);
      setFailure(r);
      return;
    }
    const base = valuesFromTerms(r.data);
    const merged = mergeLocal(base, savedRef.current, valuesRef.current);
    putQuotation(r.data);
    putSaved(base);
    valuesRef.current = merged;
    setValuesState(merged);
    setLatest(null);
    setFailure(null);
    blockedRef.current = null;
    putStatus("idle");
    await save();
    setResolving(false);
  }, [save]);

  const adopt = useCallback((q: SupplierQuotation) => {
    putQuotation(q);
    const v = valuesFromTerms(q);
    putSaved(v);
    valuesRef.current = v;
    setValuesState(v);
  }, []);

  return {
    values,
    setValues,
    quotation,
    status,
    savedAt,
    failure,
    dirtyFields: changedFields(saved, values),
    save,
    latest,
    reloadLatest,
    keepMine,
    resolving,
    adopt,
    idNow: () => quotationRef.current?.id ?? null,
    statusNow: () => statusRef.current,
  };
}
