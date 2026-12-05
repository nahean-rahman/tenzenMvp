"use client";
// WF-067 trade monitoring lists (spec 06 §8): `/admin/inquiries` (ATRD-01), `/admin/rfqs` (ATRD-03) and
// `/admin/quotations` (ATRD-05). Search, filters (status, category, country, age, flagged; plus signal, assignee,
// RFQ visibility, quotation source, and held only with FF_TRADE_HOLD), the monitoring signals per row (unanswered
// > 48h, 0 quotes after 72h, flagged; held / escalated only with their flags), DataTable with the mobile card list,
// cursor paging and "Inspect" to the detail page. Read-only: every action lives on the detail page.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, type ReactNode } from "react";
import { Search } from "lucide-react";
import { formatMoney, type Currency } from "@tenzen/shared";
import {
  Button,
  Checkbox,
  Combobox,
  CursorPagination,
  DataTable,
  DateText,
  EmptyState,
  FormField,
  Input,
  RecordId,
  Select,
  StatusBadge,
  countryName,
  type Column,
} from "@tenzen/ui";
import { publicCategories, type ApiResult, type Page } from "../common/api";
import { ListSkeleton, LoadFailure, PageHeader, useResource } from "../common/ui";
import {
  listInquiries,
  listQuotations,
  listRfqs,
  type AdminInquirySummary,
  type AdminQuotationSummary,
  type AdminRfqSummary,
  type TradeSignal,
} from "./api";
import {
  AGE_OPTIONS,
  ASSIGNED_OPTIONS,
  KIND_NOUN,
  KIND_TITLE,
  LIST_HREF,
  SIGNAL_LABEL,
  SORT_OPTIONS,
  SOURCE_LABEL,
  STATUS_OPTIONS,
  VISIBILITY_LABEL,
  detailHref,
  signalsFor,
  tradeListUrl,
  type TradeKind,
} from "./labels";
import { MONITORING_SUBTITLE, MONITORING_TITLE, SignalBadges, TradeTabs } from "./shared";

export interface CountryOption {
  value: string;
  label: string;
}

type Filters = {
  status: string;
  category: string;
  countryA: string | null;
  countryB: string | null;
  age: string;
  signal: string;
  assigned: string;
  visibility: string;
  source: string;
  flagged: boolean;
  held: boolean;
};
const NO_FILTERS: Filters = {
  status: "any",
  category: "any",
  countryA: null,
  countryB: null,
  age: "any",
  signal: "any",
  assigned: "any",
  visibility: "any",
  source: "any",
  flagged: false,
  held: false,
};

/** The two country filters of each list (ATRD-01/03/05). */
const COUNTRY_FIELDS: Record<TradeKind, [string, string]> = {
  inquiry: ["Buyer country", "Supplier country"],
  rfq: ["Buyer country", "Destination country"],
  quotation: ["Supplier country", "Buyer country"],
};

type Row = AdminInquirySummary | AdminRfqSummary | AdminQuotationSummary;

export function TradeListScreen({
  kind,
  holdOn,
  escalationOn,
  countries,
  initial,
}: {
  kind: TradeKind;
  /** FF_TRADE_HOLD: the held filter and signal. */
  holdOn: boolean;
  /** FF_TRADE_ESCALATION: the escalated signal. */
  escalationOn: boolean;
  countries: readonly CountryOption[];
  /** From the URL: `?signal=`, `?status=`, `?flagged=true`, `?q=`. */
  initial: { signal?: string | undefined; status?: string | undefined; flagged?: boolean | undefined; q?: string | undefined };
}) {
  const signals = signalsFor(kind, { hold: holdOn, escalation: escalationOn });
  const start: Filters = {
    ...NO_FILTERS,
    ...(initial.signal && (signals as string[]).includes(initial.signal) ? { signal: initial.signal } : {}),
    ...(initial.status && STATUS_OPTIONS[kind].some((o) => o.value === initial.status) ? { status: initial.status } : {}),
    ...(initial.flagged ? { flagged: true } : {}),
  };
  const [draft, setDraft] = useState<Filters>(start);
  const [applied, setApplied] = useState<Filters>(start);
  const [draftQ, setDraftQ] = useState(initial.q ?? "");
  const [q, setQ] = useState(initial.q ?? "");
  const [sort, setSort] = useState(SORT_OPTIONS[kind][0]!.value);
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const cursor = cursors[cursors.length - 1];
  const resetPage = () => setCursors([undefined]);
  const router = useRouter();
  // Keep the URL in step with the applied filters and search (replace: no history entry per change), so a reload
  // never re-applies a cleared `?q=` (T3-33).
  const syncUrl = (f: Filters, nextQ: string) => router.replace(tradeListUrl(kind, f, nextQ), { scroll: false });

  const cats = useResource(() => publicCategories(), []);
  const categoryOptions = useMemo(() => {
    const out = [{ value: "any", label: "All categories" }];
    if (cats.res.state === "ready") {
      for (const c of cats.res.data.items) {
        out.push({ value: c.id, label: c.name });
        for (const ch of c.children ?? []) out.push({ value: ch.id, label: `${c.name} › ${ch.name}` });
      }
    }
    return out;
  }, [cats.res]);

  const a = applied;
  const opt = (v: string) => (v === "any" ? undefined : v);
  const common = {
    category: opt(a.category),
    minAgeHours: a.age === "any" ? undefined : Number(a.age),
    flagged: a.flagged ? true : undefined,
    signal: opt(a.signal) as TradeSignal | undefined,
    assignedTo: opt(a.assigned),
    q: q || undefined,
    cursor,
  };
  const held = holdOn && a.held ? true : undefined;
  const load = (): Promise<ApiResult<Page<Row>>> => {
    if (kind === "inquiry") {
      return listInquiries({
        ...common,
        status: opt(a.status) as AdminInquirySummary["status"] | undefined,
        buyerCountry: a.countryA ?? undefined,
        supplierCountry: a.countryB ?? undefined,
        held,
        sort: sort as "created_desc",
      });
    }
    if (kind === "rfq") {
      return listRfqs({
        ...common,
        status: opt(a.status) as AdminRfqSummary["status"] | undefined,
        buyerCountry: a.countryA ?? undefined,
        destinationCountry: a.countryB ?? undefined,
        visibility: opt(a.visibility) as AdminRfqSummary["visibility"] | undefined,
        held,
        sort: sort as "published_desc",
      });
    }
    return listQuotations({
      ...common,
      status: opt(a.status) as AdminQuotationSummary["status"] | undefined,
      supplierCountry: a.countryA ?? undefined,
      buyerCountry: a.countryB ?? undefined,
      source: opt(a.source) as AdminQuotationSummary["source"]["kind"] | undefined,
      sort: sort as "created_desc",
    });
  };
  const { res, reload } = useResource(load, [kind, applied, q, sort, cursor]);

  const filtered = q !== "" || JSON.stringify(applied) !== JSON.stringify(NO_FILTERS);
  const clear = () => {
    setDraft(NO_FILTERS);
    setApplied(NO_FILTERS);
    setDraftQ("");
    setQ("");
    resetPage();
    syncUrl(NO_FILTERS, "");
  };

  const columns = useMemo(() => columnsFor(kind), [kind]);
  const [countryA, countryB] = COUNTRY_FIELDS[kind];
  const signalOptions = [{ value: "any", label: "Any signal" }, ...signals.map((s) => ({ value: s, label: SIGNAL_LABEL[s] }))];
  const noun = KIND_NOUN[kind];

  return (
    <div className="mx-auto flex max-w-(--layout-content-max) flex-col gap-6" data-testid={`trade-list-${kind}`}>
      <PageHeader title={MONITORING_TITLE} subtitle={MONITORING_SUBTITLE} />
      <TradeTabs current={kind} />
      <div className="grid gap-6 @6xl:grid-cols-[260px_minmax(0,1fr)]">
        <form
          aria-label={`${KIND_TITLE[kind]} filters`}
          className="grid h-fit gap-4 rounded-lg border border-line bg-surface p-4 @2xl:grid-cols-2 @2xl:items-end @4xl:grid-cols-4 @6xl:grid-cols-1 @6xl:items-stretch"
          data-testid="trade-filters"
          onSubmit={(e) => {
            e.preventDefault();
            setApplied(draft);
            resetPage();
            syncUrl(draft, q);
          }}
        >
          <h2 className="t-h3 text-ink @2xl:col-span-2 @4xl:col-span-4 @6xl:col-span-1">Filters</h2>
          <FormField label="Status">
            <Select options={STATUS_OPTIONS[kind]} value={draft.status} onValueChange={(v) => setDraft({ ...draft, status: v })} />
          </FormField>
          <FormField label="Signal">
            <Select options={signalOptions} value={draft.signal} onValueChange={(v) => setDraft({ ...draft, signal: v })} />
          </FormField>
          <FormField label="Category">
            <Select
              options={categoryOptions}
              value={draft.category}
              onValueChange={(v) => setDraft({ ...draft, category: v })}
            />
          </FormField>
          <FormField label={countryA}>
            <Combobox
              options={countries}
              value={draft.countryA}
              onValueChange={(v) => setDraft({ ...draft, countryA: v })}
              placeholder="Any country"
            />
          </FormField>
          <FormField label={countryB}>
            <Combobox
              options={countries}
              value={draft.countryB}
              onValueChange={(v) => setDraft({ ...draft, countryB: v })}
              placeholder="Any country"
            />
          </FormField>
          <FormField label="Age">
            <Select options={AGE_OPTIONS} value={draft.age} onValueChange={(v) => setDraft({ ...draft, age: v })} />
          </FormField>
          {kind === "rfq" ? (
            <FormField label="Visibility">
              <Select
                options={[
                  { value: "any", label: "Any visibility" },
                  ...Object.entries(VISIBILITY_LABEL).map(([value, label]) => ({ value, label })),
                ]}
                value={draft.visibility}
                onValueChange={(v) => setDraft({ ...draft, visibility: v })}
              />
            </FormField>
          ) : null}
          {kind === "quotation" ? (
            <FormField label="Source">
              <Select
                options={[
                  { value: "any", label: "RFQs and inquiries" },
                  ...Object.entries(SOURCE_LABEL).map(([value, label]) => ({ value, label })),
                ]}
                value={draft.source}
                onValueChange={(v) => setDraft({ ...draft, source: v })}
              />
            </FormField>
          ) : null}
          <FormField label="Assignee">
            <Select options={ASSIGNED_OPTIONS} value={draft.assigned} onValueChange={(v) => setDraft({ ...draft, assigned: v })} />
          </FormField>
          <Checkbox
            className="@2xl:pb-2.5 @6xl:pb-0"
            label="Flagged only"
            checked={draft.flagged}
            onCheckedChange={(c) => setDraft({ ...draft, flagged: c === true })}
            data-testid="filter-flagged"
          />
          {holdOn && kind !== "quotation" ? (
            <Checkbox
              className="@2xl:pb-2.5 @6xl:pb-0"
              label="Held only"
              checked={draft.held}
              onCheckedChange={(c) => setDraft({ ...draft, held: c === true })}
            />
          ) : null}
          <div className="flex flex-wrap gap-2 @2xl:col-span-2 @4xl:col-span-4 @6xl:col-span-1">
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

        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-col gap-3 @2xl:flex-row @2xl:items-end">
            <form
              role="search"
              aria-label={`Search ${KIND_TITLE[kind]}`}
              className="flex min-w-0 flex-1 items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                setQ(draftQ.trim());
                resetPage();
                syncUrl(applied, draftQ.trim());
              }}
            >
              <FormField label="Search" className="min-w-0 flex-1">
                <Input
                  type="search"
                  value={draftQ}
                  onChange={(e) => setDraftQ(e.target.value)}
                  placeholder={SEARCH_HINT[kind]}
                  prefix={<Search aria-hidden="true" size={16} />}
                  data-testid="trade-search"
                />
              </FormField>
              <Button type="submit" variant="outline" data-testid="trade-search-submit">
                Search
              </Button>
            </form>
            <FormField label="Sort by" className="@2xl:w-52">
              <Select
                options={SORT_OPTIONS[kind]}
                value={sort}
                onValueChange={(v) => {
                  setSort(v);
                  resetPage();
                }}
              />
            </FormField>
          </div>

          {res.state === "loading" ? (
            <ListSkeleton label={`Loading ${KIND_TITLE[kind]}`} columns={7} />
          ) : res.state === "error" ? (
            <LoadFailure
              failure={res.failure}
              onRetry={() => void reload()}
              resource={`the ${noun === "RFQ" ? "RFQ" : noun} list`}
              next={LIST_HREF[kind]}
            />
          ) : (
            <>
              <DataTable<Row>
                tableFrom="4xl"
                label={KIND_TITLE[kind]}
                columns={columns}
                rows={res.data.items}
                getRowId={(r) => r.id}
                getRowLabel={(r) => r.id}
                columnToggle={false}
                // Three party / date fields plus the signals: every list keeps its signals on the phone card.
                mobileFieldLimit={4}
                maxHeightClass="max-h-none"
                className="[&_tr>*:last-child]:sticky [&_tr>*:last-child]:right-0 [&_tr>td:last-child]:bg-surface [&_tr>th:last-child]:bg-slate-teal-25"
                rowActions={(r) => (
                  <Button asChild variant="outline" size="sm">
                    <Link href={detailHref(kind, r.id)} aria-label={`Inspect ${r.id}`} data-testid={`inspect-${r.id}`}>
                      Inspect
                    </Link>
                  </Button>
                )}
                empty={
                  filtered ? (
                    <EmptyState
                      title={`No ${KIND_TITLE[kind] === "RFQs" ? "RFQs" : KIND_TITLE[kind].toLowerCase()} match these filters`}
                      description="Try another status or signal, or clear the filters."
                      action={
                        <Button variant="outline" onClick={clear} data-testid="clear-filters">
                          Clear Filters
                        </Button>
                      }
                    />
                  ) : (
                    <EmptyState
                      title={`No ${KIND_TITLE[kind] === "RFQs" ? "RFQs" : KIND_TITLE[kind].toLowerCase()} yet`}
                      description="Records appear here as soon as buyers and suppliers start trading."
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
    </div>
  );
}

const SEARCH_HINT: Record<TradeKind, string> = {
  inquiry: "Search INQ ID, product, buyer or supplier",
  rfq: "Search RFQ ID, title or buyer",
  quotation: "Search QT ID, supplier, buyer or RFQ title",
};

const moneyText = (m: { amountMinor: number; currency: string } | null) =>
  m ? formatMoney({ amountMinor: m.amountMinor, currency: m.currency as Currency }) : "—";

function Stack({ title, sub }: { title: ReactNode; sub?: ReactNode }) {
  return (
    <span className="flex min-w-0 flex-col">
      <span className="t-body-strong text-ink [overflow-wrap:anywhere]">{title}</span>
      {sub ? <span className="t-small text-ink-muted">{sub}</span> : null}
    </span>
  );
}

const signalsColumn: Column<Row> = {
  id: "signals",
  header: "Signals",
  mobile: "field",
  cell: (r) => <SignalBadges signals={r.signals} flagCount={r.openFlagCount} />,
};
const assigneeColumn: Column<Row> = {
  id: "assignee",
  header: "Assignee",
  cell: (r) => (r.case.assignee ? <span className="[overflow-wrap:anywhere]">{r.case.assignee.name}</span> : <span className="text-ink-muted">Unassigned</span>),
};

function columnsFor(kind: TradeKind): Column<Row>[] {
  if (kind === "inquiry") {
    const c: Column<AdminInquirySummary>[] = [
      {
        id: "inquiry",
        header: "Inquiry",
        hideable: false,
        mobile: "title",
        cell: (r) => <Stack title={r.product?.name ?? "Supplier inquiry"} sub={<RecordId id={r.id} className="text-ink-muted" />} />,
      },
      { id: "buyer", header: "Buyer", mobile: "field", cell: (r) => <Stack title={r.buyer.companyName} sub={countryName(r.buyer.country)} /> },
      { id: "supplier", header: "Supplier", mobile: "field", cell: (r) => r.supplier.name },
      { id: "created", header: "Sent", mobile: "field", cell: (r) => <DateText value={r.createdAt} /> },
      { id: "status", header: "Status", mobile: "status", cell: (r) => <StatusBadge domain="inquiry" status={r.status} /> },
    ];
    return [...(c as Column<Row>[]), signalsColumn, assigneeColumn];
  }
  if (kind === "rfq") {
    const c: Column<AdminRfqSummary>[] = [
      {
        id: "rfq",
        header: "RFQ",
        hideable: false,
        mobile: "title",
        cell: (r) => <Stack title={r.title} sub={<RecordId id={r.id} className="text-ink-muted" />} />,
      },
      { id: "buyer", header: "Buyer", mobile: "field", cell: (r) => <Stack title={r.buyer.companyName} sub={r.buyer.id} /> },
      { id: "quotes", header: "Quotes", align: "right", mobile: "field", cell: (r) => r.quoteCount },
      {
        id: "deadline",
        header: "Deadline",
        mobile: "field",
        cell: (r) => (r.deadline ? <DateText value={r.deadline} /> : "—"),
      },
      { id: "status", header: "Status", mobile: "status", cell: (r) => <StatusBadge domain="rfq" status={r.status} /> },
    ];
    return [...(c as Column<Row>[]), signalsColumn, assigneeColumn];
  }
  const c: Column<AdminQuotationSummary>[] = [
    {
      id: "quotation",
      header: "Quotation",
      hideable: false,
      mobile: "title",
      cell: (r) => (
        <Stack
          title={<RecordId id={r.id} />}
          sub={
            r.source.rfq
              ? `${r.source.rfq.title} (${r.source.rfq.id})`
              : r.source.inquiry
                ? `Inquiry ${r.source.inquiry.id}`
                : null
          }
        />
      ),
    },
    { id: "supplier", header: "Supplier", mobile: "field", cell: (r) => r.supplier.name },
    { id: "buyer", header: "Buyer", mobile: "field", cell: (r) => r.buyer.companyName },
    { id: "total", header: "Total", align: "right", mobile: "field", cell: (r) => <span className="tabular-nums whitespace-nowrap">{moneyText(r.total)}</span> },
    { id: "status", header: "Status", mobile: "status", cell: (r) => <StatusBadge domain="quotation" status={r.status} /> },
  ];
  return [...(c as Column<Row>[]), signalsColumn, assigneeColumn];
}
