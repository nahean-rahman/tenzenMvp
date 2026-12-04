"use client";
// WF-049 `/supplier/orders` (SORD-01; spec 05 §10): the company's orders under the wireframe's status tabs with the
// server's counts, search by order id, buyer or item (`?q=`), cursor pages. Columns: order (first item, item count),
// buyer company (D5), placed, amount (order totals are never masked, B-28), payment status (D1 tracking record),
// status (D12 effective cancel, Disputed chip) and Due: the auto-cancel countdown from `acceptanceDeadline` (BR-ORD-05)
// or the buyer's auto-confirm date (BR-ORD-16). No "Ship by" (no source; B-84 off). Row actions: Review (Pending
// Supplier Acceptance), Create shipment at Ready for Shipment for roles with supplier.shipments.write (D-02: not
// "Book AWB"), View shipment once one exists, otherwise Open.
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
  Money,
  OrderDeadline,
  OrderStatusBadge,
  PaymentStatusBadge,
  RecordId,
  type Column,
} from "@tenzen/ui";
import Link from "@/components/link";
import { PanelLoadFailure, PanelSkeleton } from "@/components/buyer/states";
import {
  listOrders,
  type ApiFailure,
  type SupplierOrderPage,
  type SupplierOrderSummary,
} from "./api";
import {
  LIST_PATH,
  ORDER_TABS,
  countryName,
  listHref,
  orderHref,
  shipmentHref,
  tabCount,
  tabStatuses,
  type OrderTab,
} from "./labels";

const PAGE = 20;

type State =
  | { state: "loading" }
  | { state: "error"; failure: ApiFailure }
  | { state: "ready"; page: SupplierOrderPage };

const linkClass =
  "rounded-sm text-ink underline-offset-2 hover:text-brand-orange-ink hover:underline focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent";

export function OrderList({ tab, q, canShip }: { tab: OrderTab; q: string; canShip: boolean }) {
  const router = useRouter();
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [res, setRes] = useState<State>({ state: "loading" });
  const [counts, setCounts] = useState<Record<string, number> | null>(null);
  const [tick, setTick] = useState(0);
  const [text, setText] = useState(q);
  const seq = useRef(0);
  const page = cursors.length - 1;
  const cursor = cursors[cursors.length - 1] ?? null;

  // The page remounts this list per tab and search (`key`), so paging and the search box start fresh.
  useEffect(() => {
    const n = ++seq.current;
    void listOrders({
      status: tabStatuses(tab),
      q,
      sort: tab === "to_accept" ? "deadline_asc" : "created_desc",
      cursor,
      limit: PAGE,
    }).then((r) => {
      if (n !== seq.current) return;
      if (r.ok) setCounts(r.data.statusCounts);
      setRes(r.ok ? { state: "ready", page: r.data } : { state: "error", failure: r });
    });
  }, [tab, q, cursor, tick]);

  const columns: Column<SupplierOrderSummary>[] = [
    {
      id: "order",
      header: "Order",
      mobile: "title",
      hideable: false,
      cell: (r) => (
        <span className="flex min-w-0 flex-col">
          <Link
            href={orderHref(r.id)}
            className={`t-body-strong ${linkClass} self-start max-md:inline-flex max-md:min-h-11 max-md:min-w-11 max-md:items-center`}
            data-testid="order-link"
          >
            <RecordId id={r.id} />
          </Link>
          {r.firstItemName ? (
            <span className="t-small text-ink-muted [overflow-wrap:anywhere]">
              {r.firstItemName}
              {r.itemCount > 1 ? ` + ${r.itemCount - 1} more` : ""}
            </span>
          ) : null}
        </span>
      ),
    },
    {
      id: "buyer",
      header: "Buyer",
      mobile: "field",
      cell: (r) => (
        <span className="flex min-w-0 flex-col" data-testid="order-row-buyer">
          <span className="t-body text-ink [overflow-wrap:anywhere]">{r.buyer.companyName}</span>
          {countryName(r.buyer.country) ? (
            <span className="t-small text-ink-muted">{countryName(r.buyer.country)}</span>
          ) : null}
        </span>
      ),
    },
    {
      id: "placed",
      header: "Placed",
      showFrom: "5xl",
      cell: (r) => <DateText value={r.submittedAt ?? r.createdAt} />,
    },
    {
      id: "amount",
      header: "Amount",
      align: "right",
      mobile: "field",
      cell: (r) => <Money amountMinor={r.total.amountMinor} currency={r.total.currency} />,
    },
    {
      id: "payment",
      header: "Payment",
      // M5 UX-2: below about 1270 px beside the sidebar the payment status steps aside so the table fits (as on cards).
      showFrom: "4xl",
      cell: (r) => <PaymentStatusBadge status={r.paymentStatus} />,
    },
    {
      id: "status",
      header: "Status",
      mobile: "status",
      cell: (r) => (
        <OrderStatusBadge
          status={r.status}
          effectiveStatus={r.effectiveStatus}
          hasOpenDispute={r.hasOpenDispute}
          data-testid="order-row-status"
        />
      ),
    },
    {
      id: "due",
      header: "Due",
      mobile: "field",
      cell: (r) =>
        r.effectiveStatus === "pending_supplier_acceptance" && r.acceptanceDeadline ? (
          <span data-testid="order-row-due">
            <OrderDeadline kind="auto_cancel" at={r.acceptanceDeadline} viewer="supplier" />
          </span>
        ) : r.status === "delivered" && r.autoConfirmAt ? (
          <span data-testid="order-row-due">
            <OrderDeadline kind="auto_confirm" at={r.autoConfirmAt} viewer="supplier" />
          </span>
        ) : (
          <span className="text-ink-muted">
            <span aria-hidden="true">—</span>
            <span className="sr-only">No deadline</span>
          </span>
        ),
    },
  ];

  const rowActions = (r: SupplierOrderSummary) => (
    <div className="flex flex-wrap justify-end gap-2" data-testid={`order-actions-${r.id}`}>
      {r.effectiveStatus === "pending_supplier_acceptance" ? (
        <Button asChild variant="secondary" size="sm">
          <Link href={orderHref(r.id)}>Review</Link>
        </Button>
      ) : r.status === "ready_for_shipment" && !r.shipment && canShip ? (
        <Button asChild variant="secondary" size="sm">
          <Link href={`${orderHref(r.id)}?ship=1`}>Create Shipment</Link>
        </Button>
      ) : (
        <Button asChild variant="outline" size="sm">
          <Link href={orderHref(r.id)}>Open</Link>
        </Button>
      )}
      {r.shipment ? (
        <Button asChild variant="outline" size="sm">
          <Link href={shipmentHref(r.shipment.id)}>View Shipment</Link>
        </Button>
      ) : null}
    </div>
  );

  const filtered = tab !== "all" || q !== "";
  const tabLabel = ORDER_TABS.find((t) => t.tab === tab)?.label ?? "All";

  return (
    <div className="flex flex-col gap-6" data-testid="order-list">
      <header className="min-w-0">
        <h1 className="t-h1 text-ink">Orders</h1>
        <p className="t-body-lg mt-1 text-ink-muted">
          Accept new orders within 5 days or they cancel automatically.
        </p>
      </header>

      <nav aria-label="Order status" data-testid="order-tabs">
        <ul className="flex gap-6 overflow-x-auto border-b border-line">
          {ORDER_TABS.map((t) => {
            const n = counts ? tabCount(t.tab, counts) : null;
            return (
              <li key={t.tab} className="shrink-0">
                <Link
                  href={listHref(t.tab, q)}
                  aria-current={tab === t.tab ? "page" : undefined}
                  data-testid={`order-tab-${t.tab}`}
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
                      data-testid={`order-tab-count-${t.tab}`}
                    >
                      <span className="sr-only">(</span>
                      {n}
                      <span className="sr-only"> orders)</span>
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
          aria-label="Search your orders"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            router.push(listHref(tab, text.trim()));
          }}
          className="flex flex-wrap items-end gap-3"
        >
          <FormField
            label="Search by order ID, buyer or item"
            className="w-full max-w-md min-w-0 flex-1"
          >
            <Input
              type="search"
              name="q"
              value={text}
              maxLength={200}
              onChange={(e) => setText(e.target.value)}
              data-testid="order-search"
            />
          </FormField>
          <Button type="submit" variant="secondary">
            <Search aria-hidden="true" size={16} />
            Search
          </Button>
        </form>

        {res.state === "loading" ? (
          <PanelSkeleton label="Loading your orders" />
        ) : res.state === "error" ? (
          <div data-testid="order-list-error">
            <PanelLoadFailure
              failure={res.failure}
              onRetry={() => {
                setRes({ state: "loading" });
                setTick((t) => t + 1);
              }}
              resource="your orders"
              next={listHref(tab, q)}
              exit={{ href: "/supplier", label: "Go to Supplier Dashboard" }}
            />
          </div>
        ) : res.page.items.length === 0 ? (
          <div data-testid="order-empty">
            {filtered ? (
              <EmptyState
                headingLevel={2}
                title={q ? "No orders match your search" : `No orders in ${tabLabel}`}
                description={
                  q
                    ? "Check the order ID or try another buyer or item name."
                    : "Orders in this status will appear here. The other tabs show the rest."
                }
                action={
                  <Button asChild variant="secondary">
                    <Link href={LIST_PATH}>Show All Orders</Link>
                  </Button>
                }
              />
            ) : (
              <EmptyState
                headingLevel={2}
                title="No orders yet"
                description="When a buyer places an order with you, or you convert an inquiry to an order, it appears here."
                action={
                  <Button asChild variant="secondary">
                    <Link href="/supplier/inquiries">Go to Inquiries</Link>
                  </Button>
                }
              />
            )}
          </div>
        ) : (
          <>
            <DataTable
              label="Orders"
              columns={columns}
              rows={res.page.items}
              getRowId={(r) => r.id}
              getRowLabel={(r) => r.id}
              manualSort
              columnToggle={false}
              tableFrom="3xl"
              // UX-4 (T4-43): long statuses ("Cancelled — not accepted in time") sit under the title on cards.
              mobileStatus="below"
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
