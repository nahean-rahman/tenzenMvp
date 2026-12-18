"use client";
import { Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { QUOTATION_OPEN } from "@tenzen/shared";
import {
  Button,
  Card,
  CursorPagination,
  DataTable,
  DateText,
  EmptyState,
  FormField,
  Input,
  Money,
  QuotationStatusBadge,
  RecordId,
  Select,
  ValidityChip,
  VerificationBadge,
  type Column,
} from "@tenzen/ui";
import Link from "@/components/link";
import { OrderRef } from "@/components/buyer/orders/order-ref";
import { PanelLoadFailure, PanelSkeleton } from "@/components/buyer/states";
import { QuotationDrawer } from "@/components/buyer/rfqs/quotation-drawer";
import {
  listQuotations,
  type ApiFailure,
  type BuyerQuotationPage,
  type BuyerQuotationSummary,
  type QuotationSort,
} from "./api";
import { QUOTATION_SORTS, threadHref } from "./labels";

const PAGE = 20;
const OPEN_QUOTE: readonly string[] = QUOTATION_OPEN;
const linkClass =
  "rounded-sm text-ink underline-offset-2 hover:text-brand-orange-ink hover:underline focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent";

type Source = "rfq" | "inquiry" | null;
type State =
  | { state: "loading" }
  | { state: "error"; failure: ApiFailure }
  | { state: "ready"; page: BuyerQuotationPage };

const SOURCES: readonly { value: string; label: string }[] = [
  { value: "all", label: "RFQs and inquiries" },
  { value: "rfq", label: "RFQs" },
  { value: "inquiry", label: "Inquiries" },
];

/** Where the buyer decides on a quotation: its RFQ (WF-016 compare) or its inquiry thread (WF-009). */
function respondLinkFor(r: BuyerQuotationSummary | undefined) {
  if (r?.source.rfq) return { href: `/buyer/rfqs/${r.source.rfq.id}`, label: "Respond in RFQ" };
  if (r?.source.inquiry)
    return { href: threadHref(r.source.inquiry.id), label: "Respond in Inquiry" };
  return null;
}

function listHref(source: Source, sort: QuotationSort, q: string) {
  const p = new URLSearchParams();
  if (source) p.set("source", source);
  if (sort !== "updated_desc") p.set("sort", sort);
  if (q) p.set("q", q);
  const s = p.toString();
  return s ? `/buyer/quotations?${s}` : "/buyer/quotations";
}

/**
 * `/buyer/quotations` (F-QT-02, BQT-01; spec 03 "All received quotations", a spec-only route built from the list
 * pattern): every quotation addressed to the company from RFQs and inquiries (never drafts, BR-QT-09), effective
 * statuses, filter by source, search, sort, cursor pages. The spec gives this page no tabs. Each row links to where
 * the quotation is decided (the RFQ, WF-017, or the inquiry, WF-019) and opens the T3-23 drawer read-only. An order
 * created on accept is plain text "ORD-… · Pending Supplier Acceptance" (CTO D2).
 */
export function QuotationList({
  source,
  sort,
  q,
}: {
  source: Source;
  sort: QuotationSort;
  q: string;
}) {
  const router = useRouter();
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [res, setRes] = useState<State>({ state: "loading" });
  const [tick, setTick] = useState(0);
  const [text, setText] = useState(q);
  const [viewing, setViewing] = useState<string | null>(null);
  const seq = useRef(0);
  const page = cursors.length - 1;
  const cursor = cursors[cursors.length - 1] ?? null;

  useEffect(() => {
    const n = ++seq.current;
    void listQuotations({ source, sort, q, cursor, limit: PAGE }).then((r) => {
      if (n !== seq.current) return;
      setRes(r.ok ? { state: "ready", page: r.data } : { state: "error", failure: r });
    });
  }, [source, sort, q, cursor, tick]);

  const go = (change: () => void) => {
    setRes({ state: "loading" });
    change();
  };
  const search = (e: FormEvent) => {
    e.preventDefault();
    router.push(listHref(source, sort, text.trim()));
  };

  const columns: Column<BuyerQuotationSummary>[] = [
    {
      id: "id",
      header: "Quotation",
      mobile: "title",
      hideable: false,
      cell: (r) => <RecordId id={r.id} />,
    },
    {
      id: "source",
      header: "Source",
      mobile: "field",
      cell: (r) =>
        r.source.rfq ? (
          <Link
            href={`/buyer/rfqs/${r.source.rfq.id}`}
            className={`t-body-strong ${linkClass}`}
            data-testid="quotation-source-link"
          >
            {r.source.rfq.title}
          </Link>
        ) : r.source.inquiry ? (
          <Link
            href={threadHref(r.source.inquiry.id)}
            className={`t-body-strong ${linkClass}`}
            data-testid="quotation-source-link"
          >
            Inquiry {r.source.inquiry.id}
          </Link>
        ) : (
          "—"
        ),
    },
    {
      id: "supplier",
      header: "Supplier",
      mobile: "field",
      cell: (r) => (
        <span className="inline-flex flex-wrap items-center gap-2">
          {r.supplier.name}
          <VerificationBadge level={r.supplier.verificationLevel} />
        </span>
      ),
    },
    {
      id: "total",
      header: "Total",
      align: "right",
      mobile: "field",
      cell: (r) => <Money amountMinor={r.total.amountMinor} currency={r.total.currency} />,
    },
    {
      id: "valid",
      header: "Valid until",
      cell: (r) =>
        r.validUntil ? (
          OPEN_QUOTE.includes(r.status) ? (
            <ValidityChip until={r.validUntil} />
          ) : (
            <DateText value={`${r.validUntil}T00:00:00Z`} />
          )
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
          <span data-testid="quotation-status">
            <QuotationStatusBadge status={r.status} />
          </span>
          {r.order ? (
            <span className="t-small text-ink" data-testid="quotation-order">
              <OrderRef order={r.order} testId="quotation-order" />
            </span>
          ) : null}
        </span>
      ),
    },
    {
      id: "updated",
      header: "Updated",
      cell: (r) => <DateText value={r.updatedAt} />,
    },
  ];

  const filtered = source !== null || q !== "";

  return (
    <div className="flex flex-col gap-6" data-testid="quotation-list">
      <header className="min-w-0">
        <h1 className="t-h1 text-ink">Quotations</h1>
        <p className="t-body-lg mt-1 text-ink-muted">All received quotations.</p>
      </header>

      <Card className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end gap-3">
          <form
            role="search"
            aria-label="Search your quotations"
            onSubmit={search}
            className="flex w-full max-w-md min-w-0 flex-1 items-end gap-3"
          >
            <FormField
              label="Search by quotation ID, supplier, RFQ or product"
              className="min-w-0 flex-1"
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
          <FormField label="Source" className="w-full md:w-56">
            <Select
              options={SOURCES}
              value={source ?? "all"}
              onValueChange={(v) =>
                router.push(listHref(v === "rfq" || v === "inquiry" ? v : null, sort, q))
              }
            />
          </FormField>
          <FormField label="Sort by" className="w-full md:w-56">
            <Select
              options={QUOTATION_SORTS}
              value={sort}
              onValueChange={(v) =>
                router.push(
                  listHref(
                    source,
                    QUOTATION_SORTS.find((s) => s.value === v)?.value ?? "updated_desc",
                    q,
                  ),
                )
              }
            />
          </FormField>
        </div>

        {res.state === "loading" ? (
          <PanelSkeleton label="Loading your quotations" />
        ) : res.state === "error" ? (
          <PanelLoadFailure
            failure={res.failure}
            onRetry={() => go(() => setTick((t) => t + 1))}
            resource="your quotations"
            next={listHref(source, sort, q)}
          />
        ) : res.page.items.length === 0 ? (
          <div data-testid="quotation-empty">
            {filtered ? (
              <EmptyState
                headingLevel={2}
                title={q ? "No quotations match your search" : "No quotations from this source"}
                description={
                  q
                    ? "Check the quotation ID or try another supplier, RFQ or product name."
                    : "Quotations from your other RFQs and inquiries are listed under all sources."
                }
                action={
                  <Button asChild variant="secondary">
                    <Link href="/buyer/quotations">Show All Quotations</Link>
                  </Button>
                }
              />
            ) : (
              <EmptyState
                headingLevel={2}
                title="No quotations yet"
                description="Quotations suppliers send on your RFQs and inquiries appear here."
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
              getRowLabel={(r) => `${r.id} ${r.supplier.name}`}
              manualSort
              columnToggle={false}
              tableFrom="4xl"
              rowActions={(r: BuyerQuotationSummary) => (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setViewing(r.id)}
                  aria-label={`View quotation ${r.id}`}
                  data-testid="quotation-view"
                >
                  View
                </Button>
              )}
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
      <QuotationDrawer
        key={viewing ?? "none"}
        quotationId={viewing}
        reloadKey={0}
        readOnly
        onClose={() => setViewing(null)}
        onShortlist={() => undefined}
        onOpenDialog={() => undefined}
        respondLink={respondLinkFor(
          res.state === "ready" ? res.page.items.find((r) => r.id === viewing) : undefined,
        )}
      />
    </div>
  );
}
