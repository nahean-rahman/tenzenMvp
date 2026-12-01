"use client";
import { Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Button,
  Card,
  cn,
  CursorPagination,
  DataTable,
  DateText,
  EmptyState,
  FormField,
  Input,
  RecordId,
  RfqStatusBadge,
  type Column,
} from "@tenzen/ui";
import Link from "@/components/link";
import { PanelLoadFailure, PanelSkeleton } from "@/components/buyer/states";
import {
  listMyRfqs,
  type ApiFailure,
  type BuyerRfqTab,
  type RfqPage,
  type RfqSummary,
} from "./api";
import { countryLabel, RFQ_TABS } from "./labels";
import { DeleteDraftAction } from "./rfq-dialogs";

const PAGE = 20;

type State =
  | { state: "loading" }
  | { state: "error"; failure: ApiFailure }
  | { state: "ready"; page: RfqPage };

export const rfqLinkClass =
  "rounded-sm text-ink underline-offset-2 hover:text-brand-orange-ink hover:underline focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent";

function listHref(tab: BuyerRfqTab | "all", q: string) {
  const p = new URLSearchParams();
  if (tab !== "all") p.set("tab", tab);
  if (q) p.set("q", q);
  const s = p.toString();
  return s ? `/buyer/rfqs?${s}` : "/buyer/rfqs";
}

/**
 * WF-016 `/buyer/rfqs` (RFQ-04): the buyer company's OWN RFQs (BR-RFQ-20 rejected: there is no public RFQ feed). Tabs
 * per spec 04 §9 as links (`?tab=`) with the server's badge counts, search by RFQ id or title (`?q=`), cursor pages.
 * Columns ID, product, quantity, destination, deadline, quotes, status (every row keeps its exact status badge,
 * BR-GEN-01). Draft rows offer Delete Draft (RFQ-10), allowed by the RFQ's own `actions.delete`.
 */
export function RfqList({
  tab,
  q,
  readOnly,
  createHref,
}: {
  tab: BuyerRfqTab | "all";
  q: string;
  readOnly: boolean;
  /** The RFQ form route when it exists; omitted, no "Post an RFQ" call to action is shown. */
  createHref?: string;
}) {
  const router = useRouter();
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [res, setRes] = useState<State>({ state: "loading" });
  const [counts, setCounts] = useState<RfqPage["counts"] | null>(null);
  const [tick, setTick] = useState(0);
  const [text, setText] = useState(q);
  const seq = useRef(0);
  const page = cursors.length - 1;
  const cursor = cursors[cursors.length - 1] ?? null;

  // The page remounts this list per tab and search (`key`), so paging and the search box start fresh.
  useEffect(() => {
    const n = ++seq.current;
    void listMyRfqs({ tab: tab === "all" ? null : tab, q, cursor, limit: PAGE }).then((r) => {
      if (n !== seq.current) return;
      if (r.ok) setCounts(r.data.counts);
      setRes(r.ok ? { state: "ready", page: r.data } : { state: "error", failure: r });
    });
  }, [tab, q, cursor, tick]);

  const total = counts ? Object.values(counts).reduce((a, b) => a + b, 0) : null;
  const countOf = (t: BuyerRfqTab | "all") => (counts ? (t === "all" ? total : counts[t]) : null);

  /** Shows the skeleton, then changes what the effect loads. */
  const go = (change: () => void) => {
    setRes({ state: "loading" });
    change();
  };

  const search = (e: FormEvent) => {
    e.preventDefault();
    router.push(listHref(tab, text.trim()));
  };

  const columns: Column<RfqSummary>[] = [
    {
      id: "id",
      header: "RFQ",
      mobile: "field",
      hideable: false,
      cell: (r) => <RecordId id={r.id} />,
    },
    {
      id: "title",
      header: "Product",
      mobile: "title",
      hideable: false,
      cell: (r) => (
        <Link
          href={`/buyer/rfqs/${r.id}`}
          className={`t-body-strong ${rfqLinkClass}`}
          data-testid="rfq-link"
        >
          {r.title}
        </Link>
      ),
    },
    {
      id: "quantity",
      header: "Quantity",
      align: "right",
      mobile: "field",
      cell: (r) =>
        r.quantity !== null
          ? `${r.quantity.toLocaleString("en-US")}${r.unit ? ` ${r.unit}` : ""}`
          : "—",
    },
    {
      id: "destination",
      header: "Destination",
      cell: (r) => countryLabel(r.destinationCountry) ?? "—",
    },
    {
      id: "deadline",
      header: "Deadline",
      mobile: "field",
      cell: (r) => (r.deadline ? <DateText value={r.deadline} /> : "—"),
    },
    {
      id: "quotes",
      header: "Quotes",
      align: "right",
      cell: (r) => <span data-testid="rfq-quote-count">{r.quoteCount}</span>,
    },
    {
      id: "status",
      header: "Status",
      mobile: "status",
      cell: (r) => <RfqStatusBadge status={r.status} />,
    },
  ];

  const filtered = tab !== "all" || q !== "";
  const tabLabel = RFQ_TABS.find((t) => t.tab === tab)?.label ?? "All";

  return (
    <div className="flex flex-col gap-6" data-testid="rfq-list">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="t-h1 text-ink">My RFQs</h1>
          <p className="t-body-lg mt-1 text-ink-muted">
            Requests for quotation your company posted, and the quotations suppliers sent.
          </p>
        </div>
        {createHref && !readOnly ? (
          <Button asChild variant="primary">
            <Link href={createHref} data-testid="rfq-new">
              Post an RFQ
            </Link>
          </Button>
        ) : null}
      </header>

      <nav aria-label="RFQ status" data-testid="rfq-tabs">
        <ul className="flex gap-6 overflow-x-auto border-b border-line">
          {RFQ_TABS.map((t) => {
            const n = countOf(t.tab);
            return (
              <li key={t.tab} className="shrink-0">
                <Link
                  href={listHref(t.tab, q)}
                  aria-current={tab === t.tab ? "page" : undefined}
                  data-testid={`rfq-tab-${t.tab}`}
                  className={cn(
                    "t-body-strong relative -mb-px inline-flex min-h-11 items-center gap-2 border-b-2 border-transparent px-1 whitespace-nowrap text-ink-muted md:min-h-10",
                    "rounded-t-sm transition-colors duration-(--duration-base) hover:text-ink",
                    "focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent",
                    tab === t.tab && "border-brand-orange text-ink",
                  )}
                >
                  {t.label}
                  {n !== null ? (
                    <span
                      className="t-small rounded-pill bg-neutral-100 px-2 text-ink-muted tabular-nums"
                      data-testid={`rfq-tab-count-${t.tab}`}
                    >
                      <span className="sr-only">(</span>
                      {n}
                      <span className="sr-only"> RFQs)</span>
                    </span>
                  ) : null}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <Card className="flex flex-col gap-4">
        <form
          role="search"
          aria-label="Search your RFQs"
          onSubmit={search}
          className="flex flex-wrap items-end gap-3"
        >
          <FormField label="Search by RFQ ID or product" className="w-full max-w-md min-w-0 flex-1">
            <Input
              type="search"
              name="q"
              value={text}
              maxLength={200}
              onChange={(e) => setText(e.target.value)}
              data-testid="rfq-search"
            />
          </FormField>
          <Button type="submit" variant="secondary">
            <Search aria-hidden="true" size={16} />
            Search
          </Button>
        </form>

        {res.state === "loading" ? (
          <PanelSkeleton label="Loading your RFQs" />
        ) : res.state === "error" ? (
          <PanelLoadFailure
            failure={res.failure}
            onRetry={() => go(() => setTick((t) => t + 1))}
            resource="your RFQs"
            next={listHref(tab, q)}
          />
        ) : res.page.items.length === 0 ? (
          <div data-testid="rfq-empty">
            {filtered ? (
              <EmptyState
                headingLevel={2}
                title={q ? "No RFQs match your search" : `No ${tabLabel.toLowerCase()} RFQs`}
                description={
                  q
                    ? "Check the RFQ ID or try another product name."
                    : "RFQs in this status will appear here. The other tabs show the rest of your RFQs."
                }
                action={
                  <Button asChild variant="secondary">
                    <Link href="/buyer/rfqs">Show All RFQs</Link>
                  </Button>
                }
              />
            ) : (
              <EmptyState
                headingLevel={2}
                title="No RFQs yet"
                description="Post a request for quotation and verified suppliers will send you their offers here."
                {...(createHref && !readOnly
                  ? {
                      action: (
                        <Button asChild variant="secondary">
                          <Link href={createHref}>Post an RFQ</Link>
                        </Button>
                      ),
                    }
                  : {})}
              />
            )}
          </div>
        ) : (
          <>
            <DataTable
              label="My RFQs"
              columns={columns}
              rows={res.page.items}
              getRowId={(r) => r.id}
              getRowLabel={(r) => `${r.id} ${r.title}`}
              manualSort
              columnToggle={false}
              tableFrom="4xl"
              {...(readOnly
                ? {}
                : {
                    rowActions: (r: RfqSummary) =>
                      r.status === "draft" ? (
                        <DeleteDraftAction
                          rfqId={r.id}
                          title={r.title}
                          onDeleted={() => go(() => setTick((t) => t + 1))}
                        />
                      ) : null,
                  })}
            />
            {page > 0 || res.page.nextCursor ? (
              <CursorPagination
                hasPrev={page > 0}
                hasNext={!!res.page.nextCursor}
                onPrev={() => go(() => setCursors((c) => c.slice(0, -1)))}
                onNext={() => {
                  const nc = res.page.nextCursor;
                  if (nc) go(() => setCursors((c) => [...c, nc]));
                }}
              />
            ) : null}
          </>
        )}
      </Card>
    </div>
  );
}
