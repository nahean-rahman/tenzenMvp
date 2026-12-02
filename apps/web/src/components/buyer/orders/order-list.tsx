"use client";
import { Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Breadcrumbs,
  Button,
  Card,
  CursorPagination,
  DataTable,
  DatePicker,
  DateText,
  EmptyState,
  FormField,
  Input,
  Money,
  OrderStatusBadge,
  PaymentStatusBadge,
  RecordId,
  Select,
  type Column,
} from "@tenzen/ui";
import Link from "@/components/link";
import { PanelLoadFailure, PanelSkeleton } from "@/components/buyer/states";
import { listOrders, type ApiFailure, type BuyerOrderPage, type BuyerOrderSummary } from "./api";
import {
  dayInstant,
  filtersActive,
  ORDER_STATUS_OPTIONS,
  ordersHref,
  type OrderListFilters,
} from "./labels";

const PAGE = 20;
const ALL = "all";

type State =
  | { state: "loading" }
  | { state: "error"; failure: ApiFailure }
  | { state: "ready"; page: BuyerOrderPage };

export const orderLinkClass =
  "rounded-sm text-ink underline-offset-2 hover:text-brand-orange-ink hover:underline focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent";

/** The items cell: first line name and "+ n more" (04 §11 "items"). */
function itemsText(o: BuyerOrderSummary): string {
  const first = o.firstItemName ?? "—";
  return o.itemCount > 1 ? `${first} + ${o.itemCount - 1} more` : first;
}

/**
 * WF-025 `/buyer/orders` (ORD-05; spec 04 §11 list). Columns: ID, items, supplier, placed, total (order currency, from
 * minor units), order status (with the Disputed chip from `hasOpenDispute`, BR-ORD-02, and the D12 late-cancel text),
 * payment status (null until the supplier accepts, CTO D1) and shipment ETA (the new ETA when delayed). Filters status,
 * supplier and placed date live in the URL; search matches the order id, supplier and item names. Export CSV is not
 * built (FF_EXTRA_EXPORTS off, B-38). Empty and filtered-zero states differ.
 */
export function OrderList({ filters }: { filters: OrderListFilters }) {
  const router = useRouter();
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [res, setRes] = useState<State>({ state: "loading" });
  const [tick, setTick] = useState(0);
  const [draft, setDraft] = useState<OrderListFilters>(filters);
  const [suppliers, setSuppliers] = useState<{ value: string; label: string }[]>([]);
  const seq = useRef(0);
  const page = cursors.length - 1;
  const cursor = cursors[cursors.length - 1] ?? null;

  // The page remounts this list per filter set (`key`), so paging starts fresh.
  useEffect(() => {
    const n = ++seq.current;
    void listOrders({ ...filters, cursor, limit: PAGE }).then((r) => {
      if (n !== seq.current) return;
      setRes(r.ok ? { state: "ready", page: r.data } : { state: "error", failure: r });
    });
  }, [filters, cursor, tick]);

  // Supplier filter options: the suppliers of the company's 100 most recent orders (ORD-05 has no supplier facet).
  useEffect(() => {
    let live = true;
    void listOrders({ limit: 100 }).then((r) => {
      if (!live || !r.ok) return;
      const seen = new Map<string, string>();
      for (const o of r.data.items) if (!seen.has(o.supplier.id)) seen.set(o.supplier.id, o.supplier.name);
      setSuppliers(
        [...seen].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label)),
      );
    });
    return () => {
      live = false;
    };
  }, []);

  const go = (change: () => void) => {
    setRes({ state: "loading" });
    change();
  };

  const apply = (e: FormEvent) => {
    e.preventDefault();
    router.push(ordersHref({ ...draft, q: draft.q.trim() }));
  };

  const supplierOptions = [
    { value: ALL, label: "All suppliers" },
    ...suppliers,
    ...(filters.supplierId && !suppliers.some((s) => s.value === filters.supplierId)
      ? [{ value: filters.supplierId, label: filters.supplierId }]
      : []),
  ];
  const counts = res.state === "ready" ? res.page.statusCounts : null;
  const statusOptions = [
    { value: ALL, label: "All statuses" },
    ...ORDER_STATUS_OPTIONS.map((o) => ({
      value: o.value,
      label: counts && counts[o.value] !== undefined ? `${o.label} (${counts[o.value]})` : o.label,
    })),
  ];
  const dateInvalid = !!(draft.createdFrom && draft.createdTo && draft.createdFrom > draft.createdTo);

  const columns: Column<BuyerOrderSummary>[] = [
    {
      id: "id",
      header: "Order",
      mobile: "title",
      hideable: false,
      cell: (o) => (
        <Link href={`/buyer/orders/${o.id}`} className={`t-body-strong ${orderLinkClass}`} data-testid="order-link">
          <RecordId id={o.id} />
        </Link>
      ),
    },
    {
      id: "items",
      header: "Items",
      mobile: "field",
      cell: (o) => <span className="block max-w-56 truncate" title={itemsText(o)}>{itemsText(o)}</span>,
    },
    {
      id: "supplier",
      header: "Supplier",
      mobile: "field",
      cell: (o) => o.supplier.name,
    },
    {
      id: "placed",
      header: "Placed",
      cell: (o) => <DateText value={o.submittedAt ?? o.createdAt} />,
    },
    {
      id: "total",
      header: "Total",
      align: "right",
      mobile: "field",
      cell: (o) => <Money amountMinor={o.total.amountMinor} currency={o.total.currency} />,
    },
    {
      id: "status",
      header: "Status",
      mobile: "status",
      cell: (o) => (
        <span data-testid="order-status">
          <OrderStatusBadge status={o.status} effectiveStatus={o.effectiveStatus} hasOpenDispute={o.hasOpenDispute} />
        </span>
      ),
    },
    {
      id: "payment",
      header: "Payment",
      mobile: "field",
      cell: (o) => (
        <span data-testid="order-payment-status">
          <PaymentStatusBadge status={o.paymentStatus ?? null} />
        </span>
      ),
    },
    {
      id: "eta",
      header: "Shipment ETA",
      mobile: "field",
      cell: (o) => {
        const eta = o.shipment?.newEta ?? o.shipment?.eta ?? null;
        return eta ? <DateText value={dayInstant(eta)} /> : "—";
      },
    },
  ];

  const filtered = filtersActive(filters);

  return (
    <div className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6" data-testid="order-list">
      <Breadcrumbs items={[{ label: "Dashboard", href: "/buyer" }, { label: "Orders" }]} />
      <header className="min-w-0">
        <h1 className="t-h1 text-ink">Orders</h1>
        <p className="t-body-lg mt-1 text-ink-muted">Track every order from acceptance to payment clearance.</p>
      </header>

      <Card className="flex flex-col gap-4">
        <form
          role="search"
          aria-label="Filter your orders"
          onSubmit={apply}
          className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-[minmax(0,1.4fr)_repeat(4,minmax(0,1fr))_auto] xl:items-end"
          data-testid="order-filters"
        >
          <FormField label="Search orders" hint="Order ID, supplier or item" className="min-w-0">
            <Input
              type="search"
              name="q"
              value={draft.q}
              maxLength={200}
              onChange={(e) => setDraft((d) => ({ ...d, q: e.target.value }))}
              data-testid="order-search"
            />
          </FormField>
          <FormField label="Status" className="min-w-0">
            <Select
              options={statusOptions}
              value={draft.status ?? ALL}
              onValueChange={(v) => setDraft((d) => ({ ...d, status: v === ALL ? null : (v as OrderListFilters["status"]) }))}
            />
          </FormField>
          <FormField label="Supplier" className="min-w-0">
            <Select
              options={supplierOptions}
              value={draft.supplierId ?? ALL}
              onValueChange={(v) => setDraft((d) => ({ ...d, supplierId: v === ALL ? null : v }))}
            />
          </FormField>
          <FormField label="Placed from" className="min-w-0">
            <DatePicker
              value={draft.createdFrom ?? ""}
              onValueChange={(v) => setDraft((d) => ({ ...d, createdFrom: v || null }))}
              showFormatted={false}
              data-testid="order-filter-from"
            />
          </FormField>
          <FormField
            label="Placed to"
            className="min-w-0"
            {...(dateInvalid ? { error: "Choose a date on or after the start date." } : {})}
          >
            <DatePicker
              value={draft.createdTo ?? ""}
              {...(draft.createdFrom ? { min: draft.createdFrom } : {})}
              onValueChange={(v) => setDraft((d) => ({ ...d, createdTo: v || null }))}
              showFormatted={false}
              invalid={dateInvalid}
              data-testid="order-filter-to"
            />
          </FormField>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" variant="secondary" disabled={dateInvalid} data-testid="order-filter-apply">
              <Search aria-hidden="true" size={16} />
              Apply Filters
            </Button>
            {filtered ? (
              <Button asChild variant="ghost">
                <Link href="/buyer/orders" data-testid="order-filter-clear">
                  Clear
                </Link>
              </Button>
            ) : null}
          </div>
        </form>

        {res.state === "loading" ? (
          <PanelSkeleton label="Loading your orders" />
        ) : res.state === "error" ? (
          <PanelLoadFailure
            failure={res.failure}
            onRetry={() => go(() => setTick((t) => t + 1))}
            resource="your orders"
            next={ordersHref(filters)}
          />
        ) : res.page.items.length === 0 ? (
          <div data-testid="order-empty">
            {filtered ? (
              <EmptyState
                headingLevel={2}
                title="No orders match these filters"
                description="Try another status, supplier or date range, or clear the filters to see every order."
                action={
                  <Button asChild variant="secondary">
                    <Link href="/buyer/orders">Clear Filters</Link>
                  </Button>
                }
              />
            ) : (
              <EmptyState
                headingLevel={2}
                title="No orders yet"
                description="Orders you place with suppliers, and orders from accepted quotations, will appear here."
                action={
                  <Button asChild variant="secondary">
                    <Link href="/search">Browse Products</Link>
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
              getRowId={(o) => o.id}
              getRowLabel={(o) => `${o.id} ${o.supplier.name}`}
              manualSort
              columnToggle={false}
              tableFrom="4xl"
              // 04 §11: payment status and shipment ETA stay visible on phone cards too (all short values).
              mobileFieldLimit={5}
              rowActions={(o) => (
                <Button asChild variant="ghost" size="sm">
                  <Link href={`/buyer/orders/${o.id}`} aria-label={`View order ${o.id}`}>
                    View
                  </Link>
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
    </div>
  );
}
