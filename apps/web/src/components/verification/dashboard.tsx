"use client";
import { CircleAlert, Clock, FileText, Inbox, Search, ShieldCheck, Timer } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState, type ReactNode } from "react";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  CursorPagination,
  DataTable,
  EmptyState,
  ErrorState,
  FormField,
  Input,
  LoadingRegion,
  Select,
  Skeleton,
  StatusBadge,
  Tabs,
  type Column,
  tapTarget,
} from "@tenzen/ui";
import {
  describeFailure,
  getDashboard,
  isSessionFailure,
  listCases,
  listExpiringDocuments,
  type CaseSummary,
  type ExpiringDocument,
  type QueueTab,
  type VerificationLevel,
} from "./api";
import { TURNAROUND_TARGET_DAYS, caseAge, dateText, docKindLabel, durationText, levelLabel } from "./labels";
import { LoadFailure, SessionExpired, useKeyedState, useResource } from "./states";

const TABS: { value: QueueTab | "expiring"; label: string }[] = [
  { value: "new", label: "New" },
  { value: "in_review", label: "In Review" },
  { value: "info_requested", label: "Info Requested" },
  { value: "escalated", label: "Escalated" },
  { value: "expiring", label: "Expiring Docs" },
  { value: "completed", label: "Completed" },
];
const LEVELS: { value: VerificationLevel | "all"; label: string }[] = [
  { value: "all", label: "Any level" },
  // Shared level names (spec 08), the same as every badge and case header.
  ...(["verified", "verified_exporter", "audited"] as const).map((value) => ({ value, label: levelLabel(value) })),
];
const PAGE = 20;

function StatTile({
  label,
  value,
  icon,
  detail,
  testId,
}: {
  label: string;
  value: ReactNode;
  icon: ReactNode;
  detail?: ReactNode;
  testId: string;
}) {
  return (
    <Card className="flex items-start gap-3" data-testid={testId}>
      <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-md bg-slate-teal-100 text-ink">
        {icon}
      </span>
      <div className="min-w-0">
        <p className="t-small text-ink-muted">{label}</p>
        <p className="t-h2 text-ink" data-testid={`${testId}-value`}>
          {value}
        </p>
        {detail ? <p className="t-small mt-0.5 text-ink-muted">{detail}</p> : null}
      </div>
    </Card>
  );
}

/** WF-085 Verification Dashboard: KPIs (VCASE-01), the review queue with tabs (VCASE-02) and expiring documents (VCASE-12). */
export function VerificationDashboardView() {
  const { res, reload } = useResource(getDashboard);
  const params = useSearchParams();
  const tabParam = params.get("tab");
  const tab = (TABS.some((t) => t.value === tabParam) ? tabParam : "new") as QueueTab | "expiring";
  const router = useRouter();
  const pathname = usePathname();

  const setTab = (t: string) => {
    const q = new URLSearchParams(params.toString());
    q.set("tab", t);
    q.delete("cursor");
    router.replace(`${pathname}?${q.toString()}`, { scroll: false });
  };

  if (res.state === "error" && isSessionFailure(res.failure)) return <SessionExpired next="/admin/verification" />;

  return (
    <div className="mx-auto flex max-w-[1440px] flex-col gap-6" data-testid="verification-dashboard">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="t-h1 text-ink">Verification Dashboard</h1>
          <p className="t-body-lg mt-1 text-ink-muted">Compliance overview for supplier verification.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" iconLeft={<FileText aria-hidden="true" size={16} />}>
            <Link href="/legal/verification-criteria">View Criteria</Link>
          </Button>
          <Button asChild variant="outline" iconLeft={<Clock aria-hidden="true" size={16} />}>
            <Link href="/admin/verification/audit" data-testid="dashboard-audit-link">
              View Audit Trail
            </Link>
          </Button>
        </div>
      </div>

      {res.state === "loading" ? (
        <LoadingRegion label="Loading verification figures" className="grid grid-cols-1 gap-4 @2xl:grid-cols-2 @5xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-24 w-full" />
          ))}
        </LoadingRegion>
      ) : res.state === "error" ? (
        <LoadFailure
          failure={res.failure}
          onRetry={() => void reload()}
          resource="the verification figures"
          next="/admin/verification"
          headingLevel={2}
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 @2xl:grid-cols-2 @5xl:grid-cols-4" data-testid="dashboard-kpis">
          <StatTile
            testId="kpi-pending"
            label="Pending Review"
            value={res.data.counts.new + res.data.counts.inReview + res.data.counts.escalated}
            icon={<Inbox size={20} />}
            detail={`${res.data.counts.new} new · ${res.data.counts.inReview} in review · ${res.data.counts.escalated} escalated`}
          />
          <StatTile
            testId="kpi-decision-time"
            label="Average Time to Decision"
            value={durationText(res.data.avgDecisionHours)}
            icon={<Timer size={20} />}
            detail={`Target ≤ ${TURNAROUND_TARGET_DAYS} business days · ${res.data.counts.completed30d} decided in 30 days`}
          />
          <StatTile
            testId="kpi-info-requested"
            label="Waiting on Suppliers"
            value={res.data.counts.infoRequested}
            icon={<FileText size={20} />}
            detail="Information requested"
          />
          <StatTile
            testId="kpi-expiring"
            label="Docs Expiring (30d)"
            value={res.data.counts.expiringDocs}
            icon={<CircleAlert size={20} />}
            detail={`Assigned to you: ${res.data.myAssigned}`}
          />
        </div>
      )}

      {/* UX-34: the side column sits beside the queue only from 1152 px of content (@6xl). At 1440 the content is
          1120 px, and a 340 px column there squeezed the queue table until Assignee and Review scrolled out of its box,
          so up to @6xl the queue takes the full width and the two side cards sit below it, side by side. */}
      <div className="grid grid-cols-1 gap-6 @6xl:grid-cols-[minmax(0,1fr)_340px]">
        <Card as="section" aria-labelledby="queue-h" className="min-w-0">
          <CardHeader title={<span id="queue-h">Review Queue</span>} subtitle={`Oldest first. Target: a decision within ${TURNAROUND_TARGET_DAYS} business days.`} />
          <Tabs
            label="Verification queue"
            value={tab}
            onValueChange={setTab}
            items={TABS.map((t) => ({
              value: t.value,
              label: (
                <span data-testid={`queue-tab-${t.value}`}>
                  {t.label}
                  {res.state === "ready" ? <TabCount tab={t.value} counts={res.data.counts} /> : null}
                </span>
              ),
              content: t.value === tab ? t.value === "expiring" ? <ExpiringDocs /> : <CaseQueue tab={t.value} /> : null,
            }))}
          />
        </Card>
        <div className="grid min-w-0 grid-cols-1 content-start gap-6 @3xl:grid-cols-2 @6xl:grid-cols-1">
          <Card as="section" aria-labelledby="overview-h">
            <CardHeader title={<span id="overview-h">Queue Overview</span>} />
            {res.state === "ready" ? (
              <dl className="m-0 flex flex-col divide-y divide-line" data-testid="queue-overview">
                {[
                  ["New", res.data.counts.new, "new"],
                  ["In Review", res.data.counts.inReview, "in_review"],
                  ["Info Requested", res.data.counts.infoRequested, "info_requested"],
                  ["Escalated", res.data.counts.escalated, "escalated"],
                  ["Completed (30 days)", res.data.counts.completed30d, "completed"],
                ].map(([label, n, t]) => (
                  <div key={t as string} className="flex items-center justify-between gap-3 py-2">
                    <dt className="t-body text-ink">
                      <button
                        type="button"
                        className="text-left underline-offset-2 hover:underline focus-visible:shadow-focus focus-visible:outline-none max-md:inline-flex max-md:min-h-11 max-md:items-center"
                        onClick={() => setTab(t as string)}
                      >
                        {label}
                      </button>
                    </dt>
                    <dd className="t-body-strong m-0 text-ink">{n}</dd>
                  </div>
                ))}
                <div className="flex items-center justify-between gap-3 py-2">
                  <dt className="t-body text-ink">Oldest open case</dt>
                  <dd className="t-body-strong m-0 text-ink">
                    {res.data.oldestOpenAgeHours === null || res.data.oldestOpenAgeHours === undefined
                      ? "None"
                      : caseAge(res.data.oldestOpenAgeHours).text}
                  </dd>
                </div>
              </dl>
            ) : res.state === "loading" ? (
              <Skeleton className="h-40 w-full" />
            ) : (
              <p className="t-body text-ink-muted">Figures unavailable.</p>
            )}
          </Card>
          <Card as="section" aria-labelledby="expiring-h">
            <CardHeader
              title={<span id="expiring-h">Expiring Documents</span>}
              actions={
                <Button size="sm" variant="ghost" onClick={() => setTab("expiring")}>
                  View All
                </Button>
              }
            />
            <ExpiringShortList />
          </Card>
        </div>
      </div>
    </div>
  );
}

function TabCount({ tab, counts }: { tab: string; counts: { new: number; inReview: number; infoRequested: number; escalated: number; expiringDocs: number } }) {
  const n =
    tab === "new"
      ? counts.new
      : tab === "in_review"
        ? counts.inReview
        : tab === "info_requested"
          ? counts.infoRequested
          : tab === "escalated"
            ? counts.escalated
            : tab === "expiring"
              ? counts.expiringDocs
              : null;
  if (n === null) return null;
  return <span className="t-small ml-1.5 text-ink-muted">({n})</span>;
}

/** One queue tab: filters (search, assignee, level), the case table, cursor pagination; state kept in the URL. */
function CaseQueue({ tab }: { tab: QueueTab }) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const q = params.get("q") ?? "";
  const assignee = params.get("assignee") === "me" ? "me" : "all";
  const levelParam = params.get("level");
  const level = (LEVELS.some((l) => l.value === levelParam) ? levelParam : "all") as VerificationLevel | "all";
  const [cursors, setCursors] = useKeyedState<(string | undefined)[]>(`${tab}|${q}|${assignee}|${level}`, [undefined]);
  const cursor = cursors.at(-1);
  const [search, setSearch] = useKeyedState(q, q);

  const key = `${tab}|${q}|${assignee}|${level}|${cursor ?? ""}`;
  const { res, reload } = useResource(
    () =>
      listCases({
        tab,
        ...(q ? { q } : {}),
        ...(assignee === "me" ? { assignee: "me" } : {}),
        ...(level !== "all" ? { levelRequested: level } : {}),
        sort: tab === "completed" ? "submitted_desc" : "submitted_asc",
        ...(cursor ? { cursor } : {}),
        limit: PAGE,
      }),
    key,
  );

  const setParam = (k: string, v: string | null) => {
    const next = new URLSearchParams(params.toString());
    if (v) next.set(k, v);
    else next.delete(k);
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };
  const filtered = Boolean(q) || assignee === "me" || level !== "all";

  const columns: Column<CaseSummary>[] = [
    {
      id: "supplier",
      header: "Supplier",
      mobile: "title",
      hideable: false,
      cell: (r) => (
        // UX-34: a minimum width so supplier names wrap by phrase, not one word per line.
        <span className="flex min-w-0 flex-col @2xl:min-w-48">
          <Link href={`/admin/verification/${r.id}`} className={`t-body-strong text-ink underline-offset-2 hover:underline ${tapTarget}`} data-testid="queue-supplier-link">
            {r.supplier.name}
          </Link>
          <span className="t-mono text-ink-muted">{r.supplier.id}</span>
        </span>
      ),
    },
    {
      id: "status",
      header: "Status",
      mobile: "status",
      // UX-34: WF-085 lists no Status or Docs column (the tab is the status), so both start hidden in the table and
      // stay in the Columns menu; cards keep the status badge. Completed mixes approved and rejected, so it shows.
      defaultHidden: tab !== "completed",
      cell: (r) => <StatusBadge domain="verification" status={r.status} />,
    },
    { id: "level", header: "Requested Level", mobile: "field", cell: (r) => levelLabel(r.levelRequested) },
    { id: "docs", header: "Docs", align: "right", defaultHidden: true, cell: (r) => r.docsCount },
    { id: "submitted", header: "Submitted", mobile: "field", cell: (r) => (r.submittedAt ? dateText(r.submittedAt) : "–") },
    {
      id: "waiting",
      header: tab === "completed" ? "Took" : "Waiting",
      mobile: "field",
      cell: (r) => {
        const a = caseAge(r.ageHours);
        // "Over target" on its own line keeps the column narrow (UX-34).
        return (
          <span className="flex flex-col items-start gap-1 @max-2xl:items-end">
            <Badge tone={tab === "completed" ? "neutral" : a.tone} data-testid="queue-age">
              {a.text}
            </Badge>
            {tab !== "completed" && a.overTarget ? (
              <span className="t-small whitespace-nowrap text-error-strong" data-testid="queue-over-target">
                Over target
              </span>
            ) : null}
          </span>
        );
      },
    },
    { id: "assignee", header: "Assignee", cell: (r) => r.assignee?.name ?? "Unassigned" },
    {
      id: "flags",
      header: "Flags",
      defaultHidden: true,
      cell: (r) => ((r.flags ?? []).length ? <Badge tone="warning">{(r.flags ?? []).length} open</Badge> : "None"),
    },
  ];

  return (
    <div className="flex flex-col gap-4" data-testid="queue" data-tab={tab}>
      <form
        className="flex flex-wrap items-end gap-3"
        role="search"
        aria-label="Filter the queue"
        onSubmit={(e) => {
          e.preventDefault();
          setParam("q", search.trim() || null);
        }}
      >
        <FormField label="Search" className="min-w-52 flex-1">
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Supplier name or SUP ID"
            prefix={<Search aria-hidden="true" size={16} />}
            data-testid="queue-search"
          />
        </FormField>
        <FormField label="Assignee" className="w-full @2xl:w-44">
          <Select
            options={[
              { value: "all", label: "Anyone" },
              { value: "me", label: "Assigned to me" },
            ]}
            value={assignee}
            onValueChange={(v) => setParam("assignee", v === "me" ? "me" : null)}
          />
        </FormField>
        <FormField label="Requested level" className="w-full @2xl:w-48">
          <Select options={LEVELS} value={level} onValueChange={(v) => setParam("level", v === "all" ? null : v)} />
        </FormField>
        <Button type="submit" variant="outline">
          Search
        </Button>
      </form>

      {res.state === "error" ? (
        <LoadFailure failure={res.failure} onRetry={() => void reload()} resource="the verification queue" next={`/admin/verification?tab=${tab}`} headingLevel={3} />
      ) : (
        <DataTable
          label={`${TABS.find((t) => t.value === tab)?.label ?? ""} verification cases`}
          columns={columns}
          rows={res.state === "ready" ? res.data.items : []}
          getRowId={(r) => r.id}
          getRowLabel={(r) => r.supplier.name}
          loading={res.state === "loading"}
          manualSort
          rowActions={(r) => (
            <Button asChild size="sm" variant="outline">
              <Link href={`/admin/verification/${r.id}`} aria-label={`Review ${r.supplier.name}`} data-testid="queue-review">
                Review
              </Link>
            </Button>
          )}
          empty={
            filtered ? (
              <EmptyState
                headingLevel={3}
                icon={<Search size={24} />}
                title="No cases match these filters"
                description="Try another name or SUP ID, or clear the filters."
                action={
                  <Button
                    variant="outline"
                    onClick={() => router.replace(`${pathname}?tab=${tab}`, { scroll: false })}
                    data-testid="queue-clear-filters"
                  >
                    Clear Filters
                  </Button>
                }
              />
            ) : (
              <EmptyState
                headingLevel={3}
                icon={<ShieldCheck size={24} />}
                title={tab === "completed" ? "No completed cases yet" : "Nothing waiting here"}
                description={
                  tab === "new"
                    ? "New submissions from suppliers appear here."
                    : tab === "completed"
                      ? "Approved and rejected cases appear here."
                      : "Cases move here as reviews progress."
                }
                action={
                  <Button asChild variant="outline">
                    <Link href="/admin/verification/audit">Open the Audit Trail</Link>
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

/** "Expiring Docs" tab (VCASE-12): expiring within 30 days, or already expired. */
function ExpiringDocs() {
  const [status, setStatus] = useState<"expiring" | "expired">("expiring");
  const [cursors, setCursors] = useKeyedState<(string | undefined)[]>(status, [undefined]);
  const cursor = cursors.at(-1);
  const { res, reload } = useResource(() => listExpiringDocuments(status, cursor, PAGE), `${status}|${cursor ?? ""}`);
  const columns: Column<ExpiringDocument>[] = [
    {
      id: "supplier",
      header: "Supplier",
      mobile: "title",
      hideable: false,
      cell: (r) => (
        <span className="flex flex-col">
          <span className="t-body-strong text-ink">{r.supplier.name}</span>
          <span className="t-mono text-ink-muted">{r.supplier.id}</span>
        </span>
      ),
    },
    { id: "status", header: "Status", mobile: "status", cell: (r) => <StatusBadge domain="document" status={r.status} /> },
    { id: "kind", header: "Document", mobile: "field", cell: (r) => docKindLabel(r.kind) },
    { id: "expires", header: "Expires", mobile: "field", cell: (r) => dateText(r.expiresAt) },
    {
      id: "left",
      header: "Days left",
      align: "right",
      mobile: "field",
      cell: (r) => (r.daysLeft < 0 ? `${Math.abs(r.daysLeft)} days ago` : `${r.daysLeft} days`),
    },
  ];
  return (
    <div className="flex flex-col gap-4" data-testid="expiring-docs">
      <FormField label="Show" className="w-full @2xl:w-56">
        <Select
          options={[
            { value: "expiring", label: "Expiring within 30 days" },
            { value: "expired", label: "Expired" },
          ]}
          value={status}
          onValueChange={(v) => {
            setStatus(v as "expiring" | "expired");
          }}
        />
      </FormField>
      {res.state === "error" ? (
        <LoadFailure failure={res.failure} onRetry={() => void reload()} resource="the expiring documents" next="/admin/verification?tab=expiring" headingLevel={3} />
      ) : (
        <DataTable
          label={status === "expiring" ? "Documents expiring within 30 days" : "Expired documents"}
          columns={columns}
          rows={res.state === "ready" ? res.data.items : []}
          getRowId={(r) => r.documentId}
          getRowLabel={(r) => `${r.supplier.name} ${docKindLabel(r.kind)}`}
          loading={res.state === "loading"}
          manualSort
          columnToggle={false}
          rowActions={(r) => (
            <Button asChild size="sm" variant="outline">
              <Link href={`/admin/suppliers?q=${encodeURIComponent(r.supplier.id)}`} aria-label={`View ${r.supplier.name}`}>
                View
              </Link>
            </Button>
          )}
          empty={
            <EmptyState
              headingLevel={3}
              icon={<ShieldCheck size={24} />}
              title={status === "expiring" ? "No documents expire in the next 30 days" : "No expired documents"}
              description="The daily expiry check flags documents here and notifies suppliers."
            />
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

/** Side card: the next five documents to expire. */
function ExpiringShortList() {
  const { res, reload } = useResource(() => listExpiringDocuments("expiring", undefined, 5));
  if (res.state === "loading") return <Skeleton className="h-24 w-full" />;
  if (res.state === "error") {
    return (
      <ErrorState
        headingLevel={3}
        title="Couldn't load expiring documents"
        message={describeFailure(res.failure)}
        onRetry={() => void reload()}
      />
    );
  }
  if (res.data.items.length === 0) {
    return (
      <p className="t-body text-ink-muted" data-testid="expiring-short-empty">
        No documents expire in the next 30 days.
      </p>
    );
  }
  return (
    <ul className="m-0 flex list-none flex-col divide-y divide-line p-0" data-testid="expiring-short">
      {res.data.items.map((d) => (
        <li key={d.documentId} className="flex items-center gap-3 py-2">
          <CircleAlert aria-hidden="true" size={18} className="shrink-0 text-caution" />
          <div className="min-w-0 flex-1">
            <p className="t-body-strong truncate text-ink">{d.supplier.name}</p>
            <p className="t-small text-ink-muted">
              {docKindLabel(d.kind)} expires {dateText(d.expiresAt)}
            </p>
          </div>
          <Button asChild size="sm" variant="outline">
            <Link href={`/admin/suppliers?q=${encodeURIComponent(d.supplier.id)}`} aria-label={`View ${d.supplier.name}`}>
              View
            </Link>
          </Button>
        </li>
      ))}
    </ul>
  );
}
