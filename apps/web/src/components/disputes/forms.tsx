"use client";
// Inline forms shared by the party case view (WF-105) and the staff case (WF-073 / WF-108): the reply composer of the
// 3-way thread (DSP-05/06, ADSP-11 with the internal-note switch, BR-DSP-07) and the add-evidence form (DSP-07/08,
// ADSP-12). Each validates against the contract's limits before sending, shows the server's answer inline, clears
// itself after success and guards unsaved text (WF-119).
import { useId, useRef, useState } from "react";
import {
  Button,
  Checkbox,
  FormField,
  Textarea,
  UnsavedChangesDialog,
  useUnsavedChangesGuard,
  type UploadItem,
} from "@tenzen/ui";
import type { ApiFailure } from "./api";
import { EvidenceUploader, MAX_MESSAGE_FILES, evidenceState } from "./parts";

const MESSAGE_MAX = 5000;
const NOTE_MAX = 1000;

function uploadProblem(items: readonly UploadItem[]): string | null {
  const s = evidenceState(items);
  if (s.uploading) return "Wait for the files to finish uploading.";
  if (s.failed) return "Remove or retry the files that failed to upload.";
  return null;
}

/** The thread composer. `allowInternal` adds the staff "Internal note" switch (never shown to parties). */
export function MessageComposer({
  workspaceKey,
  onSend,
  describe,
  allowInternal = false,
  label = "Reply",
  hint,
  testId = "dispute-composer",
}: {
  workspaceKey: string | null;
  onSend: (body: string, uploadIds: string[], internal: boolean) => Promise<ApiFailure | null>;
  describe: (f: ApiFailure) => string;
  allowInternal?: boolean;
  label?: string;
  hint?: string;
  testId?: string;
}) {
  const [body, setBody] = useState("");
  const [internal, setInternal] = useState(false);
  const [files, setFiles] = useState<readonly UploadItem[]>([]);
  const [resetKey, setResetKey] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  const dirty = body.trim() !== "" || files.length > 0;
  const guard = useUnsavedChangesGuard(dirty && !busy);

  const submit = async () => {
    const t = body.trim();
    if (!t) {
      setError(internal ? "Write the note first." : "Write a message first.");
      ref.current?.focus();
      return;
    }
    if (t.length > MESSAGE_MAX) {
      setError(`Use ${MESSAGE_MAX.toLocaleString("en-US")} characters or fewer.`);
      ref.current?.focus();
      return;
    }
    const up = uploadProblem(files);
    if (up) {
      setFormError(up);
      return;
    }
    setBusy(true);
    setError(null);
    setFormError(null);
    const f = await onSend(t, evidenceState(files).uploadIds, internal);
    setBusy(false);
    if (!f) {
      setBody("");
      setFiles([]);
      setResetKey((k) => k + 1);
      setInternal(false);
      return;
    }
    const own = f.status === 422 ? f.issues.find((i) => /(^|\.)body$/.test(i.path)) : undefined;
    if (own) {
      setError(own.message);
      ref.current?.focus();
    } else setFormError(describe(f));
  };

  return (
    <form
      noValidate
      aria-labelledby={`${id}-h`}
      data-testid={testId}
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <h3 id={`${id}-h`} className="sr-only">
        {label}
      </h3>
      <FormField
        label={internal ? "Internal note" : label}
        required
        {...(hint ? { hint } : {})}
        error={error}
      >
        <Textarea
          ref={ref}
          value={body}
          rows={4}
          maxLength={MESSAGE_MAX}
          onChange={(e) => {
            setBody(e.target.value);
            if (error) setError(null);
          }}
          data-testid={`${testId}-body`}
        />
      </FormField>
      {allowInternal ? (
        <div data-testid={`${testId}-internal`}>
          <Checkbox
            name="internal"
            label="Internal note (staff only)"
            hint="Buyer and supplier never see internal notes."
            checked={internal}
            onCheckedChange={(c) => setInternal(c === true)}
          />
        </div>
      ) : null}
      <EvidenceUploader
        workspaceKey={workspaceKey}
        onChange={setFiles}
        resetKey={resetKey}
        label="attachments"
        maxFiles={MAX_MESSAGE_FILES}
        testId={`${testId}-upload`}
        disabled={busy}
      />
      <p className="t-small text-ink-muted">Up to {MAX_MESSAGE_FILES} attachments.</p>
      {formError ? (
        <p role="alert" className="t-body text-error-strong" data-testid={`${testId}-error`}>
          {formError}
        </p>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="submit" variant="primary" loading={busy} data-testid={`${testId}-send`}>
          {internal ? "Add Internal Note" : "Send Message"}
        </Button>
      </div>
      <UnsavedChangesDialog {...guard.dialogProps} formName={label} />
    </form>
  );
}

/** Add evidence: 1–10 `dispute_evidence` uploads and an optional note (≤ 1,000). */
export function EvidenceForm({
  workspaceKey,
  onSubmit,
  describe,
  testId = "evidence-form",
}: {
  workspaceKey: string | null;
  onSubmit: (uploadIds: string[], note: string) => Promise<ApiFailure | null>;
  describe: (f: ApiFailure) => string;
  testId?: string;
}) {
  const [files, setFiles] = useState<readonly UploadItem[]>([]);
  const [note, setNote] = useState("");
  const [resetKey, setResetKey] = useState(0);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = files.length > 0 || note.trim() !== "";
  const guard = useUnsavedChangesGuard(dirty && !busy);

  const submit = async () => {
    const s = evidenceState(files);
    if (s.uploadIds.length === 0 && !s.uploading) {
      setFormError("Add at least one file.");
      return;
    }
    const up = uploadProblem(files);
    if (up) {
      setFormError(up);
      return;
    }
    if (note.trim().length > NOTE_MAX) {
      setFormError(`Keep the note to ${NOTE_MAX.toLocaleString("en-US")} characters or fewer.`);
      return;
    }
    setBusy(true);
    setFormError(null);
    const f = await onSubmit(s.uploadIds, note.trim());
    setBusy(false);
    if (!f) {
      setFiles([]);
      setNote("");
      setResetKey((k) => k + 1);
      return;
    }
    setFormError(describe(f));
  };

  return (
    <form
      noValidate
      data-testid={testId}
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <EvidenceUploader
        workspaceKey={workspaceKey}
        onChange={setFiles}
        resetKey={resetKey}
        label="evidence files"
        testId={`${testId}-upload`}
        disabled={busy}
      />
      <p className="t-small text-ink-muted">
        Photos, receiving reports, packing lists. JPG, PNG or WebP up to 10 MB, PDF up to 20 MB; up
        to 10 files.
      </p>
      <FormField label="Note" optional hint="What the files show.">
        <Textarea
          value={note}
          rows={2}
          maxLength={NOTE_MAX}
          onChange={(e) => setNote(e.target.value)}
          data-testid={`${testId}-note`}
        />
      </FormField>
      {formError ? (
        <p role="alert" className="t-body text-error-strong" data-testid={`${testId}-error`}>
          {formError}
        </p>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="submit" variant="secondary" loading={busy} data-testid={`${testId}-submit`}>
          Add Evidence
        </Button>
      </div>
      <UnsavedChangesDialog {...guard.dialogProps} formName="Add evidence" />
    </form>
  );
}
