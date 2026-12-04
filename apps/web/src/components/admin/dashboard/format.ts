// Display helpers for the M5 admin platform screens (WF-058 dashboard, WF-074 audit). Pure: no React.
import { formatDate, roleLabel } from "@tenzen/shared";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** `2026-11` → `Nov` (or `Nov 2026` when the range spans more than one year). */
export function monthLabel(month: string, withYear = false): string {
  const [y, m] = month.split("-");
  const name = MONTHS[Number(m) - 1] ?? month;
  return withYear ? `${name} ${y}` : name;
}

/** True when the months cover more than one calendar year (axis labels then carry the year). */
export const spansYears = (months: readonly string[]) => new Set(months.map((m) => m.slice(0, 4))).size > 1;

/** `24 Nov 2026, 14:31` in the viewer's time zone (product date format + 24-hour time). */
export function dateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${formatDate(d)}, ${hh}:${mm}`;
}

/** Same with seconds, for audit rows (WF-074 "14:31:08"). */
export function dateTimeSeconds(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${dateTime(iso)}:${ss}`;
}

/** `order.status_changed` → `Order status changed`; `custom_role.created` → `Custom role created`. */
export function actionLabel(action: string): string {
  const words = action.replace(/[._]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : action;
}

/** `VerificationCase` → `Verification case`. */
export function entityTypeLabel(type: string): string {
  const words = type.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/_/g, " ").toLowerCase();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : type;
}

/** Whole USD amount for chart axes (minor units → `$12,400`). */
export function usdWhole(minor: number): string {
  return `$${Math.round(minor / 100).toLocaleString("en-US")}`;
}

const PARTY_ROLE: Record<string, string> = {
  owner: "Owner",
  admin: "Admin",
  sales: "Sales",
  finance: "Finance",
  logistics: "Logistics",
  viewer: "Viewer",
  procurement: "Procurement",
  member: "Member",
};

/**
 * Audit `actor_role` as words: `staff:super_admin,finance` → `Super Admin, Finance`; `supplier:sales` →
 * `Supplier · Sales`; `system` → `Automation` (WF-074 role column).
 */
export function actorRoleLabel(role: string | null | undefined): string {
  if (!role) return "—";
  if (role === "system") return "Automation";
  if (role === "user") return "User";
  const [kind, rest = ""] = role.split(":");
  if (kind === "staff") return rest ? rest.split(",").filter(Boolean).map(roleLabel).join(", ") : "Staff";
  if (kind === "buyer" || kind === "supplier") {
    const side = kind === "buyer" ? "Buyer" : "Supplier";
    return rest ? `${side} · ${PARTY_ROLE[rest] ?? rest}` : side;
  }
  return role;
}
