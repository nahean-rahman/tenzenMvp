"use client";
import { CircleAlert, Send } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { formatDate } from "@tenzen/shared";
import {
  Button,
  Card,
  CardHeader,
  ConflictBanner,
  InlineAlert,
  StatusBadge,
  StatusTimeline,
  useToast,
  type TimelineEntry,
} from "@tenzen/ui";
import { getVerification, type ApiFailure, type SupplierVerification } from "../api";
import { docLabel, levelLabel, timelineAction } from "../copy";
import { CASE_IN_REVIEW, VerificationDocuments } from "../documents";
import { LoadFailure, PageSkeleton, SessionExpired, useResource } from "../states";
import { LevelLadder } from "./level-ladder";
import { SubmitPanel } from "./submit-panel";

const NEXT = "/supplier/verification";

/**
 * Every checklist kind of the case plus the higher levels' own documents (ERC for Verified Exporter, the audit report
 * for Audited Factory), in BR-VER-03 order: the submit panel may request a higher level, and with
 * FF_VERIFICATION_SUBMIT_CHECK (BR-VER-19) its documents must be uploadable here before Submit.
 */
function checklistRows(v: SupplierVerification) {
  const rows = v.checklist.map((c) => ({ kind: c.kind, required: c.requiredFor !== "optional" }));
  if (!rows.some((r) => r.kind === "erc")) {
    const at = rows.findIndex((r) => r.kind === "factory_evidence");
    rows.splice(at < 0 ? rows.length : at + 1, 0, { kind: "erc", required: false });
  }
  if (!rows.some((r) => r.kind === "audit_report"))
    rows.push({ kind: "audit_report", required: false });
  return rows.map((r) => ({
    ...r,
    ...(r.kind === "audit_report" && !v.checklist.some((c) => c.kind === "audit_report")
      ? { description: "Required for Audited Factory" }
      : {}),
    ...(r.kind === "erc" ? { description: "Required for Verified Exporter (ERC)" } : {}),
  }));
}

export function timelineEntries(v: SupplierVerification): TimelineEntry[] {
  const events = [...v.timeline];
  // Cases imported without audit history still show when they were submitted and decided (VER-01 dates).
  if (v.submittedAt && !events.some((t) => t.type === "submitted" || t.type === "resubmitted")) {
    events.push({
      at: v.submittedAt,
      type: "submitted",
      actorLabel: "Your company",
      comment: null,
    });
  }
  if (v.decidedAt && !events.some((t) => t.type === "approved" || t.type === "rejected")) {
    const type = v.status === "rejected" ? "rejected" : v.status === "approved" ? "approved" : null;
    if (type)
      events.push({ at: v.decidedAt, type, actorLabel: "Tenzen Verification", comment: null });
  }
  events.sort((a, b) => a.at.localeCompare(b.at));
  return events.map((t, i) => ({
    id: `${t.at}-${i}`,
    action: timelineAction(t.type),
    actor: t.actorLabel,
    at: t.at,
    ...(t.comment ? { note: t.comment } : {}),
    ...(i === events.length - 1 ? { current: true } : {}),
  }));
}

/** WF-034 Verification Center: level, document checklist (VER-02/03), submit (VER-05) and status history (VER-01). */
export function VerificationCenter({
  canWrite,
  canSubmit,
  workspaceKey,
  justSubmitted,
}: {
  canWrite: boolean;
  canSubmit: boolean;
  workspaceKey: string | null;
  justSubmitted: boolean;
}) {
  const toast = useToast();
  const { res, reload, set } = useResource(getVerification);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [reloading, setReloading] = useState(false);
  const banner = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (failure?.status === 409) banner.current?.focus();
  }, [failure]);

  if (res.state === "loading")
    return <PageSkeleton label="Loading the verification center" cards={3} />;
  if (res.state === "error") {
    return (
      <LoadFailure
        failure={res.failure}
        onRetry={() => void reload()}
        resource="the verification center"
        next={NEXT}
        exit={{ href: "/supplier", label: "Go to Supplier Dashboard" }}
      />
    );
  }
  const v = res.data;
  const inReview = (CASE_IN_REVIEW as readonly string[]).includes(v.status);
  const expiring = v.documents.filter((d) => d.status === "expiring" || d.status === "expired");
  const keepLevel = v.currentLevel !== "unverified" ? levelLabel(v.currentLevel) : null;

  return (
    <div
      className="flex flex-col gap-6"
      data-testid="verification-center"
      data-case-status={v.status}
    >
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="t-h1 text-ink">Verification Center</h1>
          <p className="t-body-lg mt-1 text-ink-muted">
            {keepLevel
              ? `Keep documents current to keep your ${keepLevel} badge.`
              : "Upload your documents and submit them to get the Verified badge and appear in search."}
          </p>
        </div>
        {v.status === "info_requested" ? (
          <Button asChild variant="primary" size="lg">
            <Link href="/supplier/verification/resubmit" data-testid="verification-resubmit-link">
              <Send aria-hidden="true" size={18} />
              Resubmit Documents
            </Link>
          </Button>
        ) : null}
      </header>

      {failure?.status === 401 ? (
        <SessionExpired next={NEXT} />
      ) : failure?.status === 409 ? (
        <ConflictBanner
          ref={banner}
          resource="your verification case"
          reloading={reloading}
          onReload={async () => {
            setReloading(true);
            await reload({ quiet: true });
            setReloading(false);
            setFailure(null);
          }}
        >
          {failure.message ?? "Reload to see the latest status, then try again."}
        </ConflictBanner>
      ) : null}

      {justSubmitted && (v.status === "submitted" || v.status === "resubmitted") ? (
        <InlineAlert tone="success" title="Submitted for review">
          Our verification team will review your documents. We&apos;ll notify you about the
          decision.
        </InlineAlert>
      ) : null}
      {v.status === "info_requested" && v.lastInfoRequest ? (
        <InlineAlert
          tone="warning"
          title="Action needed: the verification team asked for more information"
        >
          <span data-testid="verification-info-request">
            Tenzen Verification ({formatDate(v.lastInfoRequest.requestedAt)}): &ldquo;
            {v.lastInfoRequest.message}
            &rdquo;
          </span>
        </InlineAlert>
      ) : null}
      {v.status === "rejected" ? (
        <InlineAlert tone="error" title="Verification was not approved">
          Read the reviewer notes on each document below. Contact the verification team if you have
          questions.
        </InlineAlert>
      ) : null}
      {inReview ? (
        <InlineAlert tone="info" title="In Review">
          Documents are locked while our team reviews them
          {keepLevel ? `. Your ${keepLevel} badge stays active meanwhile.` : "."}
        </InlineAlert>
      ) : null}
      {expiring.map((d) => (
        <InlineAlert
          key={d.id}
          tone={d.status === "expired" ? "error" : "warning"}
          title="Action needed"
        >
          <span className="inline-flex items-start gap-2">
            <CircleAlert aria-hidden="true" size={18} className="mt-0.5 shrink-0" />
            Your {docLabel(d.kind)} {d.status === "expired" ? "expired" : "expires"} on{" "}
            {d.expiresAt ? formatDate(`${d.expiresAt}T00:00:00Z`) : "its expiry date"}. Replace it
            to keep your verification level.
          </span>
        </InlineAlert>
      ))}

      <Card as="section" aria-labelledby="ver-level">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 id="ver-level" className="t-h3 text-ink">
            Verification Level
          </h2>
          <span className="flex items-center gap-2">
            <span className="t-small text-ink-muted">Case status</span>
            <StatusBadge
              domain="verification"
              status={v.status}
              data-testid="verification-case-status"
            />
          </span>
        </div>
        <LevelLadder current={v.currentLevel} requested={v.levelRequested} />
      </Card>

      <div className="grid grid-cols-1 gap-6 @5xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex min-w-0 flex-col gap-6">
          <Card as="section" aria-labelledby="ver-docs">
            <CardHeader
              title={<span id="ver-docs">Document Checklist</span>}
              subtitle={`For ${levelLabel(v.levelRequested)}. PDF up to 20 MB, or JPG, PNG or WebP up to 10 MB.`}
            />
            {!canWrite ? (
              <p className="t-body mb-3 text-ink-muted" data-testid="verification-read-only">
                You can view verification. Only the Owner or a Manager can upload documents.
              </p>
            ) : null}
            <VerificationDocuments
              testId="verification-checklist"
              label="Verification documents"
              verification={v}
              rows={checklistRows(v)}
              canWrite={canWrite}
              workspaceKey={workspaceKey}
              onChanged={() => void reload({ quiet: true })}
            />
          </Card>
          {v.status === "not_started" ? (
            <Card as="section" aria-labelledby="ver-submit">
              <CardHeader
                title={<span id="ver-submit">Submit for Review</span>}
                subtitle="Choose the level you apply for. Verification usually takes about 3 business days."
              />
              <SubmitPanel
                verification={v}
                canSubmit={canSubmit}
                onSubmitted={(next) => {
                  set(next);
                  toast.toast({ tone: "success", title: "Submitted for review" });
                }}
                onFailure={setFailure}
              />
            </Card>
          ) : null}
        </div>
        <Card as="section" aria-labelledby="ver-history" className="min-w-0">
          <h2 id="ver-history" className="t-h3 mb-4 text-ink">
            Status History
          </h2>
          <StatusTimeline
            label="Status history"
            entries={timelineEntries(v)}
            emptyTitle="Nothing submitted yet"
            emptyDescription="Your verification history appears here after you submit."
          />
        </Card>
      </div>

      <p className="t-body text-ink-muted">
        Questions about a rejected document?{" "}
        <Link
          href="/legal/verification-criteria"
          className="text-brand-orange-ink underline underline-offset-2"
        >
          Read Verification Criteria
        </Link>{" "}
        or{" "}
        <Link href="/help" className="text-brand-orange-ink underline underline-offset-2">
          contact the verification team
        </Link>
        .
      </p>
    </div>
  );
}
