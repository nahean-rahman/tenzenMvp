"use client";
// WF-070 Shipment Monitoring `/admin/shipments` (spec 06 §10; ASHP-01, CARR-01; CTO D3). The 06 §10 tabs with counts
// (All · In transit · Delayed · Missing tracking · Delivered · Awaiting confirmation), search and carrier filter, the
// exception column (supplier-reported delay with its BR-SHP-03 reason and new ETA, missing tracking per BR-SHP-05,
// awaiting confirmation) and the "Top Exception Causes" card: counts of the BR-SHP-03 delay reasons of the delayed
// shipments. The "On-time Performance" chart (BR-ADM-08) is not shown while FF_SUPPLIER_METRICS is off (B-23).
// Read-only list: nudge, notes and mark delivered live on the WF-098 detail page.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import {
  Button,
  Card,
  CursorPagination,
  DataTable,
  DateText,
  EmptyState,
  ExceptionChip,
  FormField,
  Input,
  RecordId,
  SHIPMENT_DELAY_REASON_LABELS,
  SHIPMENT_METHOD_LABELS,
  Select,
  ShipmentStatusBadge,
  type Column,
} from "@tenzen/ui";
import { ListSkeleton, LoadFailure, PageHeader, useResource } from "../common/ui";
import {
  listCarriers,
  listShipments,
  type AdminShipmentTab,
  type ShipmentSummary,
} from "../orders/api";
import { LinkTabs, Stack, orderHref, shipmentHref } from "../orders/shared";
import { SHIPMENT_TABS } from "../orders/views";

const TAB_LABEL: Record<AdminShipmentTab, string> = {
  all: "All",
  in_transit: "In Transit",
  delayed: "Delayed",
  missing_tracking: "Missing Tracking",
  delivered: "Delivered",
  awaiting_confirmation: "Awaiting Confirmation",
};

const DAY = 86_400_000;
const day = (d: string) => Date.parse(`${d}T00:00:00Z`);
const delayLabel = (r: string | null | undefined) =>
  r ? ((SHIPMENT_DELAY_REASON_LABELS as Record<string, string>)[r] ?? r) : null;

/** ETA cell: the new ETA wins when delayed, with the slip in days ("6 Dec 2026 (+3 d)"). */
function Eta({ s }: { s: ShipmentSummary }) {
  const shown = s.newEta ?? s.eta;
  if (!shown) return <span className="text-ink-muted">—</span>;
  const slip = s.newEta && s.eta ? Math.round((day(s.newEta) - day(s.eta)) / DAY) : 0;
  return (
    <span className="whitespace-nowrap tabular-nums">
      <DateText value={`${shown}T00:00:00Z`} />
      {slip > 0 ? <span className="text-ink-muted"> (+{slip} d)</span> : null}
    </span>
  );
}

export function ShipmentExceptions({ s }: { s: ShipmentSummary }) {
  const awaiting = s.status === "delivered" && s.deliveryConfirmed === false;
  if (!s.delayed && !s.missingTracking && !awaiting && !s.exception)
    return <span className="text-ink-muted">—</span>;
  return (
    <span className="flex flex-wrap gap-1" data-testid="shipment-signals">
      {s.delayed ? (
        <ExceptionChip
          signal="shipment_delayed"
          {...(s.delayReason ? { detail: delayLabel(s.delayReason) } : {})}
        />
      ) : null}
      {s.missingTracking ? <ExceptionChip signal="missing_tracking" /> : null}
      {s.exception ? <ExceptionChip signal="shipment_exception" detail={s.exception} /> : null}
      {awaiting ? <ExceptionChip signal="awaiting_confirmation" /> : null}
    </span>
  );
}

export function ShipmentMonitorScreen({
  tab,
  initialQ,
}: {
  tab: AdminShipmentTab;
  initialQ?: string | undefined;
}) {
  const router = useRouter();
  const [draftQ, setDraftQ] = useState(initialQ ?? "");
  const [q, setQ] = useState(initialQ ?? "");
  const [carrier, setCarrier] = useState("any");
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const cursor = cursors[cursors.length - 1];
  const { res, reload } = useResource(
    () =>
      listShipments({
        tab,
        ...(q ? { q } : {}),
        ...(carrier !== "any" ? { carrierId: carrier } : {}),
        ...(cursor ? { cursor } : {}),
        limit: 25,
      }),
    [tab, q, carrier, cursor],
  );
  const carriers = useResource(() => listCarriers(), []);
  const carrierOptions = useMemo(
    () => [
      { value: "any", label: "All carriers" },
      ...(carriers.res.state === "ready"
        ? carriers.res.data.items.map((c) => ({ value: c.id, label: c.name }))
        : []),
    ],
    [carriers.res],
  );
  const counts = res.state === "ready" ? res.data.counts : null;
  const urlFor = (t: AdminShipmentTab, nextQ = q) => {
    const p = new URLSearchParams();
    if (t !== "all") p.set("tab", t);
    if (nextQ) p.set("q", nextQ);
    const s = p.toString();
    return `/admin/shipments${s ? `?${s}` : ""}`;
  };
  const filtered = q !== "" || carrier !== "any";
  const clear = () => {
    setDraftQ("");
    setQ("");
    setCarrier("any");
    setCursors([undefined]);
    router.replace(urlFor(tab, ""), { scroll: false });
  };

  const columns: Column<ShipmentSummary>[] = [
    {
      id: "shipment",
      header: "Shipment",
      hideable: false,
      mobile: "title",
      cell: (s) => (
        <Stack
          title={
            <Link
              href={shipmentHref(s.id)}
              className="text-ink underline-offset-2 hover:underline"
              data-testid={`shipment-link-${s.id}`}
            >
              <RecordId id={s.id} />
            </Link>
          }
          sub={(SHIPMENT_METHOD_LABELS as Record<string, string>)[s.method] ?? s.method}
        />
      ),
    },
    {
      id: "order",
      header: "Order",
      mobile: "field",
      cell: (s) => (
        <Stack
          title={
            <Link
              href={orderHref(s.orderId)}
              className="text-brand-orange-ink underline underline-offset-2"
            >
              {s.orderId}
            </Link>
          }
          sub={s.buyer && s.supplier ? `${s.buyer.companyName} → ${s.supplier.name}` : null}
        />
      ),
    },
    {
      id: "carrier",
      header: "Carrier",
      cell: (s) => (
        <Stack title={s.carrierName ?? "—"} sub={s.trackingNumber ?? "No tracking number"} />
      ),
    },
    {
      id: "route",
      header: "Route",
      cell: (s) =>
        s.origin || s.destination ? `${s.origin ?? "—"} → ${s.destination ?? "—"}` : "—",
    },
    { id: "eta", header: "ETA", mobile: "field", cell: (s) => <Eta s={s} /> },
    {
      id: "status",
      header: "Status",
      mobile: "status",
      cell: (s) => <ShipmentStatusBadge status={s.status} />,
    },
    {
      id: "exception",
      header: "Exception",
      mobile: "field",
      cell: (s) => <ShipmentExceptions s={s} />,
    },
  ];

  return (
    <div
      className="mx-auto flex max-w-(--layout-content-max) flex-col gap-6"
      data-testid="shipment-monitor"
    >
      <PageHeader
        title="Shipment Monitoring"
        subtitle="Track in-flight shipments and resolve exceptions."
      />
      <TopCauses />
      <LinkTabs
        label="Shipment tabs"
        testId="shipment-tabs"
        current={tab}
        items={SHIPMENT_TABS.map((t) => ({
          value: t,
          href: urlFor(t),
          label: (
            <>
              {TAB_LABEL[t]}
              {counts ? (
                <span
                  className="t-small tabular-nums text-ink-muted"
                  data-testid={`tab-count-${t}`}
                >
                  ({counts[t] ?? 0})
                </span>
              ) : null}
            </>
          ),
        }))}
      />
      <div className="flex flex-col gap-3 @2xl:flex-row @2xl:items-end">
        <form
          role="search"
          aria-label="Search shipments"
          className="flex min-w-0 flex-1 items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setQ(draftQ.trim());
            setCursors([undefined]);
            router.replace(urlFor(tab, draftQ.trim()), { scroll: false });
          }}
        >
          <FormField label="Search" className="min-w-0 flex-1">
            <Input
              type="search"
              value={draftQ}
              onChange={(e) => setDraftQ(e.target.value)}
              placeholder="SHP or ORD ID, tracking number, company"
              prefix={<Search aria-hidden="true" size={16} />}
              data-testid="shipment-search"
            />
          </FormField>
          <Button type="submit" variant="outline" data-testid="shipment-search-submit">
            Search
          </Button>
        </form>
        <FormField label="Carrier" className="@2xl:w-56">
          <Select
            options={carrierOptions}
            value={carrier}
            onValueChange={(v) => {
              setCarrier(v);
              setCursors([undefined]);
            }}
          />
        </FormField>
      </div>
      {res.state === "loading" ? (
        <ListSkeleton label="Loading shipments" columns={7} />
      ) : res.state === "error" ? (
        <LoadFailure
          failure={res.failure}
          onRetry={() => void reload()}
          resource="shipment monitoring"
          next="/admin/shipments"
        />
      ) : (
        <>
          <DataTable<ShipmentSummary>
            tableFrom="4xl"
            label="Shipments"
            columns={columns}
            rows={res.data.items}
            getRowId={(s) => s.id}
            getRowLabel={(s) => s.id}
            columnToggle={false}
            maxHeightClass="max-h-none"
            rowActions={(s) => (
              <Button asChild variant="outline" size="sm">
                <Link
                  href={shipmentHref(s.id)}
                  aria-label={`Open ${s.id}`}
                  data-testid={`open-${s.id}`}
                >
                  Open
                </Link>
              </Button>
            )}
            empty={
              filtered ? (
                <EmptyState
                  title="No shipments match this search"
                  description="Try another ID, tracking number or carrier."
                  action={
                    <Button variant="outline" onClick={clear} data-testid="clear-filters">
                      Clear Search
                    </Button>
                  }
                />
              ) : (
                <EmptyState
                  title={tab === "all" ? "No shipments yet" : `No shipments in ${TAB_LABEL[tab]}`}
                  description={
                    tab === "all"
                      ? "Shipments appear here once suppliers create them for orders ready to ship."
                      : "Nothing needs attention in this tab right now."
                  }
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
  );
}

/**
 * Top Exception Causes (WF-070): counts of the BR-SHP-03 delay reasons over the delayed shipments. ASHP-01 has no
 * per-reason aggregate, so this counts the newest 100 delayed shipments and says so when there are more.
 */
function TopCauses() {
  const { res } = useResource(() => listShipments({ tab: "delayed", limit: 100 }), []);
  let body;
  if (res.state === "loading") body = <p className="t-body text-ink-muted">Loading…</p>;
  else if (res.state === "error")
    body = <p className="t-body text-ink-muted">The exception causes couldn&apos;t be loaded.</p>;
  else {
    const counts = new Map<string, number>();
    for (const s of res.data.items)
      if (s.delayed)
        counts.set(s.delayReason ?? "other", (counts.get(s.delayReason ?? "other") ?? 0) + 1);
    const rows = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    body =
      rows.length === 0 ? (
        <p className="t-body text-ink-muted" data-testid="causes-empty">
          No delayed shipments right now.
        </p>
      ) : (
        <>
          <ul className="flex flex-col gap-1.5" data-testid="causes">
            {rows.map(([reason, n]) => (
              <li
                key={reason}
                className="t-body flex items-center justify-between gap-3"
                data-reason={reason}
              >
                <span className="text-ink">{delayLabel(reason)}</span>
                <span className="t-body-strong tabular-nums text-ink">{n}</span>
              </li>
            ))}
          </ul>
          {res.data.nextCursor ? (
            <p className="t-small text-ink-muted">
              Counted over the 100 most recently updated delayed shipments.
            </p>
          ) : null}
        </>
      );
  }
  return (
    <Card
      as="section"
      aria-labelledby="causes-h"
      className="flex flex-col gap-3 @4xl:max-w-md"
      data-testid="top-causes"
    >
      <h2 id="causes-h" className="t-h3 text-ink">
        Top Exception Causes
      </h2>
      <p className="t-small text-ink-muted">Delay reasons reported by suppliers.</p>
      {body}
    </Card>
  );
}
