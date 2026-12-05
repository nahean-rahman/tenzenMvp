// Route values of the dispute screens, shared by the server pages and the client screens (a "use client" module
// cannot hand plain values to a server component). T5-16.
import { DISPUTE_STATUSES, type DisputeStatus } from "@tenzen/shared";

/** `/admin/disputes?view=board` (WF-106) or the list (WF-072); D-13 one implementation. */
export type DisputeListView = "list" | "board";
/** Status tab of the list: one status, the three active ones, or everything. */
export type DisputeStatusTab = "all" | "active" | DisputeStatus;
export const DISPUTE_STATUS_TABS: readonly DisputeStatusTab[] = [
  "all",
  "active",
  ...DISPUTE_STATUSES,
];
export const ACTIVE_DISPUTE_STATUSES: readonly DisputeStatus[] = [
  "open",
  "investigating",
  "waiting_info",
];

/** `/admin/disputes/:id?tab=` — WF-073 / WF-107 case, WF-108 mediation, WF-109 resolution. */
export type DisputeTab = "case" | "mediation" | "resolution";
export const DISPUTE_TABS: readonly DisputeTab[] = ["case", "mediation", "resolution"];

export const disputeHref = (id: string, tab?: DisputeTab) =>
  `/admin/disputes/${encodeURIComponent(id)}${tab && tab !== "case" ? `?tab=${tab}` : ""}`;

/**
 * UX-10 (M5 UX review 10): Support agents open the dispute list from the Support sidebar (scope §9 D8), which lands
 * them in the Admin console. For staff whose home is the Support console (no Admin dashboard), the dispute pages'
 * breadcrumb starts at "Support console" so the way back is visible.
 */
export function fromSupport(caps: { "admin.dashboard.view": boolean; "console.support.access": boolean }): boolean {
  return !caps["admin.dashboard.view"] && caps["console.support.access"];
}
