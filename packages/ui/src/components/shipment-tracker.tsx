"use client";
import { Check, ExternalLink, Info } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "../cn";
import { formatMessageTime } from "../lib/messaging";
import {
  SHIPMENT_DELAY_REASON_LABELS,
  SHIPMENT_METHOD_LABELS,
  shipmentStatusLabel,
  type ShipmentDelayReason,
  type ShipmentMethod,
} from "../lib/orders";
import { ExceptionChip } from "./exception-chip";
import { DateText, RecordId } from "./misc";
import { ShipmentStatusBadge } from "./order-status";
import { LoadingRegion, Skeleton, SkeletonText } from "./skeleton";
import { EmptyState, ErrorState } from "./states";

/** The ShipmentSummary fields the tracker shows. */
export interface TrackerShipment {
  id: string;
  orderId?: string | null;
  status: string;
  method: ShipmentMethod | string;
  carrierName?: string | null;
  trackingNumber?: string | null;
  /** Carrier template with the tracking number (BR-SHP-04); null without both. */
  trackingUrl?: string | null;
  vessel?: string | null;
  containerNo?: string | null;
  origin?: string | null;
  destination?: string | null;
  /** `YYYY-MM-DD` */
  eta?: string | null;
  newEta?: string | null;
  delayed?: boolean;
  delayReason?: ShipmentDelayReason | string | null;
  delayNote?: string | null;
  missingTracking?: boolean;
  /** Ops Exception flag text (only with its proposed flags on; null while off). */
  exception?: string | null;
  deliveredAt?: string | null;
}

/** = ShipmentEventEntry. */
export interface TrackerEvent {
  id: string;
  status: string;
  location?: string | null;
  occurredAt: string;
  note?: string | null;
  source?: "supplier" | "admin" | "system" | "carrier";
  author?: string | null;
}

export interface ShipmentTrackerProps {
  shipment?: TrackerShipment | null;
  /** Events oldest first (the latest is marked Current). */
  events: readonly TrackerEvent[];
  /** Accessible name of the event list. Default "Tracking events". */
  label?: string;
  /** Note under the events. Default: the D-02 manual-tracking note (WF-027). Pass null to hide. */
  note?: ReactNode | null;
  /** Actions for the header (Remind supplier, Confirm delivery, Add event…). */
  actions?: ReactNode;
  timeZone?: string;
  loading?: boolean;
  error?: string;
  onRetry?: () => void;
  headingLevel?: 2 | 3;
  className?: string;
}

const SOURCE_TEXT: Record<NonNullable<TrackerEvent["source"]>, string> = {
  supplier: "Supplier",
  admin: "Tenzen Operations",
  system: "Delivery confirmation",
  carrier: "Carrier",
};

export const MANUAL_TRACKING_NOTE =
  "Tracking events are updated by the supplier and Tenzen operations. Live carrier feeds are not part of V1.";

const dateOnly = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d}T00:00:00Z` : d);

/**
 * Shipment tracking (WF-027, WF-052, WF-098; D-02 manual tracking): status, carrier and tracking number with the carrier
 * link, ETA (the new ETA wins when delayed), route, BR-SHP-02 flags (Delayed with reason, Missing Tracking, Exception)
 * and the event timeline. New events after the first render are announced politely. Loading, error and no-events
 * states are built in.
 */
export function ShipmentTracker({
  shipment,
  events,
  label = "Tracking events",
  note = MANUAL_TRACKING_NOTE,
  actions,
  timeZone = "UTC",
  loading,
  error,
  onRetry,
  headingLevel = 2,
  className,
}: ShipmentTrackerProps) {
  const announce = useNewEvents(events, timeZone);
  if (loading || (!shipment && !error)) {
    return (
      <LoadingRegion label="Loading shipment" className={className}>
        <div aria-hidden="true" className="flex flex-col gap-4">
          <Skeleton className="h-6 w-48" />
          <div className="grid grid-cols-2 gap-3">
            {[0, 1, 2, 3].map((i) => (
              <SkeletonText key={i} lines={2} />
            ))}
          </div>
          <SkeletonText lines={4} />
        </div>
      </LoadingRegion>
    );
  }
  if (error || !shipment)
    return (
      <ErrorState
        title="Shipment could not load"
        message={error ?? "Try again in a moment."}
        headingLevel={headingLevel}
        {...(onRetry ? { onRetry } : {})}
        {...(className ? { className } : {})}
      />
    );
  const H = `h${headingLevel}` as "h2";
  const Hs = `h${headingLevel + 1}` as "h3";
  const s = shipment;
  const eta = s.newEta ?? s.eta ?? null;
  const delayText =
    s.delayReason && s.delayReason in SHIPMENT_DELAY_REASON_LABELS
      ? SHIPMENT_DELAY_REASON_LABELS[s.delayReason as ShipmentDelayReason]
      : null;
  const hId = `shp-${s.id}-h`;
  const delivered = s.status === "delivered";
  return (
    <section
      aria-labelledby={hId}
      className={cn("@container flex flex-col gap-5", className)}
      data-testid="shipment-tracker"
    >
      <p role="status" aria-live="polite" className="sr-only">
        {announce}
      </p>
      <div className="flex flex-col gap-3 @2xl:flex-row @2xl:items-start @2xl:justify-between">
        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <H id={hId} className="t-h3 text-ink">
              Shipment <RecordId id={s.id} className="t-h3" />
            </H>
            <ShipmentStatusBadge status={s.status} />
          </div>
          {s.delayed || s.missingTracking || s.exception ? (
            <ul aria-label="Shipment flags" className="m-0 flex list-none flex-wrap gap-2 p-0">
              {s.delayed ? (
                <li>
                  <ExceptionChip
                    signal="shipment_delayed"
                    {...(delayText ? { detail: delayText } : {})}
                  />
                </li>
              ) : null}
              {s.missingTracking ? (
                <li>
                  <ExceptionChip signal="missing_tracking" />
                </li>
              ) : null}
              {s.exception ? (
                <li>
                  <ExceptionChip signal="shipment_exception" detail={s.exception} />
                </li>
              ) : null}
            </ul>
          ) : null}
        </div>
        {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
      </div>

      <dl className="m-0 grid grid-cols-1 gap-x-6 gap-y-3 @md:grid-cols-2 @4xl:grid-cols-4">
        <Fact label="Carrier">{s.carrierName ?? <NotSet>Not added yet</NotSet>}</Fact>
        <Fact label="Tracking number">
          {s.trackingNumber ? (
            <span className="flex flex-col gap-0.5">
              <span className="t-mono-id text-ink [overflow-wrap:anywhere]">
                {s.trackingNumber}
              </span>
              {s.trackingUrl ? (
                <a
                  href={s.trackingUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="t-small inline-flex min-h-6 items-center gap-1 text-ink underline underline-offset-2 hover:text-brand-orange-ink max-md:min-h-11"
                >
                  Track on {s.carrierName ?? "carrier"} site
                  <ExternalLink aria-hidden="true" size={12} />
                  <span className="sr-only">(opens in a new tab)</span>
                </a>
              ) : null}
            </span>
          ) : (
            <NotSet>Not added yet</NotSet>
          )}
        </Fact>
        <Fact label="Method">
          {(SHIPMENT_METHOD_LABELS as Record<string, string>)[s.method] ?? s.method}
          {s.vessel ? (
            <span className="t-small block text-ink-muted">Vessel {s.vessel}</span>
          ) : null}
        </Fact>
        <Fact label={delivered ? "Delivered" : "Estimated arrival"}>
          {delivered && s.deliveredAt ? (
            <DateText value={s.deliveredAt} />
          ) : eta ? (
            <span className="flex flex-col gap-0.5">
              <DateText value={dateOnly(eta)} />
              {s.newEta && s.eta && s.newEta !== s.eta ? (
                <span className="t-small text-ink-muted">
                  Was <DateText value={dateOnly(s.eta)} />
                </span>
              ) : null}
            </span>
          ) : (
            <NotSet>Not set</NotSet>
          )}
        </Fact>
        {s.origin || s.destination ? (
          <Fact label="Route" className="@md:col-span-2">
            {s.origin ?? "—"} <span aria-hidden="true">→</span>
            <span className="sr-only"> to </span> {s.destination ?? "—"}
          </Fact>
        ) : null}
        {s.containerNo ? <Fact label="Container">{s.containerNo}</Fact> : null}
      </dl>

      {s.delayed && s.delayNote ? (
        <p className="t-body rounded-md border-l-4 border-caution bg-caution-tint px-3 py-2 text-ink [overflow-wrap:anywhere]">
          <span className="t-body-strong">Delay note: </span>
          {s.delayNote}
        </p>
      ) : null}

      <div className="flex flex-col gap-3">
        <Hs className="t-h3 text-ink">{label}</Hs>
        {events.length === 0 ? (
          <EmptyState
            title="No tracking events yet"
            description="Events appear here when the supplier or Tenzen operations record them."
            headingLevel={4}
          />
        ) : (
          <ol aria-label={label} className="m-0 flex list-none flex-col p-0">
            {events.map((e, i) => {
              const current = i === events.length - 1;
              return (
                <li
                  key={e.id}
                  aria-current={current ? "step" : undefined}
                  data-status={e.status}
                  className="relative flex gap-3 pb-5 last:pb-0"
                >
                  {!current ? (
                    <span
                      aria-hidden="true"
                      className="absolute top-7 -bottom-0 left-[11px] w-0.5 bg-success-strong"
                    />
                  ) : null}
                  <span
                    aria-hidden="true"
                    className={cn(
                      "relative z-[1] flex size-6 shrink-0 items-center justify-center rounded-pill border-2",
                      current
                        ? "border-brand-orange bg-surface-raised"
                        : "border-success-strong bg-success-strong text-on-brand",
                    )}
                  >
                    {current ? (
                      <span className="size-2 rounded-pill bg-brand-orange" />
                    ) : (
                      <Check size={12} strokeWidth={3} />
                    )}
                  </span>
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="t-body-strong text-ink">
                        {shipmentStatusLabel(e.status)}
                        {e.location ? <span className="font-normal"> — {e.location}</span> : null}
                      </p>
                      {current ? (
                        <span className="t-mono-caps rounded-sm bg-slate-teal-100 px-1.5 text-slate-teal-700 uppercase">
                          Current
                        </span>
                      ) : null}
                    </div>
                    <p className="t-small text-ink-muted">
                      <time dateTime={e.occurredAt}>
                        {formatMessageTime(e.occurredAt, timeZone)}
                      </time>
                      {e.author || e.source ? (
                        <>
                          <span aria-hidden="true"> · </span>
                          <span className="sr-only">, recorded by </span>
                          {e.author ?? SOURCE_TEXT[e.source!]}
                        </>
                      ) : null}
                    </p>
                    {e.note ? (
                      <p className="t-body mt-1 text-ink whitespace-pre-line [overflow-wrap:anywhere]">
                        <span className="sr-only">Note: </span>
                        {e.note}
                      </p>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </div>
      {note ? (
        <p className="t-small flex items-start gap-2 text-ink-muted">
          <Info aria-hidden="true" size={14} className="mt-0.5 shrink-0" />
          <span>{note}</span>
        </p>
      ) : null}
    </section>
  );
}

function Fact({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0", className)}>
      <dt className="t-small text-ink-muted">{label}</dt>
      <dd className="t-body m-0 text-ink [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

function NotSet({ children }: { children: ReactNode }) {
  return <span className="text-ink-muted italic">{children}</span>;
}

/** "New tracking event: In Transit" for events appended after the first render (oldest-first list). */
function useNewEvents(events: readonly TrackerEvent[], timeZone: string): string {
  const seen = useRef<Set<string> | null>(null);
  const [text, setText] = useState("");
  useEffect(() => {
    if (seen.current === null) {
      seen.current = new Set(events.map((e) => e.id));
      return;
    }
    const fresh = events.filter((e) => !seen.current!.has(e.id));
    for (const e of fresh) seen.current.add(e.id);
    const last = fresh.at(-1);
    if (last)
      setText(
        `New tracking event: ${shipmentStatusLabel(last.status)}, ${formatMessageTime(last.occurredAt, timeZone)}`,
      );
  }, [events, timeZone]);
  return text;
}
