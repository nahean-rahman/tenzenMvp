import {
  CircleAlert,
  CirclePause,
  Clock,
  Flag,
  FileWarning,
  PackageX,
  SearchX,
  ShieldAlert,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { ORDER_SIGNALS, type OrderSignal, type SignalTone } from "../lib/orders";
import { Badge, type BadgeTone } from "./badge";

const ICON: Partial<Record<OrderSignal, LucideIcon>> = {
  disputed: Flag,
  on_hold: CirclePause,
  flagged: Flag,
  supplier_suspended: ShieldAlert,
  shipment_delayed: Clock,
  missing_tracking: SearchX,
  shipment_exception: PackageX,
  document_missing: FileWarning,
};

const TONE: Record<SignalTone, BadgeTone> = {
  info: "info",
  warning: "warning",
  error: "error",
  neutral: "neutral",
};

export interface ExceptionChipProps {
  /** OrderSignal (CTO D3): Delayed, Missing Tracking, Exception, Disputed, On Hold, Flagged, … */
  signal: OrderSignal;
  /** Extra text after the label: "Port congestion", "new ETA 12 Dec 2026", "Customs hold". */
  detail?: ReactNode;
  className?: string;
}

/**
 * Shipment and order exception flag (BR-SHP-02: Delayed / Missing Tracking / Exception; 06 §9 order flags; Disputed).
 * Always a word plus icon; tone only supports it. Use in lists (WF-051, WF-068, WF-070) and detail headers.
 */
export function ExceptionChip({ signal, detail, className }: ExceptionChipProps) {
  const def = ORDER_SIGNALS[signal];
  const Icon = ICON[signal] ?? CircleAlert;
  return (
    <Badge
      tone={TONE[def.tone]}
      icon={<Icon size={12} />}
      data-signal={signal}
      className={detail ? `whitespace-normal ${className ?? ""}` : className}
    >
      {def.label}
      {detail ? (
        <>
          <span aria-hidden="true">·</span>
          <span className="font-normal">{detail}</span>
        </>
      ) : null}
    </Badge>
  );
}
