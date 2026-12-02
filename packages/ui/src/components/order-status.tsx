import { Flag } from "lucide-react";
import { cn } from "../cn";
import { EFFECTIVE_CANCELLED_LABEL } from "../lib/orders";
import { Badge, StatusBadge, type StatusBadgeProps } from "./badge";

type DomainBadgeProps = Omit<StatusBadgeProps, "domain">;

export interface OrderStatusBadgeProps extends DomainBadgeProps {
  /**
   * `effectiveStatus` from the API (CTO D12): `cancelled` while a Pending Supplier Acceptance order is past its
   * deadline and CRON-04 has not run yet. The badge then reads "Cancelled — not accepted in time".
   */
  effectiveStatus?: string | null;
  /** `hasOpenDispute` (BR-ORD-02): adds the Disputed chip. Disputed is a flag, never a status. */
  hasOpenDispute?: boolean;
}

/**
 * Order status (spec 08 §B names) with the D12 effective-cancel text and the Disputed chip. Text plus tone, never
 * colour alone.
 */
export function OrderStatusBadge({
  status,
  effectiveStatus,
  hasOpenDispute,
  className,
  ...rest
}: OrderStatusBadgeProps) {
  const lateCancel = effectiveStatus === "cancelled" && status !== "cancelled";
  const badge = lateCancel ? (
    <Badge
      tone="neutral"
      dot
      data-domain="order"
      data-status="cancelled"
      data-effective=""
      {...rest}
      className={hasOpenDispute ? undefined : className}
    >
      {EFFECTIVE_CANCELLED_LABEL}
    </Badge>
  ) : (
    <StatusBadge
      domain="order"
      status={status}
      {...rest}
      {...(hasOpenDispute ? {} : className ? { className } : {})}
    />
  );
  if (!hasOpenDispute) return badge;
  return (
    <span className={cn("inline-flex flex-wrap items-center gap-1.5", className)}>
      {badge}
      <DisputedChip />
    </span>
  );
}

/** Shipment status (spec 08 §H). */
export const ShipmentStatusBadge = (p: DomainBadgeProps) => (
  <StatusBadge domain="shipment" {...p} />
);

export interface PaymentStatusBadgeProps extends Omit<DomainBadgeProps, "status"> {
  /** PaymentStatus, or null before the supplier accepts (no tracking record yet, CTO D1). */
  status: string | null | undefined;
}

/** Payment tracking status (spec 08 §I; D-24 tracking only). Null shows "—" with "No payment record yet". */
export function PaymentStatusBadge({ status, className, ...rest }: PaymentStatusBadgeProps) {
  if (!status)
    return (
      <span className={cn("t-small text-ink-muted", className)} data-domain="payment">
        <span aria-hidden="true">—</span>
        <span className="sr-only">No payment record yet</span>
      </span>
    );
  return (
    <StatusBadge domain="payment" status={status} {...rest} {...(className ? { className } : {})} />
  );
}

/** "Disputed" chip (BR-ORD-02, `hasOpenDispute`). A flag next to the status, never a status itself. */
export function DisputedChip({ className }: { className?: string }) {
  return (
    <Badge tone="error" icon={<Flag size={12} />} data-signal="disputed" className={className}>
      Disputed
    </Badge>
  );
}
