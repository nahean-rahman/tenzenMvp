"use client";
import { ArrowRight, Clock, FileSearch, Flag, LayoutList } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react";
import {
  Badge,
  Breadcrumbs,
  Button,
  Card,
  CardHeader,
  ConflictBanner,
  DocumentChecklist,
  FieldDiff,
  FieldDiffList,
  InlineAlert,
  StatusBadge,
  StatusTimeline,
  VerificationBadge,
  type DocumentChecklistItem,
  type TimelineEntry,
} from "@tenzen/ui";
import {
  caseHistory,
  getCase,
  listCases,
  listReviewers,
  type ApiFailure,
  type ApiResult,
  type AuditEvent,
  type CaseDetail,
  type StaffUser,
  type VerificationDocument,
} from "./api";
import { AssignPanel, DecisionPanel, DocumentDecisions, NotesPanel, type WriteHandlers } from "./case-actions";
import { DocumentViewer } from "./document-viewer";
import {
  auditActionLabel,
  caseAge,
  dateText,
  legalFieldLabel,
  legalValueText,
  levelLabel,
} from "./labels";
import { LoadFailure, PageSkeleton, SessionExpired, useResource } from "./states";

export interface ConsoleViewer {
  userId: string;
  /** Holds admin.verification.review (Super Admin, Verification). Decides nothing on its own: the server checks. */
  canReview: boolean;
  /** FF_VERIFICATION_PARTIAL_APPROVE (BR-VER-21, proposed): approve a lower level than requested. */
  partialApprove: boolean;
}

const LinkC = Link as unknown as ComponentType<{ href: string; className?: string; children: ReactNode }>;

/** Tab of the queue a case sits in (for "Next in Queue"). */
function queueTab(status: string) {
  if (status === "submitted" || status === "resubmitted") return "new" as const;
  if (status === "in_review" || status === "info_requested" || status === "escalated") return status;
  return null;
}

function hoursSince(iso: string | null | undefined): number {
  if (!iso) return 0;
  return Math.max(0, (Date.now() - new Date(iso).getTime()) / 3_600_000);
}

/**
 * WF-062 (triage and decision) and WF-086 (full compliance review) over one VCASE-03 case. Both render the inline
 * document viewer with per-document decisions, the checklist and the decision card; WF-086 adds the data match,
 * legal-field re-review diff (BR-VER-08), compliance notes and the case history (VCASE-11).
 */
export function CaseWorkspace({
  caseId,
  variant,
  viewer,
  exit,
}: {
  caseId: string;
  variant: "triage" | "compliance";
  viewer: ConsoleViewer;
  exit: { href: string; label: string };
}) {
  const path = variant === "triage" ? `/admin/verification/${caseId}` : `/admin/verification/${caseId}/review`;
  const { res, reload, set } = useResource(() => getCase(caseId), caseId);
  const [reviewers, setReviewers] = useState<ApiResult<StaffUser[]> | null>(null);
  const [conflict, setConflict] = useState<ApiFailure | null>(null);
  const [expired, setExpired] = useState(false);
  const [docIndex, setDocIndex] = useState(0);
  const [historyKey, setHistoryKey] = useState(0);
  const conflictRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!viewer.canReview) return;
    let live = true;
    void listReviewers().then((r) => live && setReviewers(r));
    return () => {
      live = false;
    };
  }, [viewer.canReview]);

  useEffect(() => {
    if (conflict) conflictRef.current?.focus();
  }, [conflict]);

  const handlers: WriteHandlers = useMemo(
    () => ({
      onCase: (c) => {
        set(c);
        setHistoryKey((k) => k + 1);
      },
      onConflict: (f) => setConflict(f),
      onSessionExpired: () => setExpired(true),
      onRefresh: () => {
        void reload({ quiet: true });
        setHistoryKey((k) => k + 1);
      },
    }),
    [reload, set],
  );

  if (expired) return <SessionExpired next={path} />;
  if (res.state === "loading") return <PageSkeleton label="Loading verification case" cards={3} />;
  if (res.state === "error") {
    return <LoadFailure failure={res.failure} onRetry={() => void reload()} resource="this verification case" next={path} exit={exit} />;
  }
  const c = res.data;
  const docs = c.documents;
  const index = Math.min(docIndex, Math.max(0, docs.length - 1));
  const doc: VerificationDocument | undefined = docs[index];
  const age = caseAge(c.decidedAt ? 0 : hoursSince(c.submittedAt));
  const pending = c.pendingChanges && Object.keys(c.pendingChanges).length ? c.pendingChanges : null;
  const district = [c.supplier.address.area, c.supplier.address.district].filter(Boolean).join(", ");

  const selectKind = (documentId: string | null) => {
    const i = docs.findIndex((d) => d.id === documentId);
    if (i >= 0) setDocIndex(i);
  };

  const checklistItems: DocumentChecklistItem[] = c.checklist.map((it) => {
    const d = docs.find((x) => x.id === it.documentId);
    return {
      id: it.kind,
      label: it.label,
      required: it.requiredFor !== "optional",
      status: it.status,
      ...(d?.expiresAt ? { expiresAt: `${d.expiresAt}T00:00:00Z` } : d?.uploadedAt ? { uploadedAt: d.uploadedAt } : {}),
      ...(d?.adminComment ? { reviewNote: d.adminComment } : {}),
      ...(it.documentId
        ? {
            actions: (
              <Button
                size="sm"
                variant={d && doc?.id === d.id ? "info" : "ghost"}
                onClick={() => selectKind(it.documentId)}
                aria-label={`View ${it.label}`}
                aria-pressed={d ? doc?.id === d.id : false}
                data-testid={`checklist-view-${it.kind}`}
              >
                View
              </Button>
            ),
          }
        : {}),
    };
  });

  const header = (
    <>
      <Breadcrumbs
        linkComponent={LinkC}
        items={[
          { label: "Verification", href: "/admin/verification" },
          ...(variant === "compliance" ? [{ label: c.supplier.id, href: `/admin/verification/${c.id}` }, { label: "Compliance review" }] : [{ label: c.supplier.id }]),
        ]}
      />
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="t-h1 text-ink" data-testid="case-title">
            {variant === "triage" ? `Verification Review — ${c.supplier.id}` : "Company Verification Review"}
          </h1>
          <p className="t-body-lg mt-1 text-ink-muted">
            {variant === "triage"
              ? `${c.supplier.legalName}${district ? ` · ${district}` : ""}`
              : `${c.supplier.legalName} · ${c.supplier.id} · requested ${levelLabel(c.levelRequested)}`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge domain="verification" status={c.status} data-testid="case-status" />
          <Button asChild variant="outline" iconLeft={<Clock aria-hidden="true" size={16} />}>
            <Link href={`/admin/verification/audit?caseId=${c.id}`} data-testid="case-audit-link">
              View Audit Trail
            </Link>
          </Button>
          {variant === "triage" ? (
            <Button asChild variant="outline" iconLeft={<FileSearch aria-hidden="true" size={16} />}>
              <Link href={`/admin/verification/${c.id}/review`} data-testid="case-compliance-link">
                Open Full Review
              </Link>
            </Button>
          ) : (
            <>
              <Button asChild variant="outline" iconLeft={<LayoutList aria-hidden="true" size={16} />}>
                <Link href={`/admin/verification/${c.id}`} data-testid="case-triage-link">
                  Open Queue Detail
                </Link>
              </Button>
              <Button asChild variant="outline">
                <Link href={`/admin/suppliers?q=${encodeURIComponent(c.supplier.id)}`}>Open Supplier Record</Link>
              </Button>
            </>
          )}
          <NextInQueue current={c} variant={variant} />
        </div>
      </div>
      <p className="t-small flex items-center gap-1.5 text-ink-muted">
        <ArrowRight aria-hidden="true" size={14} />
        Companion screen:{" "}
        {variant === "triage" ? (
          <Link href={`/admin/verification/${c.id}/review`} className="text-brand-orange-ink underline underline-offset-2">
            full document review (compliance view)
          </Link>
        ) : (
          <Link href={`/admin/verification/${c.id}`} className="text-brand-orange-ink underline underline-offset-2">
            queue detail (triage and decision)
          </Link>
        )}
      </p>
    </>
  );

  const flags = (c.flags ?? []).filter((f) => f.status === "open");

  return (
    <div className="mx-auto flex max-w-[1440px] flex-col gap-6" data-testid={variant === "triage" ? "case-triage" : "case-compliance"} data-case-status={c.status}>
      {header}

      {conflict ? (
        <ConflictBanner
          ref={conflictRef}
          resource="this verification case"
          onReload={() => {
            setConflict(null);
            void reload();
            setHistoryKey((k) => k + 1);
          }}
        >
          {conflict.reason === "invalid_state_transition"
            ? "Its status changed, so that action no longer applies. Reload to see the current status."
            : undefined}
        </ConflictBanner>
      ) : null}

      {flags.length ? (
        <InlineAlert tone="warning" title={`${flags.length} open risk flag${flags.length === 1 ? "" : "s"}`}>
          <ul className="m-0 flex list-none flex-col gap-1 p-0" data-testid="case-flags">
            {flags.map((f) => (
              <li key={f.id} className="inline-flex items-start gap-2">
                <Flag aria-hidden="true" size={14} className="mt-1 shrink-0" />
                <span>
                  {f.label} <span className="text-ink-muted">({f.severity})</span>
                  {f.matchedText ? <span className="text-ink-muted"> · “{f.matchedText}”</span> : null}
                </span>
              </li>
            ))}
          </ul>
        </InlineAlert>
      ) : null}

      {pending && c.status === "in_review" ? (
        <InlineAlert tone="info" title="Re-review of changed legal details">
          The supplier changed legal details after approval. Their current level stays until you decide; approving
          applies the changes below, rejecting discards them.
        </InlineAlert>
      ) : null}

      <Card as="section" aria-label="Case summary" data-testid="case-summary">
        {/* UX-36: 2 columns from 384 px of content (768 viewport), 4 from 768 px. */}
        <dl className="m-0 grid grid-cols-1 gap-4 @[24rem]:grid-cols-2 @3xl:grid-cols-4">
          <Summary label="Supplier" value={c.supplier.legalName} />
          <Summary label="ID" value={<span className="t-mono">{c.supplier.id}</span>} />
          <Summary label="Company type" value={c.supplier.companyType.replace(/_/g, " ").replace(/^\w/, (x) => x.toUpperCase())} />
          <Summary label="Requested level" value={levelLabel(c.levelRequested)} />
          <Summary
            label="Current level"
            value={
              c.supplier.verificationLevel === "unverified" ? (
                "Unverified"
              ) : (
                <VerificationBadge level={c.supplier.verificationLevel} />
              )
            }
          />
          <Summary label="Submitted" value={c.submittedAt ? dateText(c.submittedAt) : "Not submitted"} />
          <Summary
            label={c.decidedAt ? "Decided" : "Waiting"}
            value={
              c.decidedAt ? (
                dateText(c.decidedAt)
              ) : c.submittedAt ? (
                <Badge tone={age.tone} data-testid="case-age">
                  {age.text}
                  {age.overTarget ? " · over target" : ""}
                </Badge>
              ) : (
                "–"
              )
            }
          />
          <Summary label="Assignee" value={c.assignee?.name ?? "Unassigned"} />
        </dl>
      </Card>

      {/* Two panes from 768 px of content (main is an @container, UX-21): the viewer on the left, decision and
          checklist beside it in a column that stays in view while the left side scrolls (UX-7). */}
      <div className="grid grid-cols-1 gap-6 @3xl:grid-cols-[minmax(0,1fr)_380px] @3xl:items-start @5xl:grid-cols-[minmax(0,1fr)_420px]">
        <div className="flex min-w-0 flex-col gap-6">
          <Card as="section" aria-labelledby="doc-viewer-h">
            <h2 id="doc-viewer-h" className="sr-only">
              Documents
            </h2>
            <DocumentViewer
              documents={docs}
              index={index}
              onIndexChange={setDocIndex}
              actions={doc ? <DocumentDecisions key={doc.id} caseDetail={c} doc={doc} handlers={handlers} /> : null}
            />
          </Card>

          {variant === "compliance" ? (
            <>
              <Card as="section" aria-labelledby="data-match-h">
                <CardHeader
                  title={<span id="data-match-h">Data Match</span>}
                  subtitle="Supplier-entered legal details against the document details."
                />
                <DataMatch c={c} />
              </Card>
              {pending ? (
                <Card as="section" aria-labelledby="pending-h" data-testid="pending-changes">
                  <CardHeader
                    title={<span id="pending-h">Changed Legal Details</span>}
                    subtitle="Held for re-review (BR-VER-08). The live profile keeps the approved values until you approve."
                  />
                  <FieldDiffList label="Legal details waiting for approval" changedCount={Object.keys(pending).length}>
                    {Object.entries(pending).map(([k, v]) => (
                      <FieldDiff
                        key={k}
                        label={legalFieldLabel(k)}
                        current={legalValueText(v.from)}
                        proposed={legalValueText(v.to)}
                        currentLabel="Approved"
                        proposedLabel="Changed to"
                      />
                    ))}
                  </FieldDiffList>
                </Card>
              ) : null}
            </>
          ) : pending ? (
            <Card as="section" aria-labelledby="pending-h" data-testid="pending-changes">
              <CardHeader
                title={<span id="pending-h">Changed Legal Details</span>}
                subtitle={`${Object.keys(pending).length} field${Object.keys(pending).length === 1 ? "" : "s"} held for re-review.`}
                actions={
                  <Button asChild size="sm" variant="outline">
                    <Link href={`/admin/verification/${c.id}/review`}>Compare</Link>
                  </Button>
                }
              />
              <ul className="m-0 flex list-disc flex-col gap-1 pl-5">
                {Object.keys(pending).map((k) => (
                  <li key={k} className="t-body text-ink">
                    {legalFieldLabel(k)}
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </div>

        {/* Below @3xl (one column) the side column has no box of its own (`contents`): its cards join the page grid
            after the documents, except the Decision card, which `order-first` moves to the top so Start Review and
            the decision are not 2,000 px down (UX-36). */}
        <div
          className="contents @3xl:sticky @3xl:top-20 @3xl:flex @3xl:max-h-[calc(100dvh-6rem)] @3xl:min-w-0 @3xl:flex-col @3xl:gap-6 @3xl:overflow-y-auto @3xl:overscroll-contain"
          data-testid="case-side"
        >
          {/* UX-23: the Decision panel (Start Review, approve / reject) comes first in the column. */}
          <Card as="section" aria-labelledby="decision-h" className="order-first @3xl:order-none" data-testid="case-decision">
            <CardHeader title={<span id="decision-h">Decision</span>} />
            <div className="flex flex-col gap-5">
              <AssignPanel caseDetail={c} userId={viewer.userId} reviewers={reviewers} handlers={handlers} />
              <DecisionPanel
                key={`${c.id}:${c.status}`}
                caseDetail={c}
                partialApprove={viewer.partialApprove}
                reviewers={reviewers}
                userId={viewer.userId}
                handlers={handlers}
              />
            </div>
          </Card>
          <Card as="section" aria-labelledby="checklist-h">
            <CardHeader title={<span id="checklist-h">Checklist</span>} subtitle={`For ${levelLabel(c.levelRequested)}`} />
            <div data-testid="case-checklist">
              <DocumentChecklist items={checklistItems} label="Verification documents" />
            </div>
          </Card>
          {variant === "compliance" ? (
            <>
              <Card as="section" aria-labelledby="notes-h">
                <CardHeader title={<span id="notes-h">Compliance Notes</span>} />
                <NotesPanel caseDetail={c} handlers={handlers} />
              </Card>
              <Card as="section" aria-labelledby="history-h">
                <CardHeader title={<span id="history-h">Verification History</span>} />
                <CaseHistory caseId={c.id} refreshKey={historyKey} />
              </Card>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function Summary({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="t-label-caps text-ink-muted uppercase">{label}</dt>
      <dd className="t-body m-0 break-words text-ink">{value}</dd>
    </div>
  );
}

/** WF-086 "Data Match": what the supplier entered (SUP-02 legal fields) against what the document carries. */
function DataMatch({ c }: { c: CaseDetail }) {
  const of = (kind: string) => c.documents.filter((d) => d.kind === kind).at(-1);
  const rows: { field: string; submitted: string | undefined; doc: string | undefined | null; hasDoc: boolean }[] = [];
  const tl = of("trade_license");
  rows.push({ field: "Trade License number", submitted: c.supplier.legal?.tradeLicense?.number, doc: tl?.number, hasDoc: !!tl });
  rows.push({
    field: "Trade License expiry",
    submitted: c.supplier.legal?.tradeLicense?.expiresAt ? dateText(c.supplier.legal.tradeLicense.expiresAt) : undefined,
    doc: tl?.expiresAt ? dateText(tl.expiresAt) : undefined,
    hasDoc: !!tl,
  });
  const tin = of("tin_bin");
  rows.push({ field: "TIN / BIN", submitted: c.supplier.legal?.tinBin, doc: tin?.number, hasDoc: !!tin });
  const erc = of("erc");
  if (erc || c.supplier.legal?.erc || c.levelRequested === "verified_exporter" || c.levelRequested === "audited") {
    rows.push({ field: "ERC number", submitted: c.supplier.legal?.erc?.number, doc: erc?.number, hasDoc: !!erc });
  }
  rows.push({ field: "Registration number", submitted: c.supplier.legal?.registrationNumber, doc: undefined, hasDoc: false });

  const norm = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, "").toUpperCase();
  return (
    // UX-38: below 512 px of its own width (375 and 768 viewports) each row stacks into a label/value card (field,
    // then Submitted and Document), like the WF-042 error table, so nothing scrolls sideways inside the card.
    <div className="relative @container" data-testid="data-match">
      <table className="w-full border-collapse text-left">
        <caption className="sr-only">Data match between supplier details and documents</caption>
        <thead className="@max-lg:sr-only">
          <tr className="border-b border-line">
            <th scope="col" className="t-label-caps py-2 pr-3 text-ink-muted uppercase">Field</th>
            <th scope="col" className="t-label-caps py-2 pr-3 text-ink-muted uppercase">Submitted</th>
            <th scope="col" className="t-label-caps py-2 text-ink-muted uppercase">Document</th>
          </tr>
        </thead>
        <tbody className="@max-lg:flex @max-lg:flex-col @max-lg:gap-2">
          {rows.map((r) => {
            const status = !r.submitted || !r.doc ? "missing" : norm(r.submitted) === norm(r.doc) ? "match" : "check";
            return (
              <tr
                key={r.field}
                className="border-b border-line last:border-b-0 @max-lg:flex @max-lg:flex-col @max-lg:gap-1 @max-lg:rounded-md @max-lg:border @max-lg:p-3 @max-lg:last:border-b"
                data-match={status}
                data-testid="data-match-row"
              >
                <th scope="row" className="t-body py-2 pr-3 font-normal text-ink @max-lg:p-0 @max-lg:font-semibold">
                  {r.field}
                </th>
                <td className="t-body py-2 pr-3 text-ink @max-lg:p-0">
                  <span className="t-small text-ink-muted @lg:hidden">Submitted: </span>
                  {r.submitted || <span className="text-ink-muted">Not entered</span>}
                </td>
                <td className="t-body py-2 text-ink @max-lg:p-0">
                  <span className="inline-flex flex-wrap items-center gap-2">
                    <span className="t-small text-ink-muted @lg:hidden">Document: </span>
                    {r.doc || <span className="text-ink-muted">{r.hasDoc ? "Not on document" : "No document field"}</span>}
                    {status === "match" ? <Badge tone="success">Match</Badge> : status === "check" ? <Badge tone="warning">Check</Badge> : null}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** VCASE-11 per-case history, newest first, with "Load more". */
function CaseHistory({ caseId, refreshKey }: { caseId: string; refreshKey: number }) {
  const key = `${caseId}|${refreshKey}`;
  const { res, reload } = useResource(() => caseHistory(caseId), key);
  // Further pages belong to the first page they were loaded after.
  const [extra, setExtra] = useState<{ key: string; items: AuditEvent[]; cursor: string | null }>({ key: "", items: [], cursor: null });
  const [more, setMore] = useState(false);
  const own = extra.key === key ? extra : null;
  const items = res.state === "ready" ? [...res.data.items, ...(own?.items ?? [])] : [];
  const cursor = own ? own.cursor : res.state === "ready" ? res.data.nextCursor : null;

  const loadMore = async () => {
    if (!cursor) return;
    setMore(true);
    const r = await caseHistory(caseId, cursor);
    setMore(false);
    if (r.ok) setExtra({ key, items: [...(own?.items ?? []), ...r.data.items], cursor: r.data.nextCursor });
  };

  const entries: TimelineEntry[] = items.map((e) => {
    const after = e.after ?? {};
    const to = typeof after.status === "string" ? after.status : null;
    return {
      id: e.id,
      action: auditActionLabel(e.action),
      actor: e.actor.name,
      ...(e.actor.role ? { actorRole: e.actor.role } : {}),
      at: e.at,
      ...(e.reason ? { note: e.reason } : {}),
      ...(to && e.entityType === "VerificationCase" ? { status: { domain: "verification" as const, value: to } } : {}),
    };
  });

  return (
    <div className="flex flex-col gap-3" data-testid="case-history">
      <StatusTimeline
        label="Verification history"
        entries={entries}
        loading={res.state === "loading"}
        {...(res.state === "error" ? { error: "The history could not load.", onRetry: () => void reload() } : {})}
        emptyTitle="No history yet"
        emptyDescription="Decisions and document changes on this case appear here."
      />
      {cursor && res.state === "ready" ? (
        <Button size="sm" variant="outline" loading={more} onClick={() => void loadMore()} className="self-start">
          Load More
        </Button>
      ) : null}
    </div>
  );
}

/** "Next in Queue": the oldest other case in the same tab (VCASE-02, oldest first). */
function NextInQueue({ current, variant }: { current: CaseDetail; variant: "triage" | "compliance" }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [none, setNone] = useState(false);
  const tab = queueTab(current.status) ?? "new";
  const go = async () => {
    setBusy(true);
    const r = await listCases({ tab, sort: "submitted_asc", limit: 5 });
    setBusy(false);
    const next = r.ok ? r.data.items.find((x) => x.id !== current.id) : undefined;
    if (!next) {
      setNone(true);
      return;
    }
    router.push(variant === "triage" ? `/admin/verification/${next.id}` : `/admin/verification/${next.id}/review`);
  };
  return (
    <Button
      variant="secondary"
      loading={busy}
      iconRight={<ArrowRight aria-hidden="true" size={16} />}
      {...(none ? { disabledReason: "No other case is waiting in this queue." } : {})}
      onClick={() => void go()}
      data-testid="next-in-queue"
    >
      Next in Queue
    </Button>
  );
}

