"use client";
import { BellRing, PackageCheck, Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  Breadcrumbs,
  Button,
  Card,
  cn,
  CursorPagination,
  DataTable,
  DateText,
  DocumentList,
  EmptyState,
  ExceptionChip,
  FormField,
  InlineAlert,
  Input,
  LoadingRegion,
  OrderStatusBadge,
  RecordId,
  SHIPMENT_DELAY_REASON_LABELS,
  SHIPMENT_METHOD_LABELS,
  ShipmentStatusBadge,
  ShipmentTracker,
  SkeletonDetailPage,
  type Column,
} from "@tenzen/ui";
import Link from "@/components/link";
import { focusAfter } from "@/lib/focus-after";
import { PanelLoadFailure, PanelSkeleton } from "@/components/buyer/states";
import { LoadFailure } from "@/components/supplier/states";
import {
  getShipment,
  listShipments,
  remindSupplier,
  type ApiFailure,
  type BuyerShipmentTab,
  type Shipment,
  type ShipmentPage,
  type ShipmentSummary,
} from "./api";
import { dayInstant, describeOrderActionFailure, SHIPMENT_TABS, shipmentsHref } from "./labels";
import { orderLinkClass } from "./order-list";

const PAGE = 20;

type ListState =
  | { state: "loading" }
  | { state: "error"; failure: ApiFailure }
  | { state: "ready"; page: ShipmentPage };

const etaOf = (s: { eta?: string | null; newEta?: string | null }) => s.newEta ?? s.eta ?? null;

/**
 * `/buyer/shipments` (CTO D9; BSHP-03): the "All Shipments" half of WF-027 and the buyer sidebar target, built on the
 * shared list pattern. Tabs All · Active · Delayed · Missing tracking · Delivered with the server's counts, search by
 * SHP / ORD id, tracking number or supplier, cursor pages; columns shipment, order, supplier, carrier, ETA (new ETA when
 * delayed), status with the BR-SHP-02 flags.
 */
export function ShipmentList({ tab, q }: { tab: BuyerShipmentTab; q: string }) {
  const router = useRouter();
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [res, setRes] = useState<ListState>({ state: "loading" });
  const [counts, setCounts] = useState<Record<string, number> | null>(null);
  const [tick, setTick] = useState(0);
  const [text, setText] = useState(q);
  const seq = useRef(0);
  const page = cursors.length - 1;
  const cursor = cursors[cursors.length - 1] ?? null;

  useEffect(() => {
    const n = ++seq.current;
    void listShipments({ tab, q, cursor, limit: PAGE }).then((r) => {
      if (n !== seq.current) return;
      if (r.ok) setCounts(r.data.counts);
      setRes(r.ok ? { state: "ready", page: r.data } : { state: "error", failure: r });
    });
  }, [tab, q, cursor, tick]);

  const go = (change: () => void) => {
    setRes({ state: "loading" });
    change();
  };

  const search = (e: FormEvent) => {
    e.preventDefault();
    router.push(shipmentsHref(tab, text.trim()));
  };

  const columns: Column<ShipmentSummary>[] = [
    {
      id: "id",
      header: "Shipment",
      mobile: "title",
      hideable: false,
      cell: (s) => (
        <Link href={`/buyer/shipments/${s.id}`} className={`t-body-strong ${orderLinkClass}`} data-testid="shipment-link">
          <RecordId id={s.id} />
        </Link>
      ),
    },
    {
      id: "order",
      header: "Order",
      mobile: "field",
      cell: (s) => (
        <Link href={`/buyer/orders/${s.orderId}`} className={orderLinkClass}>
          <RecordId id={s.orderId} />
        </Link>
      ),
    },
    { id: "supplier", header: "Supplier", mobile: "field", cell: (s) => s.supplier?.name ?? "—" },
    {
      id: "carrier",
      header: "Carrier",
      cell: (s) => (
        <span className="flex flex-col">
          <span>{s.carrierName ?? "Not added yet"}</span>
          <span className="t-small text-ink-muted">{SHIPMENT_METHOD_LABELS[s.method]}</span>
        </span>
      ),
    },
    {
      id: "eta",
      header: "ETA",
      mobile: "field",
      cell: (s) => {
        const eta = etaOf(s);
        return eta ? <DateText value={dayInstant(eta)} /> : "—";
      },
    },
    {
      id: "status",
      header: "Status",
      mobile: "status",
      cell: (s) => (
        <span className="flex flex-col items-start gap-1" data-testid="shipment-status">
          <ShipmentStatusBadge status={s.status} />
          {s.delayed ? <ExceptionChip signal="shipment_delayed" /> : null}
          {s.missingTracking ? <ExceptionChip signal="missing_tracking" /> : null}
        </span>
      ),
    },
  ];

  const filtered = tab !== "all" || q !== "";
  const tabLabel = SHIPMENT_TABS.find((t) => t.tab === tab)?.label ?? "All";

  return (
    <div className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6" data-testid="shipment-list">
      <Breadcrumbs items={[{ label: "Dashboard", href: "/buyer" }, { label: "Shipments" }]} />
      <header className="min-w-0">
        <h1 className="t-h1 text-ink">Shipments</h1>
        <p className="t-body-lg mt-1 text-ink-muted">Every shipment of your company&apos;s orders, newest activity first.</p>
      </header>

      <nav aria-label="Shipment status" data-testid="shipment-tabs">
        <ul className="flex gap-6 overflow-x-auto border-b border-line">
          {SHIPMENT_TABS.map((t) => {
            const n = counts ? (counts[t.tab] ?? 0) : null;
            return (
              <li key={t.tab} className="shrink-0">
                <Link
                  href={shipmentsHref(t.tab, q)}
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
                      <span className="sr-only"> shipments)</span>
                    </span>
                  ) : null}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <Card className="flex flex-col gap-4">
        <form role="search" aria-label="Search your shipments" onSubmit={search} className="flex flex-wrap items-end gap-3">
          <FormField label="Search by shipment, order, tracking number or supplier" className="w-full max-w-md min-w-0 flex-1">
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
            onRetry={() => go(() => setTick((t) => t + 1))}
            resource="your shipments"
            next={shipmentsHref(tab, q)}
          />
        ) : res.page.items.length === 0 ? (
          <div data-testid="shipment-empty">
            {filtered ? (
              <EmptyState
                headingLevel={2}
                title={q ? "No shipments match your search" : `No ${tabLabel.toLowerCase()} shipments`}
                description={
                  q
                    ? "Check the shipment or order ID, the tracking number or the supplier name."
                    : "Shipments in this state will appear here. The other tabs show the rest."
                }
                action={
                  <Button asChild variant="secondary">
                    <Link href="/buyer/shipments">Show All Shipments</Link>
                  </Button>
                }
              />
            ) : (
              <EmptyState
                headingLevel={2}
                title="No shipments yet"
                description="When a supplier ships one of your orders, you can track it here."
                action={
                  <Button asChild variant="secondary">
                    <Link href="/buyer/orders">Go to Orders</Link>
                  </Button>
                }
              />
            )}
          </div>
        ) : (
          <>
            <DataTable
              label="Shipments"
              columns={columns}
              rows={res.page.items}
              getRowId={(s) => s.id}
              getRowLabel={(s) => `${s.id} ${s.orderId}`}
              manualSort
              columnToggle={false}
              tableFrom="4xl"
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

type DetailState = { state: "loading" } | { state: "error"; failure: ApiFailure } | { state: "ready"; data: Shipment };

/**
 * WF-027 `/buyer/shipments/:id` (BSHP-01/02; spec 04 §12): the tracker (status, carrier and tracking number with the
 * carrier link, BR-SHP-04; route, ETA, events oldest first with "Tenzen Operations" for staff rows), the Delayed banner
 * (reason, new ETA), Missing tracking with "Remind supplier" (owner, manager: `actions.remindSupplier`), shipment
 * documents and a link to confirm the delivery on the order (ORD-08 runs there, WF-095). The note "Tracking events are
 * updated by the supplier and Tenzen operations" stands in for a carrier feed (D-02). No buyer "Report Delay" (05 §11).
 */
export function ShipmentDetail({ shipmentId, readOnly }: { shipmentId: string; readOnly: boolean }) {
  const [res, setRes] = useState<DetailState>({ state: "loading" });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; title: string; body?: string } | null>(null);
  const noticeRef = useRef<HTMLDivElement>(null);

  const fetchShipment = useCallback(async () => {
    const r = await getShipment(shipmentId);
    setRes(r.ok ? { state: "ready", data: r.data } : { state: "error", failure: r });
  }, [shipmentId]);
  const load = (quiet: boolean) => {
    if (!quiet) setRes({ state: "loading" });
    return fetchShipment();
  };
  useEffect(() => {
    let live = true;
    void Promise.resolve().then(() => {
      if (live) void fetchShipment();
    });
    return () => {
      live = false;
    };
  }, [fetchShipment]);
  // A11Y-02 (T4-43): arriving by a client navigation leaves focus on <body>; move it to the tracking heading.
  const titleRef = useRef<HTMLHeadingElement>(null);
  const shown = res.state === "ready";
  useEffect(() => {
    if (shown) focusAfter(() => titleRef.current);
  }, [shown]);

  if (res.state === "loading") {
    return (
      <div className="mx-auto w-full max-w-(--layout-content-max)" data-testid="shipment-loading">
        {/* A11Y-01 (T4-43): a labelled status region, so the load is announced. */}
        <LoadingRegion label="Loading the shipment">
          <SkeletonDetailPage />
        </LoadingRegion>
      </div>
    );
  }
  if (res.state === "error") {
    if (res.failure.status === 404) {
      return (
        <div className="mx-auto w-full max-w-(--layout-content-max)" data-testid="shipment-not-found">
          <EmptyState
            headingLevel={1}
            title="Shipment not found"
            description="This shipment doesn't exist or belongs to another company."
            action={
              <Button asChild variant="secondary">
                <Link href="/buyer/shipments">Go to Shipments</Link>
              </Button>
            }
          />
        </div>
      );
    }
    return (
      <div className="mx-auto w-full max-w-(--layout-content-max)">
        <LoadFailure
          failure={res.failure}
          onRetry={() => void load(false)}
          resource="this shipment"
          next={`/buyer/shipments/${shipmentId}`}
          exit={{ href: "/buyer/shipments", label: "Go to Shipments" }}
        />
      </div>
    );
  }

  const s = res.data;
  const act = readOnly ? { remindSupplier: false, confirmDelivery: false } : s.actions;
  const show = (n: typeof notice) => {
    setNotice(n);
    requestAnimationFrame(() => noticeRef.current?.focus());
  };

  const remind = async () => {
    setBusy(true);
    const r = await remindSupplier(s.id);
    setBusy(false);
    if (!r.ok) {
      if (r.status === 409) void load(true);
      show({
        tone: "error",
        title: "We couldn't send the reminder",
        body:
          r.status === 409
            ? "The supplier has added tracking meanwhile, or the shipment was delivered. The page now shows the latest status."
            : describeOrderActionFailure(r, "Try again."),
      });
      return;
    }
    void load(true);
    show({
      tone: "success",
      title: "Reminder sent",
      body: `We asked ${s.supplier?.name ?? "the supplier"} to add the tracking number.`,
    });
  };

  const delayReason =
    s.delayReason && s.delayReason in SHIPMENT_DELAY_REASON_LABELS
      ? SHIPMENT_DELAY_REASON_LABELS[s.delayReason as keyof typeof SHIPMENT_DELAY_REASON_LABELS]
      : null;

  const actions =
    act.remindSupplier || act.confirmDelivery ? (
      <>
        {act.remindSupplier ? (
          <Button variant="outline" onClick={() => void remind()} disabled={busy} data-testid="shipment-remind">
            <BellRing aria-hidden="true" size={16} />
            {busy ? "Sending…" : "Remind Supplier"}
          </Button>
        ) : null}
        {act.confirmDelivery ? (
          <Button asChild variant="primary">
            <Link href={`/buyer/orders/${s.orderId}#delivery`} data-testid="shipment-confirm-delivery">
              <PackageCheck aria-hidden="true" size={16} />
              Confirm Delivery
            </Link>
          </Button>
        ) : null}
      </>
    ) : null;

  return (
    <div className="mx-auto flex w-full max-w-(--layout-content-max) flex-col gap-6" data-testid="shipment-detail">
      <Breadcrumbs
        items={[
          { label: "Dashboard", href: "/buyer" },
          { label: "Shipments", href: "/buyer/shipments" },
          { label: s.id },
        ]}
      />
      <header className="flex min-w-0 flex-col gap-1">
        <h1 ref={titleRef} tabIndex={-1} className="t-h1 text-ink outline-none">
          Tracking <RecordId id={s.id} className="t-h1" />
        </h1>
        <p className="t-body flex flex-wrap items-center gap-x-2 gap-y-1 text-ink-muted">
          <span>
            Order{" "}
            <Link href={`/buyer/orders/${s.orderId}`} className={orderLinkClass} data-testid="shipment-order-link">
              <RecordId id={s.orderId} />
            </Link>
          </span>
          {s.orderStatus ? <OrderStatusBadge status={s.orderStatus} /> : null}
          {s.supplier ? <span>· {s.supplier.name}</span> : null}
          <span>· {SHIPMENT_METHOD_LABELS[s.method]}</span>
        </p>
      </header>

      <div ref={noticeRef} tabIndex={-1} className="outline-none" aria-live="polite" data-testid="shipment-notice">
        {notice ? (
          <InlineAlert tone={notice.tone} title={notice.title} onDismiss={() => setNotice(null)}>
            {notice.body}
          </InlineAlert>
        ) : null}
      </div>

      {s.delayed ? (
        <div data-testid="shipment-delayed">
          <InlineAlert tone="warning" title="This shipment is delayed">
            {delayReason ? `Reason: ${delayReason}. ` : ""}
            {s.delayNote ? `${s.delayNote} ` : ""}
            {s.newEta ? (
              <>
                New ETA <DateText value={dayInstant(s.newEta)} />.
              </>
            ) : null}
          </InlineAlert>
        </div>
      ) : null}
      {s.missingTracking ? (
        <div data-testid="shipment-missing-tracking">
          <InlineAlert tone="info" title="The supplier hasn't added tracking yet">
            {act.remindSupplier
              ? "Send a reminder and the supplier's shipping team is notified."
              : "The supplier's shipping team adds the tracking number when the goods are handed to the carrier."}
          </InlineAlert>
        </div>
      ) : null}
      {s.delivery.confirmedAt ? (
        <InlineAlert tone="success" title="Delivery confirmed">
          Confirmed on <DateText value={s.delivery.confirmedAt} />. Payment clearance becomes eligible 3 days after
          confirmation.
        </InlineAlert>
      ) : null}

      <Card>
        <ShipmentTracker
          shipment={{
            id: s.id,
            orderId: s.orderId,
            status: s.status,
            method: s.method,
            carrierName: s.carrierName ?? null,
            trackingNumber: s.trackingNumber ?? null,
            trackingUrl: s.trackingUrl ?? null,
            vessel: s.vessel ?? null,
            containerNo: s.containerNo ?? null,
            origin: s.origin ?? null,
            destination: s.destination ?? null,
            eta: s.eta ?? null,
            newEta: s.newEta ?? null,
            delayed: s.delayed,
            delayReason: s.delayReason ?? null,
            delayNote: s.delayNote ?? null,
            missingTracking: s.missingTracking,
            exception: s.exception ?? null,
            deliveredAt: s.deliveredAt ?? null,
          }}
          events={s.events.map((e) => ({
            id: e.id,
            status: e.status,
            location: e.location ?? null,
            occurredAt: e.occurredAt,
            note: e.note ?? null,
            source: e.source,
            author: e.author ?? null,
          }))}
          actions={actions}
        />
      </Card>

      <Card className="flex flex-col gap-3" data-testid="shipment-documents">
        <h2 className="t-h2 text-ink">Shipment documents</h2>
        <DocumentList
          label={`Documents of shipment ${s.id}`}
          documents={s.documents.map((d) => ({
            id: d.id,
            kind: d.kind,
            label: d.label ?? null,
            fileName: d.fileName,
            contentType: d.contentType ?? null,
            sizeBytes: d.sizeBytes ?? null,
            contentUrl: d.contentUrl,
            uploadedBy: { name: d.uploadedBy.name, companyName: d.uploadedBy.companyName ?? null },
            uploadedAt: d.uploadedAt,
          }))}
          emptyTitle="No shipment documents yet"
          emptyDescription="The bill of lading, airway bill and other shipping documents appear here once the supplier adds them."
        />
      </Card>
    </div>
  );
}
