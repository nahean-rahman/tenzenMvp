"use client";
// `/supplier/quotations/:id` for a quotation that is no longer a draft (SQT-03): status, validity (ValidityChip,
// valid through the end of the day in UTC, BR-QT-13), the source and buyer (no contact for RFQ buyers, BR-RFQ-13),
// the buyer's revision request, the outcome (reject / withdraw reason), "View Order" for an accepted quotation
// (unconditional since T5-00, M5 D1), the current terms, and the version history with the diff between versions
// (BR-QT-05). Withdraw (SQT-06) and Revise (SQT-07, in the composer) appear only when the server's `actions` allow.
// With FF_RFQ_MESSAGES on (B-71), a submitted RFQ quotation has the Messages panel (SQT-13/14); the buyer is "Buyer"
// (BR-RFQ-13) and replying follows `actions.message`.
import { ArrowRight, CircleCheck, Lock } from "lucide-react";
import { useState, type ReactNode } from "react";
import {
  Breadcrumbs,
  Button,
  Card,
  DateText,
  InlineAlert,
  QuotationStatusBadge,
  RecordId,
  Select,
  ValidityChip,
  VersionDiff,
} from "@tenzen/ui";
import Link from "@/components/link";
import { INQUIRY_FILE_RULES } from "@/components/inquiry/inquiry-modal";
import { QuotationMessagesPanel } from "@/components/quotation-thread/messages-panel";
import { uploadInquiryFile } from "@/components/supplier/inquiries/api";
import { describeFailure, listQuotationMessages, sendQuotationMessage, type SupplierQuotation } from "./api";
import { LIST_PATH, buyerText, sourceText } from "./labels";
import { termRows, versionDiffRows } from "./quotation-model";
import { WithdrawAction } from "./quotation-dialogs";

const OPEN = new Set(["submitted", "revised", "revision_requested"]);

export function QuotationView({
  quotation: q,
  canWrite,
  messages = null,
  flash,
  onChanged,
  onRevise,
}: {
  quotation: SupplierQuotation;
  canWrite: boolean;
  /** FF_RFQ_MESSAGES on: the Messages panel (RFQ quotations only; the server's `actions.message` decides replying). */
  messages?: { workspaceKey: string | null; readOnly: boolean } | null;
  /** Success message after an action on this page (submit, revise, withdraw). */
  flash: ReactNode;
  onChanged: (q: SupplierQuotation, flash: ReactNode) => void;
  onRevise: () => void;
}) {
  const src = sourceText(q);
  const [shown, setShown] = useState<number>(q.version);
  const versionIndex = q.versions.findIndex((v) => v.version === shown);
  const selected = q.versions[versionIndex] ?? q.versions.at(-1) ?? null;
  const previous = versionIndex > 0 ? q.versions[versionIndex - 1] : null;
  const lock = q.status === "revision_requested" && !q.actions.revise ? q.quoteLock : null;

  return (
    <div
      className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6"
      data-testid="quotation-view"
    >
      <Breadcrumbs
        linkComponent={Link}
        items={[
          { label: "Dashboard", href: "/supplier" },
          { label: "Quotations", href: LIST_PATH },
          { label: q.id },
        ]}
      />
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-2">
          <h1 id="quotation-heading" tabIndex={-1} className="t-h1 text-ink outline-none">
            Quotation <RecordId id={q.id} className="t-h1" />
          </h1>
          <div className="flex flex-wrap items-center gap-2">
            <QuotationStatusBadge status={q.status} data-testid="quotation-status" />
            <span className="t-small text-ink-muted" data-testid="quotation-version">
              Version {q.version}
            </span>
            {q.validUntil && OPEN.has(q.status) ? <ValidityChip until={q.validUntil} /> : null}
          </div>
        </div>
        <div className="flex flex-wrap gap-2" data-testid="quotation-view-actions">
          {canWrite && q.actions.revise ? (
            <Button variant="primary" onClick={onRevise} data-testid="quotation-revise">
              Revise Quotation
            </Button>
          ) : null}
          {canWrite && q.actions.withdraw ? (
            <WithdrawAction
              quotationId={q.id}
              size="md"
              onWithdrawn={(next) => onChanged(next, `${q.id} was withdrawn.`)}
            />
          ) : null}
        </div>
      </header>

      {flash ? (
        <div data-testid="quotation-flash">
          <InlineAlert tone="success" title={flash}>
            {q.status === "withdrawn"
              ? "The buyer can no longer accept it."
              : "The buyer can see it now. You'll be notified when they respond."}
          </InlineAlert>
        </div>
      ) : null}

      {q.status === "revision_requested" && q.revisionRequest ? (
        <div data-testid="quotation-revision-request">
          <InlineAlert tone="info" title="The buyer asked for a revision">
            <span className="whitespace-pre-line">{q.revisionRequest.note}</span>
            <span className="t-small mt-1 block text-ink-muted">
              Requested <DateText value={q.revisionRequest.requestedAt} />
            </span>
          </InlineAlert>
        </div>
      ) : null}
      {lock ? <QuoteLockAlert message={lock.message ?? null} reason={lock.reason} /> : null}

      {q.decision.withdrawReason ? (
        <InlineAlert tone="info" title="Withdrawn">
          Reason: {q.decision.withdrawReason}
        </InlineAlert>
      ) : null}
      {q.status === "rejected" && (q.decision.rejectReason || q.decision.rejectNote) ? (
        <InlineAlert tone="info" title="The buyer rejected this quotation">
          {[q.decision.rejectReason, q.decision.rejectNote].filter(Boolean).join(" · ")}
        </InlineAlert>
      ) : null}
      {q.order ? (
        <Card className="flex flex-wrap items-center gap-3" data-testid="quotation-order">
          <CircleCheck aria-hidden="true" size={20} className="text-success-strong" />
          <Button asChild variant="secondary" size="sm">
            <Link href={`/supplier/orders/${encodeURIComponent(q.order.id)}`}>
              View Order
              <ArrowRight aria-hidden="true" size={16} />
            </Link>
          </Button>
        </Card>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card className="flex min-w-0 flex-col gap-4">
          <h2 className="t-h3 text-ink">Terms</h2>
          <dl
            className="grid gap-x-6 gap-y-3 md:grid-cols-[minmax(0,12rem)_minmax(0,1fr)]"
            data-testid="quotation-terms"
          >
            {termRows(q).map((r) => (
              <div key={r.key} className="contents">
                <dt className="t-small text-ink-muted">{r.label}</dt>
                <dd className="t-body m-0 text-ink [overflow-wrap:anywhere] whitespace-pre-line">
                  {r.key === "attachments" && q.attachments.length ? (
                    <ul className="flex flex-col gap-1">
                      {q.attachments.map((a) => (
                        <li key={a.uploadId}>
                          <a href={a.contentUrl} download className="underline underline-offset-2">
                            {a.fileName}
                          </a>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    (r.value ?? <span className="text-ink-muted italic">Not set</span>)
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </Card>
        <Card className="flex min-w-0 flex-col gap-3" data-testid="quotation-source">
          <h2 className="t-h3 text-ink">
            {!src.id ? "Source" : q.source.kind === "rfq" ? "RFQ" : "Inquiry"}
          </h2>
          <p className="t-body text-ink">
            {src.id ? <RecordId id={src.id} /> : "—"}
            {src.title ? <span className="block [overflow-wrap:anywhere]">{src.title}</span> : null}
          </p>
          <p className="t-small text-ink-muted">Buyer: {buyerText(q.buyer)}</p>
          {q.submittedAt ? (
            <p className="t-small text-ink-muted">
              Submitted <DateText value={q.submittedAt} />
            </p>
          ) : null}
        </Card>
      </div>

      {messages && q.source.kind === "rfq" ? (
        <QuotationMessagesPanel
          quotationId={q.id}
          counterpartyName="Buyer"
          list={listQuotationMessages}
          send={sendQuotationMessage}
          upload={(file, ctx) => uploadInquiryFile(file, ctx, messages.workspaceKey)}
          fileRules={INQUIRY_FILE_RULES}
          describe={(f, fallback) => (f.status === 0 ? fallback : describeFailure(f))}
          disabledReason={
            messages.readOnly
              ? "You're viewing as this user, which is read-only."
              : q.actions.message
                ? undefined
                : "Your role can read these messages but not reply. Ask your company Owner for access."
          }
        />
      ) : null}

      {q.versions.length ? (
        <Card className="flex flex-col gap-4" data-testid="quotation-versions">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <h2 className="t-h3 text-ink">Version history</h2>
            {q.versions.length > 1 ? (
              <div className="w-full max-w-60">
                <Select
                  aria-label="Show version"
                  value={String(selected?.version ?? q.version)}
                  onValueChange={(v) => setShown(Number(v))}
                  options={q.versions.map((v) => ({
                    value: String(v.version),
                    label: `Version ${v.version}${v.isCurrent ? " (current)" : ""}`,
                  }))}
                />
              </div>
            ) : null}
          </div>
          <ol className="flex flex-col" aria-label="Versions">
            {q.versions.map((v) => (
              <li
                key={v.versionId}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line py-2 last:border-b-0"
              >
                <span className="t-body-strong text-ink">Version {v.version}</span>
                <QuotationStatusBadge status={v.status} />
                {v.submittedAt ? (
                  <span className="t-small text-ink-muted">
                    Submitted <DateText value={v.submittedAt} />
                  </span>
                ) : null}
              </li>
            ))}
          </ol>
          {selected && previous ? (
            <div data-testid="quotation-version-diff">
              <VersionDiff
                recordId={q.id}
                from={{ version: previous.version, submittedAt: previous.submittedAt }}
                to={{ version: selected.version, submittedAt: selected.submittedAt }}
                fields={versionDiffRows(previous, selected)}
                {...(previous.revisionRequest ? { note: previous.revisionRequest.note } : {})}
              />
            </div>
          ) : (
            <p className="t-small text-ink-muted">
              Version 1 is the first submission. A revision adds a new version with its changes.
            </p>
          )}
        </Card>
      ) : null}
    </div>
  );
}

/** BR-VER-13 locked CTA: the server's reason (SRFQ-02 / SQT-03 `quoteLock`, or a 403 from SQT-02/05). */
export function QuoteLockAlert({
  message,
  reason,
}: {
  message: string | null;
  reason: string | null;
}) {
  const verify = reason === "supplier_not_verified" || reason === "verified_exporter_required";
  return (
    <div data-testid="quote-lock">
      <InlineAlert
        tone="warning"
        title={
          <span className="inline-flex items-center gap-2">
            <Lock aria-hidden="true" size={16} />
            You can&apos;t send this quotation
          </span>
        }
        {...(verify
          ? {
              action: (
                <Button asChild variant="outline" size="sm">
                  <Link href="/supplier/verification">Go to Verification</Link>
                </Button>
              ),
            }
          : {})}
      >
        {message ?? "Your company can't quote on this right now."}
      </InlineAlert>
    </div>
  );
}
