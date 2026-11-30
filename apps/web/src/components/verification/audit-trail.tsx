"use client";
import { Download, History, Search, X } from "lucide-react";
import Link from "next/link";
import { focusAfter, pickShown } from "@/lib/focus-after";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type ComponentType, type ReactNode } from "react";
import {
  Badge,
  Breadcrumbs,
  Button,
  Card,
  CursorPagination,
  DataTable,
  EmptyState,
  FormField,
  Input,
  Select,
  VerificationBadge,
  type Column,
} from "@tenzen/ui";
import {
  auditExportUrl,
  isSessionFailure,
  listAudit,
  listReviewers,
  type ApiResult,
  type AuditQuery,
  type StaffUser,
  type VerificationAuditEntry,
  type VerificationLevel,
} from "./api";
import { AUDIT_EVENT_FILTERS, auditActionLabel, dateTimeText } from "./labels";
import { LoadFailure, SessionExpired, useKeyedState, useResource } from "./states";

const LinkC = Link as unknown as ComponentType<{ href: string; className?: string; children: ReactNode }>;
const PAGE = 25;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SUP = /^SUP-\d{4,8}$/;
const LEVELS = new Set(["unverified", "verified", "verified_exporter", "audited"]);

/** The level an audit row is about, when its before/after carries one. */
function levelOf(e: VerificationAuditEntry): VerificationLevel | null {
  const a = e.after ?? {};
  for (const k of ["verificationLevel", "levelGranted", "level", "levelRequested"]) {
    const v = a[k];
    if (typeof v === "string" && LEVELS.has(v)) return v as VerificationLevel;
  }
  return null;
}

function roleText(role: string | null | undefined): string {
  if (!role) return "";
  return role.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

/**
 * WF-088 Verification Audit Trail: every verification decision across suppliers, with actor and reason (VCASE-13).
 * Filters live in the URL. "Export CSV" (VCASE-14) shows only while FF_EXTRA_EXPORTS is on, and works for holders of
 * `admin.audit.export` (Super Admin); the server enforces both.
 */
export function VerificationAuditTrail({ exportEnabled, canExport }: { exportEnabled: boolean; canExport: boolean }) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const read = (k: string) => params.get(k) ?? "";
  const q = read("q");
  const action = AUDIT_EVENT_FILTERS.some((f) => f.value === read("action")) ? read("action") : "";
  const actorUserId = UUID.test(read("actor")) ? read("actor") : "";
  const from = ISO_DAY.test(read("from")) ? read("from") : "";
  const to = ISO_DAY.test(read("to")) ? read("to") : "";
  const caseId = UUID.test(read("caseId")) ? read("caseId") : "";
  const supplierId = SUP.test(read("supplierId")) ? read("supplierId") : "";
  const rangeError = from && to && from > to ? "The end date can't be before the start date." : null;

  const [search, setSearch] = useKeyedState(q, q);
  const [fromDraft, setFromDraft] = useKeyedState(from, from);
  const [toDraft, setToDraft] = useKeyedState(to, to);
  const [reviewers, setReviewers] = useState<ApiResult<StaffUser[]> | null>(null);
  useEffect(() => {
    let live = true;
    void listReviewers().then((r) => live && setReviewers(r));
    return () => {
      live = false;
    };
  }, []);

  const filters: Omit<AuditQuery, "cursor" | "limit"> = {
    ...(q ? { q } : {}),
    ...(action ? { action } : {}),
    ...(actorUserId ? { actorUserId } : {}),
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    ...(caseId ? { caseId } : {}),
    ...(supplierId ? { supplierId } : {}),
  };
  const filterKey = JSON.stringify(filters);
  const [cursors, setCursors] = useKeyedState<(string | undefined)[]>(filterKey, [undefined]);
  const cursor = cursors.at(-1);
  const { res, reload } = useResource(
    () =>
      rangeError
        ? Promise.resolve({ ok: true as const, data: { items: [], nextCursor: null } })
        : listAudit({ ...filters, ...(cursor ? { cursor } : {}), limit: PAGE }),
    `${filterKey}|${cursor ?? ""}|${rangeError ?? ""}`,
  );

  const setParams = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    const s = next.toString();
    router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
  };
  const anyFilter = Object.keys(filters).length > 0;
  // A11Y-04: a removed filter chip takes focus with it; move to the next chip left, or the first filter control.
  const refocusFilters = () =>
    focusAfter(() => pickShown('[data-testid="audit-active-filters"] button', 0, 'form[aria-label="Filter the audit trail"] input'));

  if (res.state === "error" && isSessionFailure(res.failure)) return <SessionExpired next="/admin/verification/audit" />;

  const columns: Column<VerificationAuditEntry>[] = [
    {
      id: "when",
      header: "When",
      mobile: "field",
      hideable: false,
      cell: (r) => (
        <time dateTime={r.at} className="t-mono whitespace-nowrap text-ink">
          {dateTimeText(r.at)}
        </time>
      ),
    },
    {
      id: "supplier",
      header: "Supplier",
      mobile: "title",
      cell: (r) => (
        <span className="flex flex-col">
          <span className="t-body-strong text-ink">{r.supplier.name}</span>
          <span className="t-mono text-ink-muted">{r.supplier.id}</span>
        </span>
      ),
    },
    {
      id: "event",
      header: "Event",
      mobile: "status",
      cell: (r) => (
        <span data-testid="audit-event" data-action={r.action}>
          {auditActionLabel(r.action)}
        </span>
      ),
    },
    {
      id: "level",
      header: "Level",
      cell: (r) => {
        const l = levelOf(r);
        return l ? l === "unverified" ? <Badge>Unverified</Badge> : <VerificationBadge level={l} /> : <span className="text-ink-muted">–</span>;
      },
    },
    {
      id: "by",
      header: "By",
      mobile: "field",
      cell: (r) => (
        <span className="flex flex-col">
          <span className="text-ink">{r.actor.name}</span>
          {r.actor.kind !== "system" && r.actor.role ? <span className="t-small text-ink-muted">{roleText(r.actor.role)}</span> : null}
        </span>
      ),
    },
    {
      id: "note",
      header: "Note",
      mobile: "field",
      cell: (r) => (r.reason ? <span className="line-clamp-3 text-ink">{r.reason}</span> : <span className="text-ink-muted">–</span>),
    },
  ];

  const reviewerOptions = [
    { value: "anyone", label: "Anyone" },
    ...(reviewers?.ok ? reviewers.data.map((u) => ({ value: u.id, label: u.name })) : []),
  ];

  return (
    <div className="mx-auto flex max-w-[1440px] flex-col gap-6" data-testid="verification-audit">
      <Breadcrumbs linkComponent={LinkC} items={[{ label: "Verification", href: "/admin/verification" }, { label: "Audit Trail" }]} />
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="t-h1 text-ink">Verification Audit Trail</h1>
          <p className="t-body-lg mt-1 text-ink-muted">Every verification decision, with actor and reason.</p>
        </div>
        {exportEnabled ? (
          canExport && !rangeError ? (
            <Button asChild variant="outline" iconLeft={<Download aria-hidden="true" size={16} />}>
              <a href={auditExportUrl(filters)} download data-testid="audit-export">
                Export CSV
              </a>
            </Button>
          ) : (
            <Button
              variant="outline"
              iconLeft={<Download aria-hidden="true" size={16} />}
              disabledReason={rangeError ? "Fix the date range first." : "Only a Super Admin can export the audit trail."}
              data-testid="audit-export"
            >
              Export CSV
            </Button>
          )
        ) : null}
      </div>

      <Card className="flex flex-col gap-4">
        <form
          className="grid grid-cols-1 items-end gap-3 @2xl:grid-cols-2 @5xl:grid-cols-[minmax(0,2fr)_repeat(4,minmax(0,1fr))_auto]"
          role="search"
          aria-label="Filter the audit trail"
          onSubmit={(e) => {
            e.preventDefault();
            setParams({ q: search.trim() || null, from: fromDraft || null, to: toDraft || null });
          }}
        >
          <FormField label="Search">
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Supplier or SUP ID"
              prefix={<Search aria-hidden="true" size={16} />}
              data-testid="audit-search"
            />
          </FormField>
          <FormField label="Event">
            <Select
              options={[{ value: "all", label: "All events" }, ...AUDIT_EVENT_FILTERS]}
              value={action || "all"}
              onValueChange={(v) => setParams({ action: v === "all" ? null : v })}
              aria-label="Event"
            />
          </FormField>
          <FormField label="Reviewer" hint={reviewers && !reviewers.ok ? "Reviewer list unavailable." : undefined}>
            <Select
              options={reviewerOptions}
              value={actorUserId || "anyone"}
              onValueChange={(v) => setParams({ actor: v === "anyone" ? null : v })}
              aria-label="Reviewer"
            />
          </FormField>
          <FormField label="From">
            <Input type="date" value={fromDraft} onChange={(e) => setFromDraft(e.target.value)} data-testid="audit-from" />
          </FormField>
          <FormField label="To" error={rangeError ?? undefined}>
            <Input type="date" value={toDraft} onChange={(e) => setToDraft(e.target.value)} data-testid="audit-to" invalid={Boolean(rangeError)} />
          </FormField>
          <Button type="submit" variant="outline" data-testid="audit-apply">
            Apply
          </Button>
        </form>
        {caseId || supplierId || anyFilter ? (
          <div className="flex flex-wrap items-center gap-2" data-testid="audit-active-filters">
            {caseId ? (
              <Button size="sm" variant="info" iconRight={<X aria-hidden="true" size={14} />} onClick={() => { setParams({ caseId: null }); refocusFilters(); }} aria-label="One case only, remove filter">
                One case only
              </Button>
            ) : null}
            {supplierId ? (
              <Button size="sm" variant="info" iconRight={<X aria-hidden="true" size={14} />} onClick={() => { setParams({ supplierId: null }); refocusFilters(); }} aria-label={`${supplierId}, remove filter`}>
                {supplierId}
              </Button>
            ) : null}
            {anyFilter ? (
              <Button size="sm" variant="ghost" onClick={() => router.replace(pathname, { scroll: false })} data-testid="audit-clear">
                Clear All Filters
              </Button>
            ) : null}
          </div>
        ) : null}
      </Card>

      {res.state === "error" ? (
        <LoadFailure failure={res.failure} onRetry={() => void reload()} resource="the verification audit trail" next="/admin/verification/audit" headingLevel={2} />
      ) : (
        <DataTable
          tableFrom="3xl"
          label="Verification audit trail"
          columns={columns}
          rows={res.state === "ready" ? res.data.items : []}
          getRowId={(r) => r.id}
          getRowLabel={(r) => `${auditActionLabel(r.action)} ${r.supplier.name}`}
          loading={res.state === "loading"}
          manualSort
          rowActions={(r) =>
            r.caseId ? (
              <Button asChild size="sm" variant="outline">
                <Link href={`/admin/verification/${r.caseId}/review`} aria-label={`Open Case for ${r.supplier.name}`}>
                  Open Case
                </Link>
              </Button>
            ) : null
          }
          empty={
            anyFilter ? (
              <EmptyState
                headingLevel={2}
                icon={<Search size={24} />}
                title="No events match these filters"
                description={rangeError ?? "Try a wider date range or another event type."}
                action={
                  <Button variant="outline" onClick={() => router.replace(pathname, { scroll: false })}>
                    Clear Filters
                  </Button>
                }
              />
            ) : (
              <EmptyState
                headingLevel={2}
                icon={<History size={24} />}
                title="No verification events yet"
                description="Submissions, decisions and level changes appear here as they happen."
                action={
                  <Button asChild variant="outline">
                    <Link href="/admin/verification">Go to the Queue</Link>
                  </Button>
                }
              />
            )
          }
        />
      )}
      {res.state === "ready" && (cursors.length > 1 || res.data.nextCursor) ? (
        <CursorPagination
          hasPrev={cursors.length > 1}
          hasNext={Boolean(res.data.nextCursor)}
          onPrev={() => setCursors((c) => c.slice(0, -1))}
          onNext={() => res.data.nextCursor && setCursors((c) => [...c, res.data.nextCursor!])}
          summary={`Page ${cursors.length}`}
        />
      ) : null}
    </div>
  );
}
