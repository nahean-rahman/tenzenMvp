"use client";
import { Send } from "lucide-react";
import { useState } from "react";
import { requiredDocumentKinds } from "@tenzen/shared";
import { Button, FormField, InlineAlert, RadioGroup, Textarea } from "@tenzen/ui";
import {
  describeFailure,
  submitVerification,
  type ApiFailure,
  type RequestableLevel,
  type SupplierVerification,
} from "../api";
import { docLabel, levelLabel } from "../copy";

const LEVELS: RequestableLevel[] = ["verified", "verified_exporter", "audited"];

/**
 * "Submit for Review" (VER-05) for a case that has not been submitted yet. Owner only
 * (`supplier.verification.submit`); other roles see why the button is unavailable.
 */
export function SubmitPanel({
  verification,
  canSubmit,
  onSubmitted,
  onFailure,
}: {
  verification: SupplierVerification;
  canSubmit: boolean;
  onSubmitted: (v: SupplierVerification) => void;
  onFailure: (f: ApiFailure) => void;
}) {
  const [level, setLevel] = useState<RequestableLevel>(verification.levelRequested);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const noteError = note.length > 1000 ? "Use at most 1,000 characters." : undefined;

  const submit = async () => {
    if (noteError) return;
    setBusy(true);
    setError(null);
    setMissing([]);
    const r = await submitVerification({
      levelRequested: level,
      ...(note.trim() ? { note: note.trim() } : {}),
    });
    setBusy(false);
    if (r.ok) return onSubmitted(r.data);
    if (r.status === 422 && r.issues.some((i) => i.code === "missing_document")) {
      setMissing(r.issues.filter((i) => i.code === "missing_document").map((i) => i.message));
      return;
    }
    if (r.status === 409 || r.status === 401) return onFailure(r);
    setError(describeFailure(r));
  };

  return (
    <div className="flex flex-col gap-4" data-testid="verification-submit-panel">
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
      <FormField label="Note to the verification team" optional error={noteError}>
        <Textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
      </FormField>
      {missing.length ? (
        <InlineAlert tone="error" title="Upload these documents before submitting:">
          <ul className="mt-1 list-disc pl-5">
            {missing.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </InlineAlert>
      ) : null}
      {error ? <InlineAlert tone="error">{error}</InlineAlert> : null}
      <div>
        <Button
          variant="primary"
          size="lg"
          loading={busy}
          iconLeft={<Send aria-hidden="true" size={18} />}
          onClick={() => void submit()}
          {...(canSubmit
            ? {}
            : { disabledReason: "Only the company Owner can submit for review." })}
          data-testid="verification-submit"
        >
          Submit for Review
        </Button>
      </div>
    </div>
  );
}
