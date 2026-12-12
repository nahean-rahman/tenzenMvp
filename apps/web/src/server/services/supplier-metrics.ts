// CRON-11 supplier metrics (BR-ADM-08, B-23, approved D-31; FF_SUPPLIER_METRICS, 404 while off). Pure function of the
// clock it is given (`at`): every window ends at `at` and anything stamped after `at` has not happened yet, so tests
// drive it with any date. One SQL statement computes the three figures for every non-deleted supplier and writes only
// the rows whose stored values change (idempotent: a second run at the same clock changes nothing).
//
// Formulas (B-23 approved default, exactly):
//   response_rate      = % of the supplier's inquiries created in the last 90 days whose first supplier reply
//                        (`inquiries.first_replied_at`, the first non-internal supplier-side message) came ≤ 24 h after
//                        the inquiry. An unanswered inquiry counts against the rate only once its 24 h have passed;
//                        a younger unanswered one is not counted yet (it can still be answered in time).
//   avg_response_hours = median hours from inquiry to first supplier reply over the replied inquiries of the same
//                        90 days (the column keeps its 09 name; the value is the median, 1 decimal).
//   on_time_rate       = % of the supplier's orders delivered (`orders.delivered_at`) in the last 12 months on or
//                        before the ETA set at shipment: per shipment the ETA in force when the order became Shipped
//                        (the `before.eta` of the first ETA change after `orders.shipped_at` in the shipment's audit
//                        trail, else the stored `shipments.eta`, since delays are recorded in `new_eta` and never move
//                        it); per order the latest of its shipments' ETAs. "On or before" = delivered before the end of
//                        the ETA day (UTC). Orders whose shipments carry no ETA are not counted.
// A figure with nothing to count (no inquiry due, no reply, no delivered order with an ETA) is NULL: the UI shows "—".
// Percentages are 0–100 with 2 decimals (`Decimal(5,2)`), hours 1 decimal (`Decimal(6,1)`, capped at 99999.9).
//
// One audit row `supplier_metrics.computed` (system actor; metadata `{ processed, updated }`) per run that changed at
// least one supplier. The public cards read the columns only while FF_SUPPLIER_METRICS is on (catalog/cards.ts).
import { SYSTEM_ACTOR, audit } from "../audit";
import { db } from "../db";
import type { CronResult } from "./document-expiry";

export const SUPPLIER_METRICS_JOB = "supplier-metrics";
/** Inquiry window for the response figures (days). */
export const RESPONSE_WINDOW_DAYS = 90;
/** A first reply within this many hours counts as "responded" (B-23). */
export const RESPONSE_WITHIN_HOURS = 24;
/** Delivery window for the on-time figure (months). */
export const ON_TIME_WINDOW_MONTHS = 12;

interface Row {
  id: string;
  public_id: string;
}

export async function runSupplierMetrics(at: Date): Promise<CronResult> {
  const processed = await db().supplierCompany.count({ where: { deletedAt: null } });
  const changed = await db().$queryRaw<Row[]>`
    WITH inq AS (
      SELECT i.supplier_id,
        count(*) FILTER (
          WHERE (i.first_replied_at IS NOT NULL AND i.first_replied_at <= ${at}::timestamptz)
             OR i.created_at <= ${at}::timestamptz - make_interval(hours => ${RESPONSE_WITHIN_HOURS})
        ) AS due,
        count(*) FILTER (
          WHERE i.first_replied_at IS NOT NULL AND i.first_replied_at <= ${at}::timestamptz
            AND i.first_replied_at - i.created_at <= make_interval(hours => ${RESPONSE_WITHIN_HOURS})
        ) AS fast,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (i.first_replied_at - i.created_at)) / 3600.0)
          FILTER (WHERE i.first_replied_at IS NOT NULL AND i.first_replied_at <= ${at}::timestamptz) AS median_h
      FROM inquiries i
      WHERE i.deleted_at IS NULL
        AND i.created_at > ${at}::timestamptz - make_interval(days => ${RESPONSE_WINDOW_DAYS})
        AND i.created_at <= ${at}::timestamptz
      GROUP BY i.supplier_id
    ),
    ship_eta AS (
      SELECT s.order_id,
        max(CASE WHEN ch.id IS NOT NULL THEN NULLIF(ch.before->>'eta', '')::date ELSE s.eta END) AS eta
      FROM shipments s
      JOIN orders o ON o.id = s.order_id
      LEFT JOIN LATERAL (
        SELECT a.id, a.before FROM audit_logs a
        WHERE a.entity_type = 'Shipment' AND a.entity_id = s.id AND a.action IN ('shipment.updated', 'shipment.tracking_added')
          AND jsonb_exists(a.before, 'eta') AND o.shipped_at IS NOT NULL AND a.created_at > o.shipped_at
        ORDER BY a.created_at, a.id
        LIMIT 1
      ) ch ON TRUE
      WHERE o.delivered_at > ${at}::timestamptz - make_interval(months => ${ON_TIME_WINDOW_MONTHS})
        AND o.delivered_at <= ${at}::timestamptz
      GROUP BY s.order_id
    ),
    ord AS (
      SELECT o.supplier_id,
        count(*) AS delivered,
        count(*) FILTER (WHERE o.delivered_at < ((se.eta + 1)::timestamp AT TIME ZONE 'UTC')) AS on_time
      FROM orders o JOIN ship_eta se ON se.order_id = o.id
      WHERE se.eta IS NOT NULL AND o.deleted_at IS NULL
      GROUP BY o.supplier_id
    ),
    calc AS (
      SELECT sc.id,
        CASE WHEN inq.due > 0 THEN round(100.0 * inq.fast / inq.due, 2) END AS response_rate,
        CASE WHEN inq.median_h IS NOT NULL THEN LEAST(round(inq.median_h::numeric, 1), 99999.9) END AS avg_response_hours,
        CASE WHEN ord.delivered > 0 THEN round(100.0 * ord.on_time / ord.delivered, 2) END AS on_time_rate
      FROM supplier_companies sc
      LEFT JOIN inq ON inq.supplier_id = sc.id
      LEFT JOIN ord ON ord.supplier_id = sc.id
      WHERE sc.deleted_at IS NULL
    )
    UPDATE supplier_companies sc
    SET response_rate = calc.response_rate, avg_response_hours = calc.avg_response_hours, on_time_rate = calc.on_time_rate
    FROM calc
    WHERE sc.id = calc.id
      AND (sc.response_rate IS DISTINCT FROM calc.response_rate
        OR sc.avg_response_hours IS DISTINCT FROM calc.avg_response_hours
        OR sc.on_time_rate IS DISTINCT FROM calc.on_time_rate)
    RETURNING sc.id::text AS id, sc.public_id`;

  if (changed.length > 0) {
    await audit(db(), {
      actor: SYSTEM_ACTOR,
      action: "supplier_metrics.computed",
      entityType: "SupplierCompany",
      metadata: { processed, updated: changed.length, at: at.toISOString() },
    });
  }
  return {
    job: SUPPLIER_METRICS_JOB,
    ranAt: at.toISOString(),
    processed,
    affected: changed.length,
    affectedIds: changed.map((r) => r.public_id).sort(),
  };
}
