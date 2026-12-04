"use client";
// WF-072 / WF-106 `/admin/disputes` (T5-16; spec 06 §12; D-13 one implementation, `?view=board` is the case board).
// ADSP-01 with status tabs (counts from `statusCounts`), filters (category, owner: me / unassigned, escalated), search
// (DSP- / ORD- id, company names) and sort (oldest first by default). 06 §12 columns: dispute, order, buyer / supplier,
// issue, amount at stake (masked for Operations and Support, BR-FIN-11), owner, age, status (+ Escalated). Priority and
// first-response due appear only when the API returns them (FF_DISPUTE_MEDIATION, B-31). The board groups the same
// data by status (first 100 cases). View: `admin.disputes.view`; actions live on the case page.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Search } from "lucide-react";
import {
  DISPUTE_STATUSES,
  type Currency,
  type DisputeCategory,
  type DisputeStatus,
} from "@tenzen/shared";
import {
  Badge,
  Breadcrumbs,
  Button,
  Card,
  Checkbox,
  CursorPagination,
  DataTable,
  DisputeStatusBadge,
  EmptyState,
  FormField,
  Input,
  MaskedAmount,
  RecordId,
  Select,
  cn,
  type Column,
} from "@tenzen/ui";
import { ListSkeleton, LoadFailure, PageHeader, useResource } from "@/components/admin/common/ui";
import { LinkTabs } from "@/components/admin/orders/shared";
import { listAdminDisputes, type AdminDisputeSort, type AdminDisputeSummary } from "./api";
import { DISPUTE_CATEGORY_OPTIONS, DISPUTE_STATUS_TEXT, ageText, categoryLabel } from "./labels";
import {
  ACTIVE_DISPUTE_STATUSES,
  DISPUTE_STATUS_TABS,
  disputeHref,
  type DisputeListView,
  type DisputeStatusTab,
} from "./views";

const ACTIVE = ACTIVE_DISPUTE_STATUSES;

const SORTS: { value: AdminDisputeSort; label: string }[] = [
  { value: "created_asc", label: "Oldest first" },
  { value: "created_desc", label: "Newest first" },
  { value: "updated_desc", label: "Recently updated" },
];

interface Filters {
  category: DisputeCategory | "any";
  owner: "any" | "me" | "unassigned";
  escalated: boolean;
}
const NO_FILTERS: Filters = { category: "any", owner: "any", escalated: false };

export function AdminDisputesScreen({
  view,
  statusTab,
  initialQ,
  userId,
  fromSupport = false,
}: {
  view: DisputeListView;
  statusTab: DisputeStatusTab;
  initialQ: string | undefined;
  userId: string;
  /** UX-10: a Support agent reached this from the Support sidebar; the breadcrumb leads back to their console. */
  fromSupport?: boolean;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<Filters>(NO_FILTERS);
  const [applied, setApplied] = useState<Filters>(NO_FILTERS);
  const [draftQ, setDraftQ] = useState(initialQ ?? "");
  const [q, setQ] = useState(initialQ ?? "");
  const [sort, setSort] = useState<AdminDisputeSort>("created_asc");
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const cursor = cursors[cursors.length - 1];
  const resetPage = () => setCursors([undefined]);

  const status: DisputeStatus[] | undefined =
    view === "board" || statusTab === "all"
      ? undefined
      : statusTab === "active"
        ? [...ACTIVE]
        : [statusTab];
  const { res, reload } = useResource(
    () =>
      listAdminDisputes({
        status,
        ...(applied.category !== "any" ? { category: applied.category } : {}),
        ...(applied.owner === "me" ? { ownerId: userId } : {}),
        ...(applied.owner === "unassigned" ? { unassigned: true } : {}),
        ...(applied.escalated ? { escalated: true } : {}),
        sort,
        ...(q ? { q } : {}),
        ...(view === "list" && cursor ? { cursor } : {}),
        limit: view === "board" ? 100 : 25,
      }),
    [view, statusTab, applied, q, sort, view === "list" ? cursor : null],
  );

  const urlFor = (v: DisputeListView, s: DisputeStatusTab, nextQ = q) => {
    const p = new URLSearchParams();
    if (v === "board") p.set("view", "board");
    if (v === "list" && s !== "all") p.set("status", s);
    if (nextQ) p.set("q", nextQ);
    const str = p.toString();
    return `/admin/disputes${str ? `?${str}` : ""}`;
  };
  const filtered = q !== "" || JSON.stringify(applied) !== JSON.stringify(NO_FILTERS);
  const clear = () => {
    setDraft(NO_FILTERS);
    setApplied(NO_FILTERS);
    setDraftQ("");
    setQ("");
    resetPage();
    router.replace(urlFor(view, statusTab, ""), { scroll: false });
  };
  const counts = res.state === "ready" ? res.data.statusCounts : null;
  const tabCount = (t: DisputeStatusTab) =>
    !counts
      ? null
      : t === "all"
        ? DISPUTE_STATUSES.reduce((n, s) => n + counts[s], 0)
        : t === "active"
          ? ACTIVE.reduce((n, s) => n + counts[s], 0)
          : counts[t];
  const showPriority = res.state === "ready" && res.data.items.some((r) => r.priority != null);

  return (
    <div
      className="mx-auto flex max-w-(--layout-content-max) flex-col gap-6"
      data-testid="disputes-screen"
    >
      <PageHeader
        breadcrumb={
          fromSupport ? (
            <div data-testid="dispute-support-breadcrumb">
              <Breadcrumbs
                linkComponent={Link}
                items={[{ label: "Support console", href: "/support" }, { label: "Dispute cases" }]}
              />
            </div>
          ) : undefined
        }
        title={view === "board" ? "Dispute Case Board" : "Dispute Management"}
        subtitle="Open disputes hold payment clearance until they are resolved."
        actions={
          <nav aria-label="Layout" className="flex gap-2" data-testid="dispute-view-switch">
            <Button asChild variant={view === "list" ? "secondary" : "outline"} size="sm">
              <Link
                href={urlFor("list", statusTab)}
                aria-current={view === "list" ? "page" : undefined}
              >
                List View
              </Link>
            </Button>
            <Button asChild variant={view === "board" ? "secondary" : "outline"} size="sm">
              <Link
                href={urlFor("board", statusTab)}
                aria-current={view === "board" ? "page" : undefined}
              >
                Case Board
              </Link>
            </Button>
          </nav>
        }
      />

      {view === "list" ? (
        <LinkTabs
          label="Dispute status"
          testId="dispute-status-tabs"
          current={statusTab}
          items={DISPUTE_STATUS_TABS.map((t) => {
            const n = tabCount(t);
            return {
              value: t,
              href: urlFor("list", t),
              label: (
                <>
                  {t === "all" ? "All" : t === "active" ? "Active" : DISPUTE_STATUS_TEXT[t]}
                  {n !== null ? (
                    <Badge tone="neutral" className="ml-1">
                      {n}
                    </Badge>
                  ) : null}
                </>
              ),
            };
          })}
        />
      ) : null}

      <div className="flex flex-col gap-4">
        <form
          className="grid gap-3 @2xl:grid-cols-2 @5xl:grid-cols-[repeat(3,minmax(0,1fr))_auto] @5xl:items-end"
          aria-label="Filter disputes"
          data-testid="dispute-filters"
          onSubmit={(e) => {
            e.preventDefault();
            setApplied(draft);
            resetPage();
          }}
        >
          <FormField label="Issue">
            <Select
              options={[{ value: "any", label: "Any issue" }, ...DISPUTE_CATEGORY_OPTIONS]}
              value={draft.category}
              onValueChange={(v) => setDraft((d) => ({ ...d, category: v as Filters["category"] }))}
              aria-label="Issue"
            />
          </FormField>
          <FormField label="Owner">
            <Select
              options={[
                { value: "any", label: "Anyone" },
                { value: "me", label: "Assigned to me" },
                { value: "unassigned", label: "Unassigned" },
              ]}
              value={draft.owner}
              onValueChange={(v) => setDraft((d) => ({ ...d, owner: v as Filters["owner"] }))}
              aria-label="Owner"
            />
          </FormField>
          <div className="flex min-h-10 items-end">
            <Checkbox
              label="Escalated only"
              checked={draft.escalated}
              onCheckedChange={(c) => setDraft((d) => ({ ...d, escalated: c === true }))}
            />
          </div>
          <div className="flex flex-wrap gap-2 @2xl:col-span-2 @5xl:col-span-1">
            <Button type="submit" variant="secondary" data-testid="apply-filters">
              Apply Filters
            </Button>
            {filtered ? (
              <Button type="button" variant="ghost" onClick={clear}>
                Clear
              </Button>
            ) : null}
          </div>
        </form>

        <div className="flex flex-col gap-3 @2xl:flex-row @2xl:items-end">
          <form
            role="search"
            aria-label="Search disputes"
            className="flex min-w-0 flex-1 items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              setQ(draftQ.trim());
              resetPage();
              router.replace(urlFor(view, statusTab, draftQ.trim()), { scroll: false });
            }}
          >
            <FormField label="Search" className="min-w-0 flex-1">
              <Input
                type="search"
                value={draftQ}
                maxLength={200}
                onChange={(e) => setDraftQ(e.target.value)}
                placeholder="DSP or ORD ID, buyer or supplier"
                prefix={<Search aria-hidden="true" size={16} />}
                data-testid="dispute-search"
              />
            </FormField>
            <Button type="submit" variant="secondary" data-testid="dispute-search-submit">
              <Search aria-hidden="true" size={16} />
              Search
            </Button>
          </form>
          <FormField label="Sort by" className="@2xl:w-56">
            <Select
              options={SORTS}
              value={sort}
              onValueChange={(v) => {
                setSort(v as AdminDisputeSort);
                resetPage();
              }}
              aria-label="Sort by"
            />
          </FormField>
        </div>

        {res.state === "loading" ? (
          <ListSkeleton label="Loading disputes" columns={8} />
        ) : res.state === "error" ? (
          <LoadFailure
            failure={res.failure}
            onRetry={() => void reload()}
            resource="the dispute queue"
            next={urlFor(view, statusTab)}
          />
        ) : view === "board" ? (
          <Board
            items={res.data.items}
            counts={res.data.statusCounts}
            more={!!res.data.nextCursor}
            filtered={filtered}
          />
        ) : (
          <>
            <DataTable<AdminDisputeSummary>
              // Spec 06 §12 columns from 896 px of content width: a 1280 px viewport beside the console sidebar shows
              // the table (5xl = 1024 px fell back to cards there); 375/768 keep the card list.
              tableFrom="4xl"
              mobileStatus="below"
              label="Disputes"
              columns={columns(showPriority)}
              rows={res.data.items}
              getRowId={(r) => r.id}
              getRowLabel={(r) => r.id}
              columnToggle={false}
              mobileFieldLimit={3}
              maxHeightClass="max-h-none"
              rowActions={(r) => (
                <Button asChild variant="outline" size="sm">
                  <Link
                    href={disputeHref(r.id)}
                    aria-label={`Open ${r.id}`}
                    data-testid={`open-${r.id}`}
                  >
                    Open
                  </Link>
                </Button>
              )}
              empty={
                filtered || statusTab !== "all" ? (
                  <EmptyState
                    title="No disputes match this view"
                    description="Try another status, or clear the filters."
                    action={
                      filtered ? (
                        <Button variant="outline" onClick={clear} data-testid="clear-filters">
                          Clear Filters
                        </Button>
                      ) : undefined
                    }
                  />
                ) : (
                  <EmptyState
                    title="No disputes yet"
                    description="Disputes appear here as soon as a buyer or supplier opens one on an order."
                  />
                )
              }
            />
            {cursors.length > 1 || res.data.nextCursor ? (
              <CursorPagination
                hasPrev={cursors.length > 1}
                hasNext={!!res.data.nextCursor}
                onPrev={() => setCursors((c) => c.slice(0, -1))}
                onNext={() => setCursors((c) => [...c, res.data.nextCursor ?? undefined])}
                summary={`Page ${cursors.length}`}
              />
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}

function Claim({ r }: { r: AdminDisputeSummary }) {
  return (
    <MaskedAmount
      amountMinor={r.amountAtStake?.amountMinor ?? null}
      currency={(r.amountAtStake?.currency as Currency) ?? "USD"}
      masked={r.masked}
    />
  );
}

function StatusCell({ r }: { r: AdminDisputeSummary }) {
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <DisputeStatusBadge status={r.status} />
      {r.escalated ? (
        <Badge tone="error" data-testid={`escalated-${r.id}`}>
          Escalated
        </Badge>
      ) : null}
    </span>
  );
}

const PRIORITY_TEXT: Record<string, string> = { low: "Low", medium: "Medium", high: "High" };

function columns(showPriority: boolean): Column<AdminDisputeSummary>[] {
  const cols: Column<AdminDisputeSummary>[] = [
    {
      id: "dispute",
      header: "Dispute",
      hideable: false,
      mobile: "title",
      cell: (r) => (
        <Link
          href={disputeHref(r.id)}
          className="t-body-strong text-ink underline-offset-2 hover:underline"
          data-testid={`dispute-link-${r.id}`}
        >
          <RecordId id={r.id} />
        </Link>
      ),
    },
    {
      id: "order",
      header: "Order",
      cell: (r) => (
        <Link
          href={`/admin/orders/${encodeURIComponent(r.order.id)}`}
          className="text-ink underline underline-offset-2"
        >
          {r.order.id}
        </Link>
      ),
    },
    {
      id: "parties",
      header: "Buyer / Supplier",
      mobile: "field",
      cell: (r) => (
        <span className="flex flex-col">
          <span className="text-ink">{r.buyer.name}</span>
          <span className="t-small text-ink-muted">{r.supplier.name}</span>
        </span>
      ),
    },
    {
      id: "issue",
      header: "Issue",
      mobile: "field",
      cell: (r) => (
        <span className="flex flex-col">
          <span>{categoryLabel(r.category)}</span>
          <span className="t-small text-ink-muted">Opened by the {r.openedBy}</span>
        </span>
      ),
    },
    { id: "claim", header: "Claim", align: "right", cell: (r) => <Claim r={r} /> },
  ];
  if (showPriority)
    cols.push({
      id: "priority",
      header: "Priority",
      cell: (r) => (r.priority ? (PRIORITY_TEXT[r.priority] ?? r.priority) : "—"),
    });
  cols.push(
    {
      id: "owner",
      header: "Owner",
      mobile: "field",
      cell: (r) => (r.owner ? r.owner.name : <span className="text-ink-muted">Unassigned</span>),
    },
    {
      id: "age",
      header: "Age",
      cell: (r) => <span className="whitespace-nowrap">{ageText(r.openedAt)}</span>,
    },
    { id: "status", header: "Status", mobile: "status", cell: (r) => <StatusCell r={r} /> },
  );
  return cols;
}

// ---- Board (WF-106) ---------------------------------------------------------------------------------------------------

function Board({
  items,
  counts,
  more,
  filtered,
}: {
  items: readonly AdminDisputeSummary[];
  counts: Record<DisputeStatus, number>;
  more: boolean;
  filtered: boolean;
}) {
  if (items.length === 0) {
    return (
      <EmptyState
        title={filtered ? "No disputes match these filters" : "No disputes yet"}
        description={
          filtered
            ? "Clear the filters to see every case."
            : "Disputes appear here as soon as a buyer or supplier opens one on an order."
        }
      />
    );
  }
  return (
    <div className="flex flex-col gap-3" data-testid="dispute-board">
      {more ? (
        <p className="t-small text-ink-muted" role="status">
          Showing the first {items.length} cases. Use the list view or filters to see the rest.
        </p>
      ) : null}
      <div className="grid gap-4 @3xl:grid-cols-2 @6xl:grid-cols-5">
        {DISPUTE_STATUSES.map((s) => {
          const col = items.filter((r) => r.status === s);
          const hid = `board-${s}-h`;
          return (
            <section
              key={s}
              aria-labelledby={hid}
              className="flex min-w-0 flex-col gap-3 rounded-md bg-surface p-3"
              data-testid={`board-column-${s}`}
            >
              <h2
                id={hid}
                className="t-body-strong flex items-center justify-between gap-2 text-ink"
              >
                {DISPUTE_STATUS_TEXT[s]}
                <Badge tone="neutral">{counts[s]}</Badge>
              </h2>
              {col.length === 0 ? (
                <p className="t-small text-ink-muted">No cases.</p>
              ) : (
                <ul className="m-0 flex list-none flex-col gap-2 p-0">
                  {col.map((r) => (
                    <li key={r.id}>
                      <Card
                        className={cn("flex flex-col gap-1.5 p-3")}
                        data-testid={`board-card-${r.id}`}
                      >
                        <Link
                          href={disputeHref(r.id)}
                          className="t-body-strong text-ink underline-offset-2 hover:underline"
                        >
                          {r.id} · {r.order.id}
                        </Link>
                        <span className="t-small text-ink">{categoryLabel(r.category)}</span>
                        <span className="t-small text-ink-muted">
                          {r.buyer.name} vs {r.supplier.name}
                        </span>
                        <span className="t-small flex flex-wrap items-center gap-x-2 gap-y-1 text-ink-muted">
                          <span>
                            {s === "resolved" || s === "closed" ? "—" : ageText(r.openedAt)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{r.owner ? r.owner.name : "Unassigned"}</span>
                          {r.priority ? (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{PRIORITY_TEXT[r.priority] ?? r.priority}</span>
                            </>
                          ) : null}
                        </span>
                        <span className="t-small flex flex-wrap items-center gap-2">
                          <Claim r={r} />
                          {r.escalated ? <Badge tone="error">Escalated</Badge> : null}
                        </span>
                      </Card>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
