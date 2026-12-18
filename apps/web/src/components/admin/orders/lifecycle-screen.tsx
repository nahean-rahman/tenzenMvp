"use client";
// WF-091 Order Lifecycle Map `/admin/orders/lifecycle` (AORD-03; spec 08 §B). The fixed order statuses with live
// counts (buyers' Drafts excluded), the side states and the Disputed flag, and the automatic rules read-only (B-16:
// 5 / 7 / 3 days while FF_EDITABLE_ORDER_RULES is off). Captions follow spec 08 §B ("who moves it forward"), not the
// wireframe captions the scope review rejected (bank details shared, AWB / B/L uploaded, POD uploaded, Settled;
// BR-FIN-21, B-32, B-12, B-11). Each count links to the monitor filtered by that status.
import Link from "next/link";
import type { OrderStatus } from "@tenzen/shared";
import { Badge, Card, ORDER_LIFECYCLE, StatusBadge, cn, tapTarget } from "@tenzen/ui";
import { DetailSkeleton, LoadFailure, PageHeader, useResource } from "../common/ui";
import { getLifecycle, type AdminOrderLifecycle } from "./api";
import { focusRing } from "./shared";

/** Spec 08 §B "Who moves it forward" per status. */
const CAPTION: Record<(typeof ORDER_LIFECYCLE)[number], string> = {
  draft: "Buyer edits and submits the order.",
  pending_supplier_acceptance: "Supplier accepts, rejects or requests changes.",
  accepted: "Supplier starts processing.",
  processing: "Supplier updates progress and marks the order ready.",
  ready_for_shipment: "Supplier creates the shipment.",
  shipped: "Supplier adds tracking.",
  in_transit: "Supplier and Tenzen operations record tracking events.",
  delivered: "Buyer confirms delivery.",
  payment_cleared: "Finance clears the payment.",
  completed: "System closes the order.",
};

const SIDE: { status: OrderStatus | "disputed"; caption: string }[] = [
  {
    status: "cancelled",
    caption: "Before Processing: by the buyer, by Tenzen operations, or automatically.",
  },
  { status: "rejected", caption: "By the supplier at acceptance." },
  { status: "on_hold", caption: "By Tenzen operations, with a reason." },
  {
    status: "disputed",
    caption: "A flag, not a step: the order keeps its step and shows a dispute badge.",
  },
];

const monitorHref = (s: OrderStatus) => `/admin/orders?status=${s}`;
const n = (counts: Record<string, number>, s: string) => counts[s] ?? 0;

export function LifecycleScreen() {
  const { res, reload } = useResource(() => getLifecycle(), []);
  return (
    <div
      className="mx-auto flex max-w-(--layout-content-max) flex-col gap-6"
      data-testid="order-lifecycle"
    >
      <PageHeader
        title="Order Lifecycle Map"
        subtitle="The fixed order statuses and the rules that move orders between them. Counts are live orders."
        actions={
          <Link
            href="/admin/orders"
            className={cn(
              "t-body-strong text-ink underline underline-offset-2 hover:text-brand-orange-ink",
              focusRing,
              tapTarget,
            )}
            data-testid="monitor-link"
          >
            Operations Monitor
          </Link>
        }
      />
      {res.state === "loading" ? (
        <DetailSkeleton label="Loading the lifecycle map" />
      ) : res.state === "error" ? (
        <LoadFailure
          failure={res.failure}
          onRetry={() => void reload()}
          resource="the lifecycle map"
          next="/admin/orders/lifecycle"
        />
      ) : (
        <LifecycleBody data={res.data} />
      )}
    </div>
  );
}

function CountLink({ status, count }: { status: OrderStatus; count: number }) {
  return (
    <Link
      href={monitorHref(status)}
      className={cn(
        // A11Y-04 (T4-43): a 44 px target even for a one-digit count; singular for 1.
        "t-h3 inline-flex min-h-11 min-w-11 shrink-0 items-center justify-end tabular-nums text-ink underline-offset-2 hover:underline",
        focusRing,
      )}
      aria-label={`${count.toLocaleString("en-US")} ${count === 1 ? "order" : "orders"}, open in the monitor`}
      data-testid={`count-${status}`}
    >
      {count.toLocaleString("en-US")}
    </Link>
  );
}

function LifecycleBody({ data }: { data: AdminOrderLifecycle }) {
  const r = data.rules;
  const rules = [
    {
      rule: "Auto-cancel",
      trigger: `Not accepted within ${r.autoCancelDays} days`,
      effect: "Pending Supplier Acceptance → Cancelled",
    },
    {
      rule: "Auto-confirm",
      trigger: `${r.autoConfirmDays} days after Delivered, no dispute`,
      effect: "Delivery confirmed for the buyer",
    },
    {
      rule: "Clearance eligibility",
      trigger: `${r.clearanceDays} days after confirmation, no dispute`,
      effect: "Payment Cleared allowed",
    },
    { rule: "Dispute hold", trigger: "Open dispute", effect: "Clearance blocked until resolved" },
  ];
  return (
    <div className="grid gap-6 @5xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <Card as="section" aria-labelledby="main-path-h" className="flex flex-col gap-4">
        <h2 id="main-path-h" className="t-h3 text-ink">
          Main Path
        </h2>
        <ol className="flex flex-col gap-2" data-testid="main-path">
          {ORDER_LIFECYCLE.map((s, i) => (
            <li
              key={s}
              className="flex items-start justify-between gap-3 rounded-md border border-line p-3"
              data-status={s}
            >
              <div className="flex min-w-0 gap-3">
                <span
                  className="t-small mt-0.5 w-5 shrink-0 text-right tabular-nums text-ink-muted"
                  aria-hidden="true"
                >
                  {i + 1}
                </span>
                <div className="flex min-w-0 flex-col gap-1">
                  <StatusBadge domain="order" status={s} />
                  <p className="t-small text-ink-muted">
                    {CAPTION[s]}
                    {s === "pending_supplier_acceptance"
                      ? ` Auto-cancels after ${r.autoCancelDays} days.`
                      : ""}
                    {s === "delivered" ? ` Auto-confirms after ${r.autoConfirmDays} days.` : ""}
                    {s === "payment_cleared"
                      ? ` Eligible ${r.clearanceDays} days after confirmation; held by an open dispute.`
                      : ""}
                  </p>
                </div>
              </div>
              <CountLink status={s} count={n(data.statusCounts, s)} />
            </li>
          ))}
        </ol>
      </Card>
      <div className="flex min-w-0 flex-col gap-6">
        <Card as="section" aria-labelledby="side-h" className="flex flex-col gap-4">
          <h2 id="side-h" className="t-h3 text-ink">
            Side States &amp; Flags
          </h2>
          <ul className="flex flex-col gap-2" data-testid="side-states">
            {SIDE.map((s) => (
              <li
                key={s.status}
                className="flex items-start justify-between gap-3 rounded-md border border-line p-3"
                data-status={s.status}
              >
                <div className="flex min-w-0 flex-col gap-1">
                  {s.status === "disputed" ? (
                    <Badge tone="error">Disputed</Badge>
                  ) : (
                    <StatusBadge domain="order" status={s.status} />
                  )}
                  <p className="t-small text-ink-muted">{s.caption}</p>
                </div>
                {s.status === "disputed" ? (
                  <span
                    className="t-h3 shrink-0 tabular-nums text-ink"
                    data-testid="count-disputed"
                  >
                    {data.disputedCount.toLocaleString("en-US")}
                  </span>
                ) : (
                  <CountLink status={s.status} count={n(data.statusCounts, s.status)} />
                )}
              </li>
            ))}
          </ul>
        </Card>
        <Card
          as="section"
          aria-labelledby="rules-h"
          className="flex flex-col gap-4"
          data-testid="automation-rules"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="rules-h" className="t-h3 text-ink">
              Automation Rules
            </h2>
            {!r.editable ? <Badge tone="neutral">Fixed values</Badge> : null}
          </div>
          <dl className="flex flex-col divide-y divide-line">
            {rules.map((x) => (
              <div key={x.rule} className="flex flex-col gap-0.5 py-3 first:pt-0 last:pb-0">
                <dt className="t-body-strong text-ink">{x.rule}</dt>
                <dd className="t-small text-ink-muted">
                  <span className="text-ink">{x.trigger}</span> · {x.effect}
                </dd>
              </div>
            ))}
          </dl>
          {!r.editable ? (
            <p className="t-small text-ink-muted">
              These periods are fixed in V1 and cannot be changed here.
            </p>
          ) : null}
        </Card>
      </div>
    </div>
  );
}
