"use client";
// Pieces shared by the WF-067 lists and details: the Inquiries / RFQs / Quotations switch, signal badges, party lines.
import Link from "next/link";
import { Badge, cn, countryName } from "@tenzen/ui";
import type { TradeBuyerRef, TradeSignal } from "./api";
import { KIND_TITLE, LIST_HREF, SIGNAL_LABEL, SIGNAL_TONE, type TradeKind } from "./labels";

/** The DS focus ring (packages/ui ui-classes `focusRing`, not exported). */
const focusRing =
  "focus-visible:outline-2 focus-visible:outline-transparent focus-visible:shadow-focus focus-visible:outline-offset-0";

/** Page heading of the three monitoring lists (spec 06 §8; WF-067 subtitle). */
export const MONITORING_TITLE = "Inquiry, RFQ & Quotation Monitoring";
export const MONITORING_SUBTITLE = "Watch RFQ health and act on spam or policy issues.";

/** The three lists as link tabs (WF-067 draws RFQs · Quotations; 06 §8 adds Inquiries). */
export function TradeTabs({ current }: { current: TradeKind }) {
  return (
    <nav aria-label="Trade records" data-testid="trade-tabs">
      <ul className="flex gap-6 overflow-x-auto border-b border-line">
        {(["inquiry", "rfq", "quotation"] as const).map((k) => (
          <li key={k}>
            <Link
              href={LIST_HREF[k]}
              aria-current={k === current ? "page" : undefined}
              className={cn(
                "t-body-strong -mb-px inline-flex min-h-10 items-center border-b-2 px-1 whitespace-nowrap max-md:min-h-11",
                k === current
                  ? "border-brand-orange text-ink"
                  : "border-transparent text-ink-muted hover:text-ink",
                focusRing,
              )}
            >
              {KIND_TITLE[k]}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Signal badges of one row (06 §8). `flagCount` adds the number of open flags to "Flagged". */
export function SignalBadges({ signals, flagCount }: { signals: readonly TradeSignal[]; flagCount: number }) {
  if (!signals.length) return <span className="text-ink-muted">—</span>;
  return (
    <span className="flex flex-wrap gap-1" data-testid="trade-signals">
      {signals.map((s) => (
        <Badge key={s} tone={SIGNAL_TONE[s]} data-signal={s}>
          {s === "flagged" && flagCount > 1 ? `${SIGNAL_LABEL[s]} ×${flagCount}` : SIGNAL_LABEL[s]}
        </Badge>
      ))}
    </span>
  );
}

/** "Hamburg Home GmbH · Germany" */
export function buyerLine(b: TradeBuyerRef): string {
  const c = countryName(b.country);
  return c ? `${b.companyName} · ${c}` : b.companyName;
}
