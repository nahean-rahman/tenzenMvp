"use client";
// WF-098 shipment Exception and incident records (spec 06 §10; ASHP-02 `exceptionFlag` / `incidents`, ASHP-06, ASHP-07).
// - FF_ORDER_EXCEPTION_RULES (B-84, BR-ORD-33): Operations set the shipment Exception flag (customs hold, lost, damaged)
//   with a reason and clear it with a resolution note; the flag card shows who set it and why.
// - FF_SHIPMENT_INCIDENTS (B-32, BR-SHP-09): setting the flag also opens an EXC- incident with type, severity, impact,
//   evidence (staff-only `delivery_evidence` uploads) and the Incident Timeline (opened, updated, comment, resolved);
//   Operations add timeline entries, change the impact or severity, and resolve it.
// Every control follows the server's ASHP-02 `actions` (`openException`, `resolveException`; admin.shipments.manage).
// Both flags off: nothing here renders and ASHP-06/07 answer 404.
import { useState } from "react";
import { SHIPMENT_EXCEPTION_SEVERITIES, SHIPMENT_EXCEPTION_TYPES } from "@tenzen/shared";
import {
  Badge,
  Button,
  Card,
  DateText,
  DEFAULT_FILE_RULES,
  FileUpload,
  FormField,
  Input,
  RecordId,
  Select,
  StatusTimeline,
  useToast,
  type BadgeTone,
  type UploadItem,
} from "@tenzen/ui";
import { uploadFile } from "@/components/supplier/api";
import { fieldErrors } from "../common/api";
import { ReasonDialog } from "../common/ui";
import {
  openShipmentException,
  updateShipmentException,
  type Shipment,
  type ShipmentException,
} from "../orders/api";
import { Field } from "../orders/shared";

type ExceptionType = (typeof SHIPMENT_EXCEPTION_TYPES)[number];
type Severity = (typeof SHIPMENT_EXCEPTION_SEVERITIES)[number];

export const EXCEPTION_TYPE_LABEL: Record<ExceptionType, string> = {
  customs_hold: "Customs hold",
  lost: "Lost",
  damaged: "Damaged",
};
const SEVERITY_LABEL: Record<Severity, string> = { low: "Low", medium: "Medium", high: "High" };
const SEVERITY_TONE: Record<Severity, BadgeTone> = { low: "neutral", medium: "warning", high: "error" };
const TIMELINE_LABEL = {
  opened: "Exception opened",
  updated: "Incident updated",
  comment: "Update added",
  resolved: "Exception resolved",
} as const;
const MAX_EVIDENCE = 5;

/** With FF_SHIPMENT_INCIDENTS on the API returns `incidents` as an array (else null). */
export const incidentsOn = (s: Shipment) => Array.isArray(s.incidents);
/** The exception ASHP-07 resolves: the open incident with incidents on, else the flag (`current`). */
const openIncidentOf = (s: Shipment) => s.incidents?.find((i) => i.status === "open") ?? null;

// ---- Set Exception (ASHP-06) ------------------------------------------------------------------------------------------
export function OpenExceptionDialog({
  s,
  onClose,
  onDone,
}: {
  s: Shipment;
  onClose: () => void;
  onDone: (e: ShipmentException) => void;
}) {
  const incidents = incidentsOn(s);
  const [type, setType] = useState<ExceptionType | "">("");
  const [severity, setSeverity] = useState<Severity>("medium");
  const [impact, setImpact] = useState("");
  const [evidence, setEvidence] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const onItems = (items: readonly UploadItem[]) => {
    setEvidence(items.filter((i) => i.status === "done" && i.result?.id).map((i) => i.result!.id!));
    setUploading(items.some((i) => i.status === "uploading"));
  };
  return (
    <ReasonDialog
      open
      onOpenChange={(o) => (o ? undefined : onClose())}
      title={`Set an exception on ${s.id}?`}
      description={
        incidents
          ? "Flags the shipment for Operations and opens an incident record with its timeline. The buyer and supplier don't see it."
          : "Flags the shipment for Operations. The buyer and supplier don't see it. Clear it once the issue is resolved."
      }
      confirmLabel="Set Exception"
      reasonLabel="What happened"
      reasonHint="At least 3 characters. Recorded in the audit log."
      testId="exception-dialog"
      onConfirm={async (note) => {
        const e: Record<string, string> = {};
        if (!type) e.type = "Choose the exception type.";
        const imp = impact.trim();
        if (incidents && imp && imp.length < 3) e.impact = "Describe the impact in at least 3 characters.";
        setErrors(e);
        if (Object.keys(e).length || uploading) {
          return {
            ok: false,
            status: 422,
            code: "VALIDATION_FAILED",
            reason: null,
            message: uploading ? "Wait for the files to finish uploading." : "Check the highlighted fields.",
            issues: [],
            requestId: null,
            details: {},
          };
        }
        const r = await openShipmentException(s.id, {
          type: type as ExceptionType,
          note,
          ...(incidents ? { severity } : {}),
          ...(incidents && imp ? { impact: imp } : {}),
          ...(incidents && evidence.length ? { evidenceUploadIds: evidence } : {}),
        });
        if (!r.ok) {
          setErrors(fieldErrors(r));
          return r;
        }
        onDone(r.data);
        return null;
      }}
    >
      <FormField label="Type" required error={errors.type}>
        <Select
          value={type || undefined}
          placeholder="Choose a type"
          invalid={!!errors.type}
          options={SHIPMENT_EXCEPTION_TYPES.map((t) => ({ value: t, label: EXCEPTION_TYPE_LABEL[t] }))}
          onValueChange={(v) => {
            setType(v as ExceptionType);
            setErrors((x) => ({ ...x, type: "" }));
          }}
        />
      </FormField>
      {incidents ? (
        <>
          <FormField label="Severity" required>
            <Select
              value={severity}
              options={SHIPMENT_EXCEPTION_SEVERITIES.map((v) => ({ value: v, label: SEVERITY_LABEL[v] }))}
              onValueChange={(v) => setSeverity(v as Severity)}
            />
          </FormField>
          <FormField label="Impact" optional hint="For example: ETA 03 → 06 Dec (+3 days). Up to 500 characters." error={errors.impact}>
            <Input value={impact} maxLength={500} onChange={(e) => setImpact(e.target.value)} data-testid="exception-impact" />
          </FormField>
          <div className="flex flex-col gap-2">
            <p className="t-body-strong text-ink">Evidence</p>
            <p className="t-small text-ink-muted">
              Optional: carrier notices, photos or reports, up to {MAX_EVIDENCE} files. Staff only.
            </p>
            <FileUpload
              label="incident evidence"
              rules={DEFAULT_FILE_RULES}
              maxFiles={MAX_EVIDENCE}
              onUpload={async (file, ctx) => ({ id: await uploadFile(file, "delivery_evidence", ctx, null) })}
              onItemsChange={onItems}
            />
          </div>
        </>
      ) : null}
    </ReasonDialog>
  );
}

// ---- Resolve (ASHP-07) -------------------------------------------------------------------------------------------------
export function ResolveExceptionDialog({
  s,
  onClose,
  onDone,
}: {
  s: Shipment;
  onClose: () => void;
  onDone: () => void;
}) {
  const incident = openIncidentOf(s);
  const type = (incident?.type ?? s.exceptionFlag?.type ?? null) as ExceptionType | null;
  return (
    <ReasonDialog
      open
      onOpenChange={(o) => (o ? undefined : onClose())}
      title={`Resolve the ${type ? EXCEPTION_TYPE_LABEL[type].toLowerCase() : "exception"} on ${s.id}?`}
      description="Clears the shipment Exception flag. The record stays in the shipment history with your resolution note."
      confirmLabel="Resolve Exception"
      reasonLabel="Resolution"
      reasonHint="How the issue was resolved. Recorded in the audit log."
      testId="resolve-dialog"
      onConfirm={async (resolutionNote) => {
        const r = await updateShipmentException(s.id, s.exceptionFlag ? "current" : (incident?.id ?? "current"), {
          status: "resolved",
          resolutionNote,
        });
        if (!r.ok) return r;
        onDone();
        return null;
      }}
    />
  );
}

// ---- Add an incident update (ASHP-07 comment / impact / severity) -------------------------------------------------------
function IncidentUpdateDialog({
  s,
  incident,
  onClose,
  onDone,
}: {
  s: Shipment;
  incident: ShipmentException;
  onClose: () => void;
  onDone: () => void;
}) {
  const [impact, setImpact] = useState(incident.impact ?? "");
  const [severity, setSeverity] = useState<Severity>(incident.severity ?? "medium");
  const [impactError, setImpactError] = useState<string | null>(null);
  return (
    <ReasonDialog
      open
      onOpenChange={(o) => (o ? undefined : onClose())}
      title={`Add an update to ${incident.id}?`}
      description="The update is added to the incident timeline. Change the impact or severity if they have changed."
      confirmLabel="Add Update"
      reasonLabel="Update"
      reasonHint="For example: carrier notice received, buyer informed. Staff only."
      testId="incident-update-dialog"
      onConfirm={async (comment) => {
        const imp = impact.trim();
        if (imp && imp.length < 3) {
          setImpactError("Describe the impact in at least 3 characters.");
          return { ok: false, status: 422, code: "VALIDATION_FAILED", reason: null, message: "Check the highlighted fields.", issues: [], requestId: null, details: {} };
        }
        setImpactError(null);
        const r = await updateShipmentException(s.id, incident.id!, {
          comment,
          ...(imp && imp !== (incident.impact ?? "") ? { impact: imp } : {}),
          ...(severity !== incident.severity ? { severity } : {}),
        });
        if (!r.ok) {
          const f = fieldErrors(r);
          if (f.impact) setImpactError(f.impact);
          return r;
        }
        onDone();
        return null;
      }}
    >
      <FormField label="Severity" required>
        <Select
          value={severity}
          options={SHIPMENT_EXCEPTION_SEVERITIES.map((v) => ({ value: v, label: SEVERITY_LABEL[v] }))}
          onValueChange={(v) => setSeverity(v as Severity)}
        />
      </FormField>
      <FormField label="Impact" optional hint="Up to 500 characters." error={impactError}>
        <Input value={impact} maxLength={500} onChange={(e) => setImpact(e.target.value)} data-testid="incident-impact" />
      </FormField>
    </ReasonDialog>
  );
}

// ---- Cards ----------------------------------------------------------------------------------------------------------------
/** The Exception flag (flag-only mode) or the incident records (FF_SHIPMENT_INCIDENTS), newest first. */
export function ExceptionsCard({ s, onChanged }: { s: Shipment; onChanged: () => void }) {
  const toast = useToast();
  const [updating, setUpdating] = useState<ShipmentException | null>(null);
  const incidents = s.incidents ?? null;
  if (!incidents && !s.exceptionFlag) return null;
  const canManage = s.actions.resolveException === true || s.actions.openException === true;
  return (
    <Card as="section" aria-labelledby="exc-h" className="flex flex-col gap-4" data-testid="shipment-exceptions">
      <h2 id="exc-h" className="t-h3 text-ink">
        {incidents ? "Incidents" : "Exception"}
      </h2>
      {incidents === null && s.exceptionFlag ? (
        <dl className="grid gap-4 @2xl:grid-cols-2" data-testid="exception-flag">
          <Field label="Type">{EXCEPTION_TYPE_LABEL[s.exceptionFlag.type]}</Field>
          <Field label="Set">
            {s.exceptionFlag.createdBy.name} · <DateText value={s.exceptionFlag.createdAt} />
          </Field>
          <Field label="Reason">
            <span className="break-words">{s.exceptionFlag.note}</span>
          </Field>
        </dl>
      ) : null}
      {incidents && incidents.length === 0 ? (
        <p className="t-body text-ink-muted" data-testid="incidents-empty">
          No incidents on this shipment. Set an exception to open one.
        </p>
      ) : null}
      {incidents?.map((i) => (
        <article
          key={i.id}
          className="flex flex-col gap-3 rounded-md border border-line p-3"
          data-testid="incident"
          data-incident-status={i.status}
          aria-labelledby={`inc-${i.id}`}
        >
          <div className="flex flex-wrap items-center gap-2">
            <h3 id={`inc-${i.id}`} className="t-body-strong text-ink">
              <RecordId id={i.id!} /> · {EXCEPTION_TYPE_LABEL[i.type]}
            </h3>
            <Badge tone={i.status === "open" ? "warning" : "success"}>{i.status === "open" ? "Open" : "Resolved"}</Badge>
            {i.severity ? (
              <Badge tone={SEVERITY_TONE[i.severity]} data-testid="incident-severity">
                {SEVERITY_LABEL[i.severity]}
              </Badge>
            ) : null}
          </div>
          <dl className="grid gap-4 @2xl:grid-cols-2">
            <Field label="Description">
              <span className="break-words">{i.note}</span>
            </Field>
            <Field label="Impact" testId="incident-impact-value">
              {i.impact ? <span className="break-words">{i.impact}</span> : "Not recorded"}
            </Field>
            <Field label="Reported by">
              {i.createdBy.name} · <DateText value={i.createdAt} />
            </Field>
            <Field label="Evidence">
              {i.evidence?.length ? (
                <ul className="m-0 flex list-none flex-col gap-1 p-0">
                  {i.evidence.map((f) => (
                    <li key={f.uploadId}>
                      <a
                        href={f.contentUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="t-small break-all text-ink underline underline-offset-2 max-md:inline-flex max-md:min-h-11 max-md:items-center"
                      >
                        {f.fileName}
                        <span className="sr-only"> (opens in a new tab)</span>
                      </a>
                    </li>
                  ))}
                </ul>
              ) : (
                "None"
              )}
            </Field>
          </dl>
          <StatusTimeline
            label={`Incident timeline of ${i.id}`}
            entries={(i.timeline ?? []).map((e, n, all) => ({
              id: e.id,
              action: TIMELINE_LABEL[e.kind],
              actor: e.actor.name,
              at: e.occurredAt,
              ...(e.note ? { note: e.note } : {}),
              ...(n === all.length - 1 && i.status === "open" ? { current: true } : {}),
            }))}
            emptyTitle="No timeline yet"
          />
          {i.status === "open" && canManage ? (
            <Button
              variant="outline"
              size="sm"
              className="self-start"
              onClick={() => setUpdating(i)}
              data-testid="incident-add-update"
            >
              Add Update
            </Button>
          ) : null}
        </article>
      ))}
      {updating ? (
        <IncidentUpdateDialog
          s={s}
          incident={updating}
          onClose={() => setUpdating(null)}
          onDone={() => {
            toast.toast({ tone: "success", title: "Update added", description: updating.id ?? s.id });
            setUpdating(null);
            onChanged();
          }}
        />
      ) : null}
    </Card>
  );
}

