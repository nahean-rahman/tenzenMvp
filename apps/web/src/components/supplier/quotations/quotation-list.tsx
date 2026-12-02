"use client";
// WF-048 `/supplier/quotations` (SQT-01; spec 05 §9): the company's quotations under the spec tabs (CTO D5: Revised
// is listed under Submitted, Not Selected under Rejected, and every row keeps its exact status badge), with the
// server's badge counts, search by quotation id, RFQ title, product or buyer (`?q=`), cursor pages. Row actions follow
// the status: Draft → Edit / Delete Draft (SQT-08), Revision Requested → Revise, Submitted / Revised → Withdraw
// (SQT-06, reason required), Accepted → the order as plain text "ORD-… · Pending Supplier Acceptance" while
// FF_RELEASE_M4_ORDERS is off (CTO D2), "View Order" when it is on. Write actions need supplier.quotations.write.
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
  InlineAlert,
  Input,
  Money,
  QuotationStatusBadge,
  RecordId,
  ValidityChip,
  type Column,
} from "@tenzen/ui";
import Link from "@/components/link";
import { PanelLoadFailure, PanelSkeleton } from "@/components/buyer/states";
import {
  listQuotations,
  type ApiFailure,
  type QuotationPage,
  type QuotationSummary,
  type SupplierQuotationTab,
} from "./api";
import { LIST_PATH, QUOTATION_TABS, buyerText, orderText, sourceText } from "./labels";
import { DeleteDraftAction, WithdrawAction } from "./quotation-dialogs";

const PAGE = 20;
const OPEN = new Set(["submitted", "revised", "revision_requested"]);

type State =
  | { state: "loading" }
  | { state: "error"; failure: ApiFailure }
  | { state: "ready"; page: QuotationPage };

const linkClass =
  "rounded-sm text-ink underline-offset-2 hover:text-brand-orange-ink hover:underline focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent";

function listHref(tab: SupplierQuotationTab | "all", q: string) {
  const p = new URLSearchParams();
  if (tab !== "all") p.set("tab", tab);
  if (q) p.set("q", q);
  const s = p.toString();
  return s ? `${LIST_PATH}?${s}` : LIST_PATH;
}

const detailHref = (id: string) => `${LIST_PATH}/${encodeURIComponent(id)}`;

export function QuotationList({
  tab,
  q,
  canWrite,
  ordersLive,
}: {
  tab: SupplierQuotationTab | "all";
  q: string;
  canWrite: boolean;
  ordersLive: boolean;
}) {
  const router = useRouter();
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [res, setRes] = useState<State>({ state: "loading" });
  const [counts, setCounts] = useState<QuotationPage["counts"] | null>(null);
  const [tick, setTick] = useState(0);
  const [text, setText] = useState(q);
  const [flash, setFlash] = useState<string | null>(null);
  const seq = useRef(0);
  const page = cursors.length - 1;
  const cursor = cursors[cursors.length - 1] ?? null;

  // The page remounts this list per tab and search (`key`), so paging and the search box start fresh.
  useEffect(() => {
    const n = ++seq.current;
    void listQuotations({ tab: tab === "all" ? null : tab, q, cursor, limit: PAGE }).then((r) => {
      if (n !== seq.current) return;
      if (r.ok) setCounts(r.data.counts);
      setRes(r.ok ? { state: "ready", page: r.data } : { state: "error", failure: r });
    });
  }, [tab, q, cursor, tick]);

  const total = counts ? Object.values(counts).reduce((a, b) => a + b, 0) : null;
  const countOf = (t: SupplierQuotationTab | "all") =>
    counts ? (t === "all" ? total : counts[t]) : null;
  const refresh = (message: string | null) => {
    setFlash(message);
    setRes({ state: "loading" });
    setTick((t) => t + 1);
  };

  const columns: Column<QuotationSummary>[] = [
    {
      id: "id",
      header: "Quotation",
      mobile: "title",
      hideable: false,
      cell: (r) => (
        <span className="flex flex-col">
          <Link
            href={detailHref(r.id)}
            className={`t-body-strong ${linkClass} self-start max-md:inline-flex max-md:min-h-11 max-md:min-w-11 max-md:items-center`}
            data-testid="quotation-link"
          >
            <RecordId id={r.id} />
          </Link>
          {r.version > 1 ? (
            <span className="t-small text-ink-muted">Version {r.version}</span>
          ) : null}
        </span>
      ),
    },
    {
      id: "source",
      header: "RFQ / Buyer",
      mobile: "field",
      cell: (r) => {
        const s = sourceText(r);
        return (
          <span className="flex min-w-0 flex-col">
            <span className="t-body text-ink [overflow-wrap:anywhere]">
              {s.id ? <RecordId id={s.id} /> : "—"}
              {s.title ? ` ${s.title}` : r.product ? ` ${r.product.name}` : ""}
            </span>
            <span className="t-small text-ink-muted">{buyerText(r.buyer)}</span>
          </span>
        );
      },
    },
    {
      id: "amount",
      header: "Amount",
      align: "right",
      mobile: "field",
      cell: (r) =>
        r.total ? <Money amountMinor={r.total.amountMinor} currency={r.total.currency} /> : "—",
    },
    {
      id: "submitted",
      header: "Submitted",
      mobile: "field",
      cell: (r) => (r.submittedAt ? <DateText value={r.submittedAt} /> : "—"),
    },
    {
      id: "validity",
      header: "Validity",
      cell: (r) =>
        r.validUntil && OPEN.has(r.status) ? (
          <ValidityChip until={r.validUntil} />
        ) : r.validUntil ? (
          <DateText value={`${r.validUntil}T00:00:00Z`} />
        ) : (
          "—"
        ),
    },
    {
      id: "status",
      header: "Status",
      mobile: "status",
      cell: (r) => (
        <span className="flex flex-col items-start gap-1">
          <QuotationStatusBadge status={r.status} data-testid="quotation-row-status" />
          {r.order && !ordersLive ? (
            <span className="t-small text-ink" data-testid="quotation-order-text">
              {orderText(r.order)}
            </span>
          ) : null}
        </span>
      ),
    },
  ];

  const rowActions = (r: QuotationSummary) => (
    <div className="flex flex-wrap justify-end gap-2" data-testid={`quotation-actions-${r.id}`}>
      {r.status === "draft" && canWrite ? (
        <>
          <Button asChild variant="secondary" size="sm">
            <Link href={detailHref(r.id)}>Edit</Link>
          </Button>
          <DeleteDraftAction
            quotationId={r.id}
            onDeleted={() => refresh(`Draft ${r.id} was deleted.`)}
          />
        </>
      ) : r.status === "revision_requested" && canWrite ? (
        <Button asChild variant="primary" size="sm">
          <Link href={detailHref(r.id)}>Revise</Link>
        </Button>
      ) : (
        <Button asChild variant="secondary" size="sm">
          <Link href={detailHref(r.id)}>View</Link>
        </Button>
      )}
      {(r.status === "submitted" || r.status === "revised") && canWrite ? (
        <WithdrawAction quotationId={r.id} onWithdrawn={() => refresh(`${r.id} was withdrawn.`)} />
      ) : null}
      {r.order && ordersLive ? (
        <Button asChild variant="outline" size="sm">
          <Link href={`/supplier/orders/${encodeURIComponent(r.order.id)}`}>View Order</Link>
        </Button>
      ) : null}
    </div>
  );

  const filtered = tab !== "all" || q !== "";
  const tabLabel = QUOTATION_TABS.find((t) => t.tab === tab)?.label ?? "All";

  return (
    <div className="flex flex-col gap-6" data-testid="quotation-list">
      <header className="min-w-0">
        <h1 className="t-h1 text-ink">Quotations</h1>
        <p className="t-body-lg mt-1 text-ink-muted">
          All quotations you have sent and their outcomes.
        </p>
      </header>

      <nav aria-label="Quotation status" data-testid="quotation-tabs">
        <ul className="flex gap-6 overflow-x-auto border-b border-line">
          {QUOTATION_TABS.map((t) => {
            const n = countOf(t.tab);
            return (
              <li key={t.tab} className="shrink-0">
                <Link
                  href={listHref(t.tab, q)}
                  aria-current={tab === t.tab ? "page" : undefined}
                  data-testid={`quotation-tab-${t.tab}`}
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
                      data-testid={`quotation-tab-count-${t.tab}`}
                    >
                      <span className="sr-only">(</span>
                      {n}
                      <span className="sr-only"> quotations)</span>
                    </span>
                  ) : null}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      {flash ? (
        <div data-testid="quotation-list-flash">
          <InlineAlert tone="success" onDismiss={() => setFlash(null)}>
            {flash}
          </InlineAlert>
        </div>
      ) : null}

      <Card className="flex flex-col gap-4">
        <form
          role="search"
          aria-label="Search your quotations"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            router.push(listHref(tab, text.trim()));
          }}
          className="flex flex-wrap items-end gap-3"
        >
          <FormField
            label="Search by quotation ID, RFQ, product or buyer"
            className="w-full max-w-md min-w-0 flex-1"
          >
            <Input
              type="search"
              name="q"
              value={text}
              maxLength={200}
              onChange={(e) => setText(e.target.value)}
              data-testid="quotation-search"
            />
          </FormField>
          <Button type="submit" variant="secondary">
            <Search aria-hidden="true" size={16} />
            Search
          </Button>
        </form>

        {res.state === "loading" ? (
          <PanelSkeleton label="Loading your quotations" />
        ) : res.state === "error" ? (
          <PanelLoadFailure
            failure={res.failure}
            onRetry={() => refresh(null)}
            resource="your quotations"
            next={listHref(tab, q)}
            exit={{ href: "/supplier", label: "Go to Supplier Dashboard" }}
          />
        ) : res.page.items.length === 0 ? (
          <div data-testid="quotation-empty">
            {filtered ? (
              <EmptyState
                headingLevel={2}
                title={
                  q ? "No quotations match your search" : `No ${tabLabel.toLowerCase()} quotations`
                }
                description={
                  q
                    ? "Check the quotation ID or try another RFQ, product or buyer name."
                    : "Quotations in this status will appear here. The other tabs show the rest."
                }
                action={
                  <Button asChild variant="secondary">
                    <Link href={LIST_PATH}>Show All Quotations</Link>
                  </Button>
                }
              />
            ) : (
              <EmptyState
                headingLevel={2}
                title="No quotations yet"
                description="When you answer an RFQ or a buyer's inquiry with a quotation, it appears here with its outcome."
              />
            )}
          </div>
        ) : (
          <>
            <DataTable
              label="Quotations"
              columns={columns}
              rows={res.page.items}
              getRowId={(r) => r.id}
              getRowLabel={(r) => r.id}
              manualSort
              columnToggle={false}
              tableFrom="4xl"
              rowActions={rowActions}
            />
            {page > 0 || res.page.nextCursor ? (
              <CursorPagination
                hasPrev={page > 0}
                hasNext={!!res.page.nextCursor}
                onPrev={() => {
                  setRes({ state: "loading" });
                  setCursors((c) => c.slice(0, -1));
                }}
                onNext={() => {
                  const nc = res.page.nextCursor;
                  if (!nc) return;
                  setRes({ state: "loading" });
                  setCursors((c) => [...c, nc]);
                }}
              />
            ) : null}
          </>
        )}
      </Card>
    </div>
  );
}
