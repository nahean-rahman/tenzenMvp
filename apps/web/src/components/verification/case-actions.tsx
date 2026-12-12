"use client";
import { Check, CircleAlert, UserPlus } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { focusAfter, focusFirstInvalid } from "@/lib/focus-after";
import {
  DATA_MATCH_FIELDS,
  DATA_MATCH_MARKS,
  type DataMatchField,
  type DataMatchMark,
  caseApproveSchema,
  caseRejectSchema,
  documentDecisionSchema,
  escalateSchema,
  noteCreateSchema,
  requestInfoSchema,
} from "@tenzen/shared";
import {
  Badge,
  Button,
  Checkbox,
  ConfirmDialog,
  Dialog,
  FormField,
  InlineAlert,
  Input,
  RadioGroup,
  Select,
  Textarea,
  UnsavedChangesDialog,
  useToast,
  useUnsavedChangesGuard,
} from "@tenzen/ui";
import {
  addNote,
  approveCase,
  assignCase,
  decideDocument,
  describeFailure,
  escalateCase,
  isSessionFailure,
  rejectCase,
  requestInfo,
  updateDataMatch,
  type ApiFailure,
  type ApiResult,
  type CaseDetail,
  type InternalNote,
  type RequestableLevel,
  type StaffUser,
  type VerificationDocument,
} from "./api";
import { INFO_TEMPLATES, REJECT_REASON_LABELS, dateText, docKindLabel, levelLabel } from "./labels";

const REASON_OPTIONS = Object.entries(REJECT_REASON_LABELS).map(([value, label]) => ({ value, label }));
const LEVEL_ORDER: RequestableLevel[] = ["verified", "verified_exporter", "audited"];

/** Zod issues → { field: message } (first message per field), the same schemas the API validates with. */
function issuesOf(r: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }) {
  const out: Record<string, string> = {};
  for (const i of r.error?.issues ?? []) {
    const k = String(i.path[0] ?? "form");
    out[k] ??= i.message;
  }
  return out;
}

/** API 422 issues → { field: message }. */
function apiIssues(f: ApiFailure): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of f.issues) out[i.path.split(".")[0] ?? "form"] ??= i.message;
  return out;
}

/** Results of a write the workspace reacts to: new case data, a conflict (reload), or a session problem. */
export interface WriteHandlers {
  onCase: (c: CaseDetail) => void;
  onConflict: (f: ApiFailure) => void;
  onSessionExpired: () => void;
  /** Refetch quietly (after a document decision, which returns the document only). */
  onRefresh: () => void;
}

/** Shared failure routing for every console write. Returns field errors for 422, else null. */
function useFailureRouting(h: WriteHandlers) {
  const toast = useToast();
  return (f: ApiFailure, what: string): Record<string, string> | null => {
    if (isSessionFailure(f)) {
      h.onSessionExpired();
      return null;
    }
    if (f.status === 422) return apiIssues(f);
    if (f.status === 409 && (f.reason === "stale_version" || f.reason === "invalid_state_transition")) {
      h.onConflict(f);
      return null;
    }
    if (f.status === 409 && f.reason === "requirements_not_met") {
      const kinds = Array.isArray(f.details.missingKinds) ? (f.details.missingKinds as string[]) : [];
      return {
        form: `Approve every required document first${kinds.length ? `: ${kinds.map(docKindLabel).join(", ")}` : ""}.`,
      };
    }
    if (f.status === 403) {
      toast.toast({ tone: "error", title: `You can't ${what}`, description: "Your staff role doesn't allow this action." });
      return null;
    }
    toast.toast({ tone: "error", title: `Couldn't ${what}`, description: describeFailure(f) });
    return null;
  };
}

// ---- per-document decisions (VCASE-05) ------------------------------------------------------------------------

/** Approve · Reject with reason · Request additional information, for the document in the viewer (spec 06 §5). */
export function DocumentDecisions({
  caseDetail,
  doc,
  handlers,
}: {
  caseDetail: CaseDetail;
  doc: VerificationDocument;
  handlers: WriteHandlers;
}) {
  const toast = useToast();
  const route = useFailureRouting(handlers);
  const [busy, setBusy] = useState<string | null>(null);
  const [mode, setMode] = useState<"reject" | "request_info" | null>(null);
  const [reasonCode, setReasonCode] = useState("");
  const [comment, setComment] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const canDecide = caseDetail.allowedActions.includes("approve");
  const canReviewAtAll = caseDetail.allowedActions.length > 0;
  const reason = !canReviewAtAll
    ? "Your staff role can view verification but not decide."
    : ["submitted", "resubmitted"].includes(caseDetail.status)
      ? "Start the review to decide documents."
      : "Documents are decided while the case is in review or escalated.";

  const dialogBodyRef = useRef<HTMLDivElement>(null);
  const submit = async (decision: "approve" | "reject" | "request_info") => {
    const body = {
      decision,
      // Security M-3: the file the reviewer is looking at; the server answers 409 if it was replaced meanwhile.
      ...(doc.uploadId ? { uploadId: doc.uploadId } : {}),
      ...(decision === "reject" && reasonCode ? { reasonCode: reasonCode as never } : {}),
      ...(decision !== "approve" && comment.trim() ? { comment: comment.trim() } : {}),
    };
    const v = documentDecisionSchema.safeParse(body);
    if (!v.success) {
      setErrors(issuesOf(v));
      focusFirstInvalid(() => dialogBodyRef.current);
      return;
    }
    setBusy(decision);
    const r = await decideDocument(caseDetail.id, doc.id, v.data);
    setBusy(null);
    if (!r.ok) {
      const e = route(r, "record the decision");
      if (e) {
        setErrors(e);
        focusFirstInvalid(() => dialogBodyRef.current);
      }
      return;
    }
    setMode(null);
    setComment("");
    setReasonCode("");
    setErrors({});
    toast.toast({
      tone: "success",
      title:
        decision === "approve"
          ? `${docKindLabel(doc.kind)} approved`
          : decision === "reject"
            ? `${docKindLabel(doc.kind)} rejected`
            : `Information requested for ${docKindLabel(doc.kind)}`,
    });
    handlers.onRefresh();
  };

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-line p-4" data-testid="doc-decisions">
      <p className="t-body-strong text-ink">Decide this document</p>
      {/* UX-23: say why the three actions are unavailable, not only in their tooltips. */}
      {canDecide ? null : (
        <p className="t-small text-ink-muted" data-testid="doc-decisions-reason">
          {reason}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="secondary"
          iconLeft={<Check aria-hidden="true" size={14} />}
          loading={busy === "approve"}
          {...(canDecide ? {} : { disabledReason: reason })}
          disabled={doc.status === "approved" && canDecide}
          onClick={() => void submit("approve")}
          data-testid="doc-approve"
        >
          Approve Document
        </Button>
        <Button
          size="sm"
          variant="outline"
          {...(canDecide ? {} : { disabledReason: reason })}
          onClick={() => {
            setMode("reject");
            setErrors({});
          }}
          data-testid="doc-reject"
        >
          Reject with Reason
        </Button>
        <Button
          size="sm"
          variant="outline"
          {...(canDecide ? {} : { disabledReason: reason })}
          onClick={() => {
            setMode("request_info");
            setErrors({});
          }}
          data-testid="doc-request-info"
        >
          Request Information
        </Button>
      </div>
      <Dialog
        open={mode !== null}
        onOpenChange={(o) => !o && setMode(null)}
        title={mode === "reject" ? `Reject ${docKindLabel(doc.kind)}?` : `Request information on ${docKindLabel(doc.kind)}`}
        description={
          mode === "reject"
            ? "The supplier sees the reason and your comment and can upload a new file."
            : "The supplier sees your message and can upload a new file with a note."
        }
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={() => setMode(null)} disabled={busy !== null}>
              Cancel
            </Button>
            <Button
              variant={mode === "reject" ? "danger" : "primary"}
              loading={busy === mode}
              onClick={() => mode && void submit(mode)}
              data-testid="doc-decision-confirm"
            >
              {mode === "reject" ? "Reject Document" : "Send Request"}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4" ref={dialogBodyRef}>
          {mode === "reject" ? (
            // Radio buttons, not a Select: the Select popover renders under the dialog overlay (packages/ui z-index).
            <FormField label="Reason" required error={errors.reasonCode ? "Choose a reason." : undefined}>
              <RadioGroup options={REASON_OPTIONS} value={reasonCode} onValueChange={setReasonCode} />
            </FormField>
          ) : null}
          <FormField
            label={mode === "reject" ? "Comment to supplier" : "Message to supplier"}
            required={mode === "request_info" || reasonCode === "other"}
            optional={mode === "reject" && reasonCode !== "other"}
            error={errors.comment}
          >
            <Textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={3} maxLength={2000} showCount />
          </FormField>
          {errors.form ? <InlineAlert tone="error">{errors.form}</InlineAlert> : null}
        </div>
      </Dialog>
    </div>
  );
}

// ---- assign (VCASE-04) ----------------------------------------------------------------------------------------

export function AssignPanel({
  caseDetail,
  userId,
  reviewers,
  handlers,
}: {
  caseDetail: CaseDetail;
  userId: string;
  reviewers: ApiResult<StaffUser[]> | null;
  handlers: WriteHandlers;
}) {
  const toast = useToast();
  const route = useFailureRouting(handlers);
  const [busy, setBusy] = useState<"me" | "other" | null>(null);
  const [other, setOther] = useState("");
  const [error, setError] = useState<string | null>(null);
  const canAssign = caseDetail.allowedActions.includes("assign");
  const isNew = caseDetail.status === "submitted" || caseDetail.status === "resubmitted";
  const mine = caseDetail.assignee?.id === userId;

  const run = async (to: string, which: "me" | "other") => {
    setBusy(which);
    setError(null);
    const r = await assignCase(caseDetail.id, to);
    setBusy(null);
    if (!r.ok) {
      const e = route(r, "assign the case");
      if (e) setError(e.assigneeUserId ?? e.form ?? Object.values(e)[0] ?? null);
      return;
    }
    handlers.onCase(r.data);
    setOther("");
    toast.toast({
      tone: "success",
      title: isNew ? "Review started" : "Case reassigned",
      description: `Assigned to ${r.data.assignee?.name ?? "the reviewer"}.`,
    });
  };

  const options = reviewers?.ok
    ? reviewers.data.filter((u) => u.id !== caseDetail.assignee?.id).map((u) => ({ value: u.id, label: u.name }))
    : [];

  return (
    <div className="flex flex-col gap-3" data-testid="assign-panel">
      <p className="t-body text-ink">
        <span className="t-body-strong">Assignee: </span>
        <span data-testid="case-assignee">{caseDetail.assignee?.name ?? "Unassigned"}</span>
        {mine ? <span className="text-ink-muted"> (you)</span> : null}
      </p>
      {canAssign ? (
        <>
          {/* B1 (QA M1): a resubmitted case stays assigned to its reviewer, who must be able to start the review again. */}
          {!mine || isNew ? (
            <Button
              variant={isNew ? "primary" : "outline"}
              size="sm"
              iconLeft={<UserPlus aria-hidden="true" size={14} />}
              loading={busy === "me"}
              onClick={() => void run(userId, "me")}
              data-testid="assign-me"
              className="self-start"
            >
              {isNew ? "Start Review" : "Assign to Me"}
            </Button>
          ) : null}
          {reviewers && !reviewers.ok ? (
            <p className="t-small text-ink-muted">The reviewer list couldn&apos;t load; you can still assign yourself.</p>
          ) : options.length > 0 ? (
            <div className="flex flex-wrap items-end gap-2">
              <FormField label="Reassign to" className="min-w-52 flex-1" error={error ?? undefined}>
                <Select options={options} value={other} onValueChange={setOther} placeholder="Choose a reviewer" />
              </FormField>
              <Button
                size="md"
                variant="outline"
                loading={busy === "other"}
                {...(other ? {} : { disabledReason: "Choose a reviewer first." })}
                onClick={() => other && void run(other, "other")}
                data-testid="assign-other"
              >
                Assign
              </Button>
            </div>
          ) : error ? (
            <p role="alert" className="t-small text-error-strong">
              {error}
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

// ---- case decision (VCASE-06..09) -----------------------------------------------------------------------------

type Decision = "approve" | "request_info" | "reject" | "escalate";

/**
 * WF-062 / WF-086 "Decision" card: Approve level · Request more information · Reject (reason code) · Escalate (reason
 * + assignee, BR-VER-07/23). Validated with the API's own schemas, confirmed with the WF-118 dialog, guarded by the
 * WF-119 unsaved-changes dialog while a note is typed.
 */
export function DecisionPanel({
  caseDetail,
  partialApprove,
  reviewers,
  userId,
  handlers,
}: {
  caseDetail: CaseDetail;
  partialApprove: boolean;
  reviewers: ApiResult<StaffUser[]> | null;
  userId: string;
  handlers: WriteHandlers;
}) {
  const toast = useToast();
  const route = useFailureRouting(handlers);
  const allowed = caseDetail.allowedActions;
  const requested = (caseDetail.levelRequested && caseDetail.levelRequested !== "unverified"
    ? caseDetail.levelRequested
    : "verified") as RequestableLevel;
  const levels = partialApprove ? LEVEL_ORDER.slice(0, LEVEL_ORDER.indexOf(requested) + 1) : [requested];

  const options = useMemo(() => {
    const out: { value: Decision; label: string }[] = [];
    if (allowed.includes("approve")) out.push({ value: "approve", label: `Approve — ${levelLabel(requested)}` });
    if (allowed.includes("request_info")) out.push({ value: "request_info", label: "Request more information" });
    if (allowed.includes("reject")) out.push({ value: "reject", label: "Reject" });
    if (allowed.includes("escalate")) out.push({ value: "escalate", label: "Escalate" });
    return out;
  }, [allowed, requested]);

  const [decisionState, setDecision] = useState<Decision | "">("");
  const [level, setLevel] = useState<RequestableLevel>(requested);
  const [note, setNote] = useState("");
  const [template, setTemplate] = useState("");
  const [docKinds, setDocKinds] = useState<string[]>([]);
  const [reasonCode, setReasonCode] = useState("");
  const [assignee, setAssignee] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirm, setConfirm] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  // A decision that the case no longer allows (status changed) reads as none chosen.
  const decision = decisionState && options.some((o) => o.value === decisionState) ? decisionState : "";

  const dirty = note.trim().length > 0 || reasonCode !== "" || assignee !== "" || docKinds.length > 0;
  const guard = useUnsavedChangesGuard(dirty);

  const reset = () => {
    setDecision("");
    setNote("");
    setTemplate("");
    setDocKinds([]);
    setReasonCode("");
    setAssignee("");
    setErrors({});
    setLevel(requested);
  };

  if (options.length === 0) {
    const why =
      allowed.length === 0
        ? "Your staff role can view this case but can't decide it."
        : caseDetail.status === "submitted" || caseDetail.status === "resubmitted"
          ? "Start the review (assign the case) before deciding."
          : caseDetail.status === "approved" || caseDetail.status === "rejected"
            ? "This case is closed. Its decision is in the history."
            : caseDetail.status === "info_requested"
              ? "Waiting for the supplier to resubmit. You can still escalate or add notes."
              : "No decision is available in this status.";
    return (
      <p className="t-body text-ink-muted" data-testid="decision-unavailable">
        {why}
      </p>
    );
  }

  /** Builds and validates the body for the chosen decision; returns null (and sets errors) when invalid. */
  const build = () => {
    if (!decision) {
      setErrors({ decision: "Choose a decision." });
      return null;
    }
    let r;
    if (decision === "approve") {
      r = caseApproveSchema.safeParse({ level, ...(note.trim() ? { note: note.trim() } : {}) });
      if (r.success && level !== requested && !note.trim()) {
        setErrors({ note: "Tell the supplier why a lower level was granted." });
        return null;
      }
    } else if (decision === "request_info") {
      r = requestInfoSchema.safeParse({
        message: note,
        ...(docKinds.length ? { documentKinds: docKinds } : {}),
        ...(template && template !== "custom" ? { template } : {}),
      });
    } else if (decision === "reject") {
      r = caseRejectSchema.safeParse({ reasonCode: reasonCode || undefined, comment: note });
    } else {
      r = escalateSchema.safeParse({ reason: note, assigneeUserId: assignee || undefined });
    }
    if (!r.success) {
      const e = issuesOf(r);
      // Map schema field names onto the one text box each decision uses.
      const textKey = { approve: "note", request_info: "message", reject: "comment", escalate: "reason" }[decision];
      if (e[textKey]) e.note = e[textKey] === "Required" ? "Add a note." : e[textKey];
      if (e.assigneeUserId) e.assignee = "Choose who takes the escalated case.";
      if (e.reasonCode) e.reasonCode = "Choose a reason.";
      setErrors(e);
      return null;
    }
    setErrors({});
    return r.data;
  };

  const perform = async () => {
    const body = build();
    if (!body || !decision) return;
    let r: ApiResult<CaseDetail>;
    if (decision === "approve") r = await approveCase(caseDetail.id, body as never);
    else if (decision === "request_info") r = await requestInfo(caseDetail.id, body as never);
    else if (decision === "reject") r = await rejectCase(caseDetail.id, body as never);
    else r = await escalateCase(caseDetail.id, body as never);
    if (!r.ok) {
      const e = route(r, "record the decision");
      if (e) {
        if (e.message || e.comment || e.reason) e.note = e.message ?? e.comment ?? e.reason ?? "";
        if (e.assigneeUserId) e.assignee = e.assigneeUserId;
        setErrors(e);
        focusFirstInvalid(() => formRef.current);
      }
      return;
    }
    const titles: Record<Decision, string> = {
      approve: `Approved: ${levelLabel(level)}`,
      request_info: "More information requested",
      reject: "Case rejected",
      escalate: "Case escalated",
    };
    reset();
    handlers.onCase(r.data);
    // A11Y-04: the panel is rebuilt for the new status (or replaced by text), so focus moves to the Decision heading.
    focusAfter(() => document.getElementById("decision-h"));
    toast.toast({
      tone: "success",
      title: titles[decision],
      description: decision === "escalate" ? undefined : "The supplier has been notified.",
    });
  };

  const noteLabel =
    decision === "approve"
      ? "Note to supplier"
      : decision === "escalate"
        ? "Reason for escalating"
        : decision === "reject"
          ? "Comment to supplier"
          : "Message to supplier";
  const noteRequired = decision === "request_info" || decision === "reject" || decision === "escalate" || (decision === "approve" && level !== requested);
  const escalateOptions = reviewers?.ok
    ? reviewers.data.map((u) => ({ value: u.id, label: `${u.name}${u.id === userId ? " (you)" : ""}` }))
    : [];
  const confirmCopy: Record<Decision, { title: string; body: string; label: string; tone: "default" | "danger" }> = {
    approve: {
      title: `Approve ${caseDetail.supplier.legalName} as ${levelLabel(level)}?`,
      body:
        caseDetail.pendingChanges && Object.keys(caseDetail.pendingChanges).length
          ? "The badge is granted, the supplier is notified and the held legal changes are applied to the live profile."
          : "The badge is granted and the supplier is notified.",
      label: "Approve Level",
      tone: "default",
    },
    request_info: {
      title: "Send the information request?",
      body: "The case moves to Info Requested and the supplier is notified with your message.",
      label: "Send Request",
      tone: "default",
    },
    reject: {
      title: `Reject the case for ${caseDetail.supplier.legalName}?`,
      body: "The supplier is notified with the reason. A rejected case is final.",
      label: "Reject Case",
      tone: "danger",
    },
    escalate: {
      title: "Escalate this case?",
      body: "The case moves to Escalated and the person you chose is notified.",
      label: "Escalate Case",
      tone: "default",
    },
  };

  return (
    <form
      ref={formRef}
      className="flex flex-col gap-4"
      data-testid="decision-panel"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (build()) setConfirm(true);
        // A11Y-08: one or more errors are shown; focus the first invalid control.
        else focusFirstInvalid(() => formRef.current);
      }}
    >
      <FormField label="Decision" required error={errors.decision}>
        <RadioGroup
          options={options}
          value={decision}
          onValueChange={(v) => {
            setDecision(v as Decision);
            setErrors({});
          }}
        />
      </FormField>

      {decision === "approve" && levels.length > 1 ? (
        <FormField label="Level to grant" required hint="A lower level needs a note to the supplier (BR-VER-21).">
          <Select
            options={levels.map((l) => ({ value: l, label: levelLabel(l) }))}
            value={level}
            onValueChange={(v) => setLevel(v as RequestableLevel)}
          />
        </FormField>
      ) : null}

      {decision === "request_info" ? (
        <>
          <FormField label="Template" optional hint="Fills the message; you can edit it.">
            <Select
              options={INFO_TEMPLATES.map((t) => ({ value: t.value, label: t.label }))}
              value={template}
              onValueChange={(v) => {
                setTemplate(v);
                const t = INFO_TEMPLATES.find((x) => x.value === v);
                if (t && t.message) setNote(t.message);
              }}
              placeholder="Choose a template"
            />
          </FormField>
          {caseDetail.documents.some((d) => d.status === "pending_review") ? (
            <fieldset className="flex flex-col gap-2">
              <legend className="t-body-strong mb-1 text-ink">Documents to replace (optional)</legend>
              {[...new Set(caseDetail.documents.filter((d) => d.status === "pending_review").map((d) => d.kind))].map((k) => (
                <Checkbox
                  key={k}
                  label={docKindLabel(k)}
                  checked={docKinds.includes(k)}
                  onCheckedChange={(c) => setDocKinds((xs) => (c === true ? [...xs, k] : xs.filter((x) => x !== k)))}
                />
              ))}
            </fieldset>
          ) : null}
        </>
      ) : null}

      {decision === "reject" ? (
        <FormField label="Reason" required error={errors.reasonCode}>
          <Select options={REASON_OPTIONS} value={reasonCode} onValueChange={setReasonCode} placeholder="Choose a reason" />
        </FormField>
      ) : null}

      {decision === "escalate" ? (
        <FormField
          label="Escalate to"
          required
          hint="A Super Admin or Verification team member (BR-VER-23)."
          error={errors.assignee}
        >
          <Select
            options={escalateOptions}
            value={assignee}
            onValueChange={setAssignee}
            placeholder={reviewers && !reviewers.ok ? "Reviewer list unavailable" : "Choose a reviewer"}
            disabled={!reviewers?.ok}
          />
        </FormField>
      ) : null}

      {decision ? (
        <FormField label={noteLabel} required={noteRequired} optional={!noteRequired} error={errors.note}>
          <Textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={3}
            maxLength={decision === "request_info" ? 4000 : decision === "escalate" ? 1000 : 2000}
            showCount
            data-testid="decision-note"
          />
        </FormField>
      ) : null}

      {errors.form ? (
        <InlineAlert tone="error" title="Can't approve yet">
          <span className="inline-flex items-start gap-2" data-testid="decision-form-error">
            <CircleAlert aria-hidden="true" size={16} className="mt-0.5 shrink-0" />
            {errors.form}
          </span>
        </InlineAlert>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" data-testid="decision-submit">
          {decision === "approve"
            ? "Approve"
            : decision === "request_info"
              ? "Request Information"
              : decision === "reject"
                ? "Reject"
                : decision === "escalate"
                  ? "Escalate"
                  : "Continue"}
        </Button>
        {dirty ? (
          <Button type="button" variant="ghost" onClick={reset}>
            Clear
          </Button>
        ) : null}
      </div>
      <p className="t-small text-ink-muted">Target: decision within 3 business days of submission.</p>

      {decision ? (
        <ConfirmDialog
          open={confirm}
          onOpenChange={setConfirm}
          title={confirmCopy[decision].title}
          description={confirmCopy[decision].body}
          confirmLabel={confirmCopy[decision].label}
          tone={confirmCopy[decision].tone}
          onConfirm={perform}
        />
      ) : null}
      <UnsavedChangesDialog {...guard.dialogProps} formName="Decision" />
    </form>
  );
}

// ---- compliance notes (VCASE-10) ------------------------------------------------------------------------------

export function NotesPanel({
  caseDetail,
  handlers,
}: {
  caseDetail: CaseDetail;
  handlers: WriteHandlers;
}) {
  const toast = useToast();
  const route = useFailureRouting(handlers);
  const [added, setAdded] = useState<InternalNote[]>([]);
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canNote = caseDetail.allowedActions.includes("note");
  // Notes added here show at once; once the case reloads they come from the server list (no duplicates).
  const notes = [...added.filter((n) => !caseDetail.notes.some((x) => x.id === n.id)), ...caseDetail.notes];

  const save = async () => {
    const v = noteCreateSchema.safeParse({ body });
    if (!v.success) {
      setError("Write the note first.");
      return;
    }
    setBusy(true);
    const r = await addNote(caseDetail.id, v.data.body);
    setBusy(false);
    if (!r.ok) {
      const e = route(r, "add the note");
      if (e) setError(e.body ?? Object.values(e)[0] ?? null);
      return;
    }
    setAdded((n) => [r.data, ...n]);
    setBody("");
    setError(null);
    toast.toast({ tone: "success", title: "Compliance note added" });
  };

  return (
    <div className="flex flex-col gap-4" data-testid="notes-panel">
      {canNote ? (
        <div className="flex flex-col gap-2">
          <FormField label="Add a compliance note" hint="Staff only. The supplier never sees notes." error={error ?? undefined}>
            <Textarea value={body} onChange={(e) => setBody(e.target.value)} rows={3} maxLength={5000} data-testid="note-body" />
          </FormField>
          <Button size="sm" variant="outline" loading={busy} onClick={() => void save()} className="self-start" data-testid="note-save">
            Add Note
          </Button>
        </div>
      ) : null}
      {notes.length === 0 ? (
        <p className="t-body text-ink-muted" data-testid="notes-empty">
          No compliance notes yet.
        </p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-3 p-0" aria-label="Compliance notes">
          {notes.map((n) => (
            <li key={n.id} className="rounded-md border border-line bg-surface px-3 py-2" data-testid="note-item">
              <p className="t-body whitespace-pre-wrap text-ink">{n.body}</p>
              <p className="t-small mt-1 text-ink-muted">
                {n.author.name} · <time dateTime={n.createdAt}>{dateText(n.createdAt)}</time>
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---- WF-086 Data Match (VCASE-15, B-22) -----------------------------------------------------------------------

const DATA_MATCH_LABELS: Record<DataMatchField, string> = {
  legal_name: "Legal name",
  trade_license_number: "Trade License number",
  trade_license_expiry: "Trade License expiry",
  tin_bin: "TIN / BIN",
  erc_number: "ERC number",
  registration_number: "Registration number",
  address: "Address",
};

/** What the supplier entered for a Data Match field (company profile, SUP-02 / SONB-03). */
export function supplierEnteredValue(c: CaseDetail, field: DataMatchField): string | null {
  const legal = c.supplier.legal;
  const a = c.supplier.address;
  switch (field) {
    case "legal_name":
      return c.supplier.legalName || null;
    case "trade_license_number":
      return legal?.tradeLicense?.number ?? null;
    case "trade_license_expiry":
      return legal?.tradeLicense?.expiresAt ? dateText(legal.tradeLicense.expiresAt) : null;
    case "tin_bin":
      return legal?.tinBin ?? null;
    case "erc_number":
      return legal?.erc?.number ?? null;
    case "registration_number":
      return legal?.registrationNumber ?? null;
    case "address":
      return [a.addressLine, a.area, a.district, a.division, a.postcode].filter(Boolean).join(", ") || null;
  }
}

/** The rows WF-086 shows: ERC only when it was entered or the requested level needs it. */
export function dataMatchFields(c: CaseDetail): DataMatchField[] {
  const exporter = c.levelRequested === "verified_exporter" || c.levelRequested === "audited";
  return DATA_MATCH_FIELDS.filter((f) => f !== "erc_number" || exporter || !!c.supplier.legal?.erc || !!c.dataMatch?.erc_number);
}

/**
 * WF-086 "Data Match" (B-22 / BR-VER-17, approved D-31): the supplier-entered value beside the value the reviewer reads
 * off the document, and the reviewer's Match / Check mark. Manual only: nothing is compared automatically, no OCR and
 * no registry lookup. Editable while the case allows `data_match` (in review); read-only otherwise.
 */
export function DataMatchPanel({ caseDetail: c, handlers }: { caseDetail: CaseDetail; handlers: WriteHandlers }) {
  const route = useFailureRouting(handlers);
  const editable = c.allowedActions.includes("data_match");
  const [drafts, setDrafts] = useState<Partial<Record<DataMatchField, string>>>({});
  const [busy, setBusy] = useState<DataMatchField | null>(null);
  const [errors, setErrors] = useState<Partial<Record<DataMatchField, string>>>({});

  const save = async (field: DataMatchField, change: { documentValue?: string | null; mark?: DataMatchMark | null }) => {
    setBusy(field);
    const r = await updateDataMatch(c.id, { field, ...change });
    setBusy(null);
    if (!r.ok) {
      const e = route(r, "save the data match");
      if (e) setErrors((x) => ({ ...x, [field]: e.documentValue ?? e.mark ?? Object.values(e)[0] ?? "Check this value." }));
      return;
    }
    setErrors((x) => ({ ...x, [field]: undefined }));
    setDrafts((d) => ({ ...d, [field]: undefined }));
    handlers.onCase(r.data);
  };

  return (
    // UX-38: below 512 px of its own width each row stacks into a card, so nothing scrolls sideways inside the card.
    <div className="relative @container" data-testid="data-match">
      <table className="w-full border-collapse text-left">
        <caption className="sr-only">Data match: supplier-entered details and the values on the documents</caption>
        <thead className="@max-lg:sr-only">
          <tr className="border-b border-line">
            <th scope="col" className="t-label-caps py-2 pr-3 text-ink-muted uppercase">Field</th>
            <th scope="col" className="t-label-caps py-2 pr-3 text-ink-muted uppercase">Supplier entered</th>
            <th scope="col" className="t-label-caps py-2 pr-3 text-ink-muted uppercase">Document (reviewer)</th>
            <th scope="col" className="t-label-caps py-2 text-ink-muted uppercase">Mark</th>
          </tr>
        </thead>
        <tbody className="@max-lg:flex @max-lg:flex-col @max-lg:gap-2">
          {dataMatchFields(c).map((field) => {
            const row = c.dataMatch?.[field];
            const label = DATA_MATCH_LABELS[field];
            const submitted = supplierEnteredValue(c, field);
            const draft = drafts[field] ?? row?.documentValue ?? "";
            const mark = row?.mark ?? null;
            const commitValue = () => {
              const v = (drafts[field] ?? "").trim();
              if (drafts[field] === undefined || v === (row?.documentValue ?? "")) return;
              void save(field, { documentValue: v || null });
            };
            const toggle = (m: DataMatchMark) => {
              const v = (drafts[field] ?? row?.documentValue ?? "").trim();
              void save(field, { mark: mark === m ? null : m, ...(drafts[field] !== undefined ? { documentValue: v || null } : {}) });
            };
            return (
              <tr
                key={field}
                className="border-b border-line align-top last:border-b-0 @max-lg:flex @max-lg:flex-col @max-lg:gap-1 @max-lg:rounded-md @max-lg:border @max-lg:p-3 @max-lg:last:border-b"
                data-match={mark ?? "unmarked"}
                data-field={field}
                data-testid="data-match-row"
              >
                <th scope="row" className="t-body py-2 pr-3 font-normal text-ink @max-lg:p-0 @max-lg:font-semibold">
                  {label}
                </th>
                <td className="t-body py-2 pr-3 text-ink @max-lg:p-0" data-testid="data-match-submitted">
                  <span className="t-small text-ink-muted @lg:hidden">Supplier entered: </span>
                  {submitted ?? <span className="text-ink-muted">Not entered</span>}
                </td>
                <td className="t-body py-2 pr-3 text-ink @max-lg:p-0">
                  {editable ? (
                    <FormField label={`${label} on the document`} error={errors[field]} className="[&>label]:sr-only">
                      <Input
                        value={draft}
                        maxLength={300}
                        placeholder="Type what the document shows"
                        disabled={busy === field}
                        onChange={(e) => setDrafts((d) => ({ ...d, [field]: e.target.value }))}
                        onBlur={(e) => {
                          // Moving to this row's Match / Check sends the value with the mark (one request, no race).
                          const next = e.relatedTarget as HTMLElement | null;
                          if (next?.closest("tr") === e.currentTarget.closest("tr") && next?.dataset.markButton) return;
                          commitValue();
                        }}
                        data-testid="data-match-document-input"
                      />
                    </FormField>
                  ) : (
                    <>
                      <span className="t-small text-ink-muted @lg:hidden">Document: </span>
                      {row?.documentValue ?? <span className="text-ink-muted">Not recorded</span>}
                    </>
                  )}
                </td>
                <td className="t-body py-2 text-ink @max-lg:p-0">
                  {editable ? (
                    <div className="flex flex-wrap gap-2" role="group" aria-label={`Mark ${label}`}>
                      {DATA_MATCH_MARKS.map((m) => (
                        <Button
                          key={m}
                          size="sm"
                          variant={mark === m ? "primary" : "outline"}
                          aria-pressed={mark === m}
                          loading={busy === field}
                          onClick={() => toggle(m)}
                          data-testid={`data-match-mark-${m}`}
                          data-mark-button="true"
                        >
                          {m === "match" ? "Match" : "Check"}
                        </Button>
                      ))}
                    </div>
                  ) : mark === "match" ? (
                    <Badge tone="success">Match</Badge>
                  ) : mark === "check" ? (
                    <Badge tone="warning">Check</Badge>
                  ) : (
                    <span className="t-small text-ink-muted">Not marked</span>
                  )}
                  {row ? (
                    <p className="t-small mt-1 text-ink-muted" data-testid="data-match-marked-by">
                      {row.markedBy.name}, {dateText(row.markedAt)}
                    </p>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
