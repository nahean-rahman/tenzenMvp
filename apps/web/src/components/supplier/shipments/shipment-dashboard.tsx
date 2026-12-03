"use client";
// WF-051 `/supplier/shipments` (SSHP-01; spec 05 §11): the 05 §11 tabs To prepare · Ready · Shipped · In transit ·
// Delayed · Delivered with the server's counts, search by SHP-/ORD- id, tracking number or buyer (`?q=`), cursor pages,
// and the 05 §11 columns (shipment, order, buyer, destination, method, carrier, tracking number or the Missing warning,
// pickup, dispatch, ETA, status, clearance status). Primary actions per row (05 §11): Mark ready for shipment
// (SORD-09, Processing orders), Create shipment (SSHP-02, Ready for Shipment orders without one, CTO D4), Mark shipped
// (SSHP-05 Picked Up, no document required, B-32) and Add tracking number (WF-052). No Pick & Pack (D-05). Writes need
// supplier.shipments.write (Owner, Manager, Logistics); Mark ready also takes supplier.orders.update (Sales).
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
  ExceptionChip,
  FormField,
  InlineAlert,
  Input,
  OrderStatusBadge,
  PaymentStatusBadge,
  RecordId,
  SHIPMENT_METHOD_LABELS,
  ShipmentStatusBadge,
  effectiveEta,
  type Column,
} from "@tenzen/ui";
import Link from "@/components/link";
import { PanelLoadFailure, PanelSkeleton } from "@/components/buyer/states";
import {
  listShipments,
  type ApiFailure,
  type ShipmentPage,
  type ShipmentRow,
  type SupplierShipmentTab,
} from "./api";
import {
  SHIPMENT_TABS,
  canMarkShipped,
  countryLabel,
  dayValue,
  detailHref,
  listHref,
  orderHref,
} from "./labels";
import { CreateShipmentDialog, MarkReadyDialog, MarkShippedDialog } from "./shipment-dialogs";

const PAGE = 20;

type State =
  | { state: "loading" }
  | { state: "error"; failure: ApiFailure }
  | { state: "ready"; page: ShipmentPage };

type Pending =
  | { kind: "ready"; orderId: string }
  | { kind: "create"; orderId: string; buyer: string }
  | { kind: "ship"; shipmentId: string; orderId: string }
  | null;

const linkClass =
  "rounded-sm text-ink underline-offset-2 hover:text-brand-orange-ink hover:underline focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent";

const rowId = (r: ShipmentRow) => r.shipment?.id ?? r.order.id;

const EMPTY_TEXT: Record<SupplierShipmentTab, { title: string; description: string }> = {
  to_prepare: {
    title: "Nothing to prepare",
    description:
      "Accepted orders and orders in processing appear here until they are ready for shipment.",
  },
  ready: {
    title: "No orders ready for shipment",
    description: "Orders you mark ready appear here. Create their shipment, then mark it shipped.",
  },
  shipped: {
    title: "No shipments picked up",
    description: "Shipments appear here once you mark them shipped.",
  },
  in_transit: {
    title: "No shipments in transit",
    description: "Shipments appear here once you record an In Transit event.",
  },
  delayed: {
    title: "No delayed shipments",
    description: "Shipments with a reported delay appear here until they are delivered.",
  },
  delivered: {
    title: "No delivered shipments yet",
    description:
      "Delivered shipments appear here with the buyer's confirmation and clearance status.",
  },
};

export function ShipmentDashboard({
  tab,
  q,
  canWrite,
  canMarkReady,
  workspaceKey,
}: {
  tab: SupplierShipmentTab;
  q: string;
  /** supplier.shipments.write and not a view-as session. */
  canWrite: boolean;
  /** supplier.orders.update or supplier.shipments.write, not view-as (SORD-09). */
  canMarkReady: boolean;
  workspaceKey: string | null;
}) {
  const router = useRouter();
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [res, setRes] = useState<State>({ state: "loading" });
  const [counts, setCounts] = useState<ShipmentPage["counts"] | null>(null);
  const [tick, setTick] = useState(0);
  const [text, setText] = useState(q);
  const [flash, setFlash] = useState<{
    tone: "success" | "warning";
    text: string;
    href?: string;
  } | null>(null);
  const [pending, setPending] = useState<Pending>(null);
  const flashRef = useRef<HTMLDivElement>(null);
  const seq = useRef(0);
  const page = cursors.length - 1;
  const cursor = cursors[cursors.length - 1] ?? null;

  // The page remounts this list per tab and search (`key`), so paging and the search box start fresh.
  useEffect(() => {
    const n = ++seq.current;
    void listShipments({ tab, q, cursor, limit: PAGE }).then((r) => {
      if (n !== seq.current) return;
      if (r.ok) setCounts(r.data.counts);
      setRes(r.ok ? { state: "ready", page: r.data } : { state: "error", failure: r });
    });
  }, [tab, q, cursor, tick]);

  const refresh = (message: typeof flash) => {
    setFlash(message);
    setRes({ state: "loading" });
    setTick((t) => t + 1);
    if (message) requestAnimationFrame(() => flashRef.current?.focus());
  };

  const columns: Column<ShipmentRow>[] = [
    {
      id: "shipment",
      header: "Shipment",
      mobile: "title",
      hideable: false,
      cell: (r) =>
        r.shipment ? (
          <Link
            href={detailHref(r.shipment.id)}
            className={`t-body-strong ${linkClass} max-md:inline-flex max-md:min-h-11 max-md:items-center`}
            data-testid="shipment-link"
          >
            <RecordId id={r.shipment.id} />
          </Link>
        ) : (
          <span className="t-body text-ink-muted">Not created yet</span>
        ),
    },
    {
      id: "order",
      header: "Order",
      mobile: "field",
      cell: (r) => (
        <span className="flex flex-col items-start gap-1">
          <Link href={orderHref(r.order.id)} className={`t-body ${linkClass} max-md:inline-flex max-md:min-h-11 max-md:items-center`}>
            <RecordId id={r.order.id} />
          </Link>
          <OrderStatusBadge
            status={r.order.status}
            hasOpenDispute={!!r.order.hasOpenDispute}
            data-testid="shipment-row-order-status"
          />
        </span>
      ),
    },
    {
      // UX-3 (T4-43): related values share a column (buyer and destination, method and carrier, the three dates,
      // status and clearance), so the Shipping table fits at 1440 without scrolling sideways.
      id: "buyer",
      header: "Buyer / Destination",
      mobile: "field",
      cell: (r) => (
        <span className="flex min-w-0 flex-col">
          <span className="t-body text-ink [overflow-wrap:anywhere]">{r.order.buyer.companyName}</span>
          <span className="t-small text-ink-muted [overflow-wrap:anywhere]">
            {[r.order.buyer.country ? countryLabel(r.order.buyer.country) : null, r.order.destination]
              .filter(Boolean)
              .join(" · ") || "—"}
          </span>
        </span>
      ),
    },
    {
      id: "method",
      header: "Method / Carrier",
      cell: (r) =>
        r.shipment ? (
          <span className="flex flex-col">
            <span className="whitespace-nowrap">{SHIPMENT_METHOD_LABELS[r.shipment.method]}</span>
            <span className="t-small text-ink-muted">{r.shipment.carrierName ?? "No carrier yet"}</span>
          </span>
        ) : (
          "—"
        ),
    },
    {
      id: "tracking",
      header: "Tracking",
      mobile: "field",
      cell: (r) =>
        !r.shipment ? (
          "—"
        ) : r.shipment.trackingNumber ? (
          <span className="t-mono-id text-ink [overflow-wrap:anywhere]">
            {r.shipment.trackingNumber}
          </span>
        ) : r.shipment.missingTracking ? (
          <ExceptionChip signal="missing_tracking" />
        ) : (
          <span className="text-ink-muted">Not added yet</span>
        ),
    },
    {
      id: "dates",
      header: "Dates",
      cell: (r) => {
        const s = r.shipment;
        if (!s) return "—";
        const eta = effectiveEta(s);
        return (
          <dl className="t-small grid grid-cols-[auto_auto] gap-x-2 whitespace-nowrap" data-testid="shipment-row-dates">
            <dt className="text-ink-muted">Pickup</dt>
            <dd>{s.pickupDate ? <DateText value={dayValue(s.pickupDate)} /> : "—"}</dd>
            <dt className="text-ink-muted">Dispatched</dt>
            <dd>{s.shippedAt ? <DateText value={s.shippedAt} /> : "—"}</dd>
            <dt className="text-ink-muted">ETA</dt>
            <dd>{eta ? <DateText value={dayValue(eta)} /> : "—"}</dd>
          </dl>
        );
      },
    },
    {
      id: "status",
      header: "Status / Clearance",
      mobile: "status",
      cell: (r) =>
        r.shipment ? (
          <span className="flex flex-col items-start gap-1">
            <ShipmentStatusBadge status={r.shipment.status} data-testid="shipment-row-status" />
            {r.shipment.delayed ? <ExceptionChip signal="shipment_delayed" /> : null}
            {r.shipment.paymentStatus ? (
              <span data-testid="shipment-row-clearance">
                <span className="sr-only">Clearance: </span>
                <PaymentStatusBadge status={r.shipment.paymentStatus} />
              </span>
            ) : null}
          </span>
        ) : (
          <span className="t-small text-ink-muted">No shipment</span>
        ),
    },
  ];

  const rowActions = (r: ShipmentRow) => {
    const s = r.shipment;
    const o = r.order;
    return (
      <div
        className="flex flex-wrap justify-end gap-2"
        data-testid={`shipment-actions-${rowId(r)}`}
      >
        {!s && o.status === "processing" && canMarkReady ? (
          <Button
            variant="primary"
            size="sm"
            onClick={() => setPending({ kind: "ready", orderId: o.id })}
          >
            Mark Ready
          </Button>
        ) : null}
        {!s && o.status === "ready_for_shipment" && canWrite ? (
          <Button
            variant="primary"
            size="sm"
            onClick={() =>
              setPending({ kind: "create", orderId: o.id, buyer: o.buyer.companyName })
            }
          >
            Create Shipment
          </Button>
        ) : null}
        {s && canMarkShipped(s.status) && o.status === "ready_for_shipment" && canWrite ? (
          <Button
            variant="primary"
            size="sm"
            onClick={() => setPending({ kind: "ship", shipmentId: s.id, orderId: o.id })}
          >
            Mark Shipped
          </Button>
        ) : null}
        {s && !s.trackingNumber && s.status !== "delivered" && canWrite ? (
          <Button asChild variant="outline" size="sm">
            <Link href={`${detailHref(s.id)}#shipment-details`}>Add Tracking Number</Link>
          </Button>
        ) : null}
        {s ? (
          <Button asChild variant="outline" size="sm">
            <Link href={detailHref(s.id)} aria-label={`View shipment ${s.id}`}>
              View
            </Link>
          </Button>
        ) : (
          <Button asChild variant="outline" size="sm">
            <Link href={orderHref(o.id)} aria-label={`View order ${o.id}`}>
              View Order
            </Link>
          </Button>
        )}
      </div>
    );
  };

  const tabLabel = SHIPMENT_TABS.find((t) => t.tab === tab)?.label ?? "";
  const empty = EMPTY_TEXT[tab];

  return (
    <div className="flex flex-col gap-6" data-testid="shipment-dashboard">
      <header className="min-w-0">
        <h1 className="t-h1 text-ink">Shipping</h1>
        <p className="t-body-lg mt-1 text-ink-muted">
          Prepare orders, create shipments, mark them shipped and keep tracking up to date.
        </p>
      </header>

      <nav aria-label="Shipment status" data-testid="shipment-tabs">
        <ul className="flex gap-6 overflow-x-auto border-b border-line">
          {SHIPMENT_TABS.map((t) => {
            const n = counts ? (counts[t.tab] ?? 0) : null;
            return (
              <li key={t.tab} className="shrink-0">
                <Link
                  href={listHref(t.tab, q)}
                  aria-current={tab === t.tab ? "page" : undefined}
                  data-testid={`shipment-tab-${t.tab}`}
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
                      data-testid={`shipment-tab-count-${t.tab}`}
                    >
                      <span className="sr-only">(</span>
                      {n}
                      <span className="sr-only">)</span>
                    </span>
                  ) : null}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      {flash ? (
        <div ref={flashRef} tabIndex={-1} className="outline-none" data-testid="shipment-flash">
          <InlineAlert
            tone={flash.tone}
            onDismiss={() => setFlash(null)}
            {...(flash.href
              ? {
                  action: (
                    <Button asChild variant="outline" size="sm">
                      <Link href={flash.href}>Open Shipment</Link>
                    </Button>
                  ),
                }
              : {})}
          >
            {flash.text}
          </InlineAlert>
        </div>
      ) : null}

      <Card className="flex flex-col gap-4">
        <form
          role="search"
          aria-label="Search your shipments"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            router.push(listHref(tab, text.trim()));
          }}
          className="flex flex-wrap items-end gap-3"
        >
          <FormField
            label="Search by shipment, order, tracking number or buyer"
            className="w-full max-w-md min-w-0 flex-1"
          >
            <Input
              type="search"
              name="q"
              value={text}
              maxLength={200}
              onChange={(e) => setText(e.target.value)}
              data-testid="shipment-search"
            />
          </FormField>
          <Button type="submit" variant="secondary">
            <Search aria-hidden="true" size={16} />
            Search
          </Button>
        </form>

        {res.state === "loading" ? (
          <PanelSkeleton label="Loading your shipments" />
        ) : res.state === "error" ? (
          <PanelLoadFailure
            failure={res.failure}
            onRetry={() => refresh(null)}
            resource="your shipments"
            next={listHref(tab, q)}
            exit={{ href: "/supplier", label: "Go to Supplier Dashboard" }}
          />
        ) : res.page.items.length === 0 ? (
          <div data-testid="shipment-empty">
            {q ? (
              <EmptyState
                headingLevel={2}
                title="No shipments match your search"
                description={`Nothing under ${tabLabel} matches. Check the SHP- or ORD- number, the tracking number or the buyer's name, or look in another tab.`}
                action={
                  <Button asChild variant="secondary">
                    <Link href={listHref(tab, "")}>Clear Search</Link>
                  </Button>
                }
              />
            ) : (
              <EmptyState headingLevel={2} title={empty.title} description={empty.description} />
            )}
          </div>
        ) : (
          <>
            <DataTable
              label={`Shipments: ${tabLabel}`}
              columns={columns}
              rows={res.page.items}
              getRowId={rowId}
              getRowLabel={(r) => (r.shipment ? `${r.shipment.id}, ${r.order.id}` : r.order.id)}
              manualSort
              columnToggle={false}
              tableFrom="5xl"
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

      <p className="t-small text-ink-muted">
        Tracking is entered by your team and Tenzen operations. Live carrier feeds are not part of
        V1.
      </p>

      <MarkReadyDialog
        open={pending?.kind === "ready"}
        onOpenChange={(o) => !o && setPending(null)}
        orderId={pending?.kind === "ready" ? pending.orderId : ""}
        onDone={() => {
          const id = pending?.kind === "ready" ? pending.orderId : "";
          refresh({
            tone: "success",
            text: `${id} is ready for shipment. Create its shipment from the Ready tab.`,
          });
        }}
      />
      <CreateShipmentDialog
        open={pending?.kind === "create"}
        onOpenChange={(o) => !o && setPending(null)}
        orderId={pending?.kind === "create" ? pending.orderId : ""}
        buyerName={pending?.kind === "create" ? pending.buyer : null}
        onCreated={(s) =>
          refresh({
            tone: "success",
            text: `Shipment ${s.id} was created for ${s.orderId}. Mark it shipped when the carrier picks it up.`,
            href: detailHref(s.id),
          })
        }
      />
      <MarkShippedDialog
        open={pending?.kind === "ship"}
        onOpenChange={(o) => !o && setPending(null)}
        shipmentId={pending?.kind === "ship" ? pending.shipmentId : ""}
        orderId={pending?.kind === "ship" ? pending.orderId : ""}
        workspaceKey={workspaceKey}
        onShipped={(r, docNote) =>
          refresh(
            docNote
              ? {
                  tone: "warning",
                  text: `${r.shipment.id} was marked shipped. ${docNote}`,
                  href: detailHref(r.shipment.id),
                }
              : {
                  tone: "success",
                  text: `${r.shipment.id} was marked shipped. Order ${r.order.id} is now Shipped.`,
                  href: detailHref(r.shipment.id),
                },
          )
        }
      />
    </div>
  );
}
