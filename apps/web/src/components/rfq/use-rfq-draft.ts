"use client";
// Draft autosave for the RFQ wizard (BR-GEN-13 "drafts autosave every 10 s and on blur", BR-RFQ-16). The first save
// creates the draft (RFQ-01, once the product name is valid: it is the one field RFQ-01 needs); later saves send only
// the fields changed since the last acknowledged save (RFQ-02) with the ADR-005 `version`. Saves run one at a time.
// A 409 stale_version stops autosaving and hands the screen a reload / keep-my-changes choice; a 422 shows the
// server's field messages and is not resent until the values change.
import { useCallback, useEffect, useRef, useState } from "react";
import { createRfq, getRfq, updateRfq, type ApiFailure, type FieldIssue, type Rfq } from "./api";
import {
  acknowledge,
  changedFields,
  createBody,
  diffBody,
  fieldError,
  mergeLocal,
  stepErrors,
  valuesFromRfq,
  type Errors,
  type FieldKey,
  type FormValues,
} from "./rfq-model";

export const AUTOSAVE_INTERVAL_MS = 10_000;

export type SaveStatus =
  | "idle" // nothing saved yet in this visit
  | "saving"
  | "saved"
  | "error" // retried on the next tick (network, 5xx, 429) or after a change (422)
  | "conflict" // 409 stale_version: waiting for the person's choice
  | "closed"; // the RFQ is no longer an editable draft (409 invalid_state_transition) or the session ended

export type SaveOutcome = "saved" | "unchanged" | "needs_title" | "invalid" | "failed";

export interface DraftApi {
  values: FormValues;
  setValues: (update: (prev: FormValues) => FormValues) => void;
  rfq: Rfq | null;
  status: SaveStatus;
  savedAt: Date | null;
  failure: ApiFailure | null;
  /** Fields with unsaved changes. */
  dirtyFields: FieldKey[];
  /** Saves now (queued behind a running save). */
  save: () => Promise<SaveOutcome>;
  /** The latest stored copy after a conflict (for the comparison), null until fetched. */
  latest: Rfq | null;
  /** Conflict: discard this page's unsaved edits and load the latest version. */
  reloadLatest: () => Promise<void>;
  /** Conflict: apply this page's unsaved edits on top of the latest version and save them. */
  keepMine: () => Promise<void>;
  resolving: boolean;
  /** The draft id and save status right now (for code that runs after an await). */
  idNow: () => string | null;
  statusNow: () => SaveStatus;
}

export function useRfqDraft(opts: {
  initialRfq: Rfq | null;
  initialValues: FormValues;
  /** Extra client-side errors that block a field from saving (e.g. unparseable money text). */
  extraErrors: Errors;
  onCreated: (rfq: Rfq) => void;
  onIssues: (issues: readonly FieldIssue[]) => void;
  /** Autosave runs only while enabled (e.g. not after publish). */
  enabled: boolean;
}): DraftApi {
  const [values, setValuesState] = useState<FormValues>(opts.initialValues);
  // The last values the server acknowledged (the stored copy). A new form starts from its prefilled values, so a
  // pre-selection alone is not "unsaved changes"; the first save still sends them (createBody diffs from empty).
  const [saved, setSaved] = useState<FormValues>(() =>
    opts.initialRfq ? valuesFromRfq(opts.initialRfq) : opts.initialValues,
  );
  const [rfq, setRfq] = useState<Rfq | null>(opts.initialRfq);
  const [status, setStatus] = useState<SaveStatus>("idle");
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [latest, setLatest] = useState<Rfq | null>(null);
  const [resolving, setResolving] = useState(false);

  // Refs hold the values a queued save reads when it runs (not when it was queued).
  const valuesRef = useRef(values);
  const savedRef = useRef(saved);
  const rfqRef = useRef(rfq);
  const statusRef = useRef(status);
  const extraRef = useRef(opts.extraErrors);
  const blockedRef = useRef<string | null>(null);
  const queue = useRef<Promise<SaveOutcome>>(Promise.resolve("unchanged"));
  const cbs = useRef({ onCreated: opts.onCreated, onIssues: opts.onIssues });
  useEffect(() => {
    extraRef.current = opts.extraErrors;
    cbs.current = { onCreated: opts.onCreated, onIssues: opts.onIssues };
  });

  const setValues = useCallback((update: (prev: FormValues) => FormValues) => {
    // Applied to the ref first, so a save queued right after a change (blur, select) already sees it.
    const next = update(valuesRef.current);
    valuesRef.current = next;
    setValuesState(next);
  }, []);
  const putSaved = (v: FormValues) => {
    savedRef.current = v;
    setSaved(v);
  };
  const putRfq = (r: Rfq | null) => {
    rfqRef.current = r;
    setRfq(r);
  };
  const putStatus = (s: SaveStatus) => {
    statusRef.current = s;
    setStatus(s);
  };

  const runSave = useCallback(async (): Promise<SaveOutcome> => {
    if (statusRef.current === "conflict" || statusRef.current === "closed") return "failed";
    const cur = valuesRef.current;
    const errors: Errors = { ...stepErrors("all", cur, { complete: false }), ...extraRef.current };
    const existing = rfqRef.current;
    let body: Record<string, unknown>;
    let fields: FieldKey[];
    if (!existing) {
      if (cur.title.trim() === "" || fieldError("title", cur)) return "needs_title";
      ({ body, fields } = createBody(cur, errors));
    } else {
      ({ body, fields } = diffBody(savedRef.current, cur, errors));
      if (!fields.length) return "unchanged";
    }
    const sig = JSON.stringify(body);
    if (blockedRef.current === sig) return "invalid";
    putStatus("saving");
    const r = existing
      ? await updateRfq(existing.id, { ...body, version: existing.version } as Parameters<
          typeof updateRfq
        >[1])
      : await createRfq(body as Parameters<typeof createRfq>[0]);
    if (r.ok) {
      blockedRef.current = null;
      putRfq(r.data);
      putSaved(acknowledge(savedRef.current, cur, fields));
      setFailure(null);
      setSavedAt(new Date());
      putStatus("saved");
      if (!existing) cbs.current.onCreated(r.data);
      return "saved";
    }
    setFailure(r);
    if (r.status === 409 && r.reason === "stale_version") {
      putStatus("conflict");
      // Fetch the latest copy now so "Compare" can show it; a failure leaves the plain reload choice.
      if (existing) {
        const l = await getRfq(existing.id);
        if (l.ok) setLatest(l.data);
      }
      return "failed";
    }
    if (
      r.status === 401 ||
      r.status === 404 ||
      (r.status === 409 && r.reason !== "stale_version")
    ) {
      putStatus("closed");
      return "failed";
    }
    if (r.status === 422) {
      blockedRef.current = sig;
      cbs.current.onIssues(r.issues);
      putStatus("error");
      return "invalid";
    }
    putStatus("error");
    return "failed";
  }, []);

  const save = useCallback(() => {
    const next = queue.current.then(runSave, runSave);
    queue.current = next;
    return next;
  }, [runSave]);

  // BR-GEN-13: every 10 s while something changed.
  const enabled = opts.enabled;
  useEffect(() => {
    if (!enabled) return;
    const t = setInterval(() => {
      if (changedFields(savedRef.current, valuesRef.current).length || !rfqRef.current) void save();
    }, AUTOSAVE_INTERVAL_MS);
    return () => clearInterval(t);
  }, [enabled, save]);

  const reloadLatest = useCallback(async () => {
    const cur = rfqRef.current;
    if (!cur) return;
    setResolving(true);
    const r = await getRfq(cur.id);
    setResolving(false);
    if (!r.ok) {
      setFailure(r);
      return;
    }
    const v = valuesFromRfq(r.data);
    putRfq(r.data);
    putSaved(v);
    valuesRef.current = v;
    setValuesState(v);
    setLatest(null);
    setFailure(null);
    blockedRef.current = null;
    setSavedAt(new Date(r.data.updatedAt));
    putStatus("saved");
  }, []);

  const keepMine = useCallback(async () => {
    const cur = rfqRef.current;
    if (!cur) return;
    setResolving(true);
    const r = await getRfq(cur.id);
    if (!r.ok) {
      setResolving(false);
      setFailure(r);
      return;
    }
    const base = valuesFromRfq(r.data);
    const merged = mergeLocal(base, savedRef.current, valuesRef.current);
    putRfq(r.data);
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

  return {
    values,
    setValues,
    rfq,
    status,
    savedAt,
    failure,
    dirtyFields: changedFields(saved, values),
    save,
    latest,
    reloadLatest,
    keepMine,
    resolving,
    idNow: () => rfqRef.current?.id ?? null,
    statusNow: () => statusRef.current,
  };
}
