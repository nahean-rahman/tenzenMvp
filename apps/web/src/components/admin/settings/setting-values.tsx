// Labels and read-only display of the SET-01 values (06 §14; M5 scope §9 D12). The server owns every value: fixed
// business-rule values come from the code constants the engines enforce, so this module only formats them.
import type { ReactNode } from "react";
import { formatDate } from "@tenzen/shared";
import { countryName } from "@tenzen/ui";

export interface SettingMeta {
  label: string;
  hint?: string;
}

export const SETTING_META: Record<string, SettingMeta> = {
  "system.maintenance": {
    label: "Maintenance mode",
    hint: "Shows the maintenance page to visitors and pauses sign-ins outside staff (BR-ADM-01).",
  },
  "system.localization": { label: "Language and formats" },
  "system.upload_limits": { label: "File size limits", hint: "Largest file per upload purpose." },
  "system.rate_limits": { label: "Rate limits", hint: "Requests per client per window." },
  "security.staff_2fa_required": { label: "Staff two-factor sign-in" },
  "security.staff_idle_timeout_minutes": { label: "Staff session timeout" },
  "security.password_policy": { label: "Password policy" },
  "security.admin_ip_allowlist": {
    label: "Admin IP allowlist",
    hint: "One IP address or CIDR range per line. Empty means every address may sign in.",
  },
  "marketplace.currencies": { label: "Currencies" },
  "marketplace.default_currency": { label: "Default currency" },
  "marketplace.supported_countries": {
    label: "Supported countries",
    hint: "Two-letter ISO country codes, one per line or comma separated. Empty means every country.",
  },
  "fees.platform_fee_percent": {
    label: "Platform fee",
    hint: "0 % in V1. Applies to settlements created after the change; changes are audit-logged.",
  },
  "finance.second_approval_threshold_usd": { label: "Settlement second approval above" },
  "orders.auto_cancel_days": { label: "Unaccepted order auto-cancel", hint: "Days before an order nobody accepted is cancelled." },
  "orders.auto_confirm_days": { label: "Delivered order auto-confirm", hint: "Days after delivery before the order confirms itself." },
  "orders.clearance_days": { label: "Clearance eligible after confirmation", hint: "Days after confirmation before payment can clear." },
};

export const settingLabel = (key: string) => SETTING_META[key]?.label ?? key;

const CURRENCY_NAME: Record<string, string> = { USD: "US Dollar", BDT: "Bangladeshi Taka" };
// Acronyms keep their capitals ("RFQ attachment", "KB image", "CSV import"; UX-8).
const ACRONYMS = new Set(["rfq", "kb", "csv", "pdf", "id", "api", "ip", "otp", "fx", "sla", "xlsx"]);
const PURPOSE_LABEL = (p: string) =>
  p
    .split("_")
    .map((w, i) =>
      ACRONYMS.has(w.toLowerCase()) ? w.toUpperCase() : i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w,
    )
    .join(" ");
const mb = (bytes: number) => `${Math.round((bytes / (1024 * 1024)) * 10) / 10} MB`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

type Json = unknown;
const isRecord = (v: Json): v is Record<string, Json> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Read-only rendering of one setting value. */
export function SettingValueView({ k, value }: { k: string; value: Json }): ReactNode {
  switch (k) {
    case "system.maintenance": {
      const v = isRecord(value) ? value : {};
      if (v.enabled !== true) return "Off";
      const until = typeof v.until === "string" ? ` until ${formatDate(v.until)}` : "";
      return `On${until}${typeof v.message === "string" && v.message ? `: “${v.message}”` : ""}`;
    }
    case "system.localization": {
      const v = isRecord(value) ? value : {};
      const langs = Array.isArray(v.languages) ? v.languages.map(String) : ["en"];
      const names = langs.map((l) => (l === "en" ? "English" : l)).join(", ");
      return `${langs.length === 1 ? `${names} only` : names} · dates as ${formatDate(new Date(Date.UTC(2026, 10, 24)))}`;
    }
    case "system.upload_limits": {
      const rows = Array.isArray(value) ? value.filter(isRecord) : [];
      if (!rows.length) return "—";
      return (
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {rows.map((r) => (
            <li key={String(r.purpose)} className="t-small">
              <span className="text-ink">{PURPOSE_LABEL(String(r.purpose))}</span>
              <span className="text-ink-muted"> · up to {mb(Number(r.maxBytes))}</span>
            </li>
          ))}
        </ul>
      );
    }
    case "system.rate_limits": {
      const v = isRecord(value) ? value : {};
      return (
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {Object.entries(v).map(([cls, r]) => {
            const rr = isRecord(r) ? r : {};
            const win = Number(rr.windowSec);
            return (
              <li key={cls} className="t-small">
                <span className="text-ink">{PURPOSE_LABEL(cls)}</span>
                <span className="text-ink-muted">
                  {" "}
                  · {Number(rr.max).toLocaleString("en-US")} per {win >= 3600 ? plural(win / 3600, "hour") : plural(win / 60, "minute")}
                </span>
              </li>
            );
          })}
        </ul>
      );
    }
    case "security.staff_2fa_required":
      return value === true ? "Mandatory" : "Optional";
    case "security.staff_idle_timeout_minutes":
      return typeof value === "number" ? `${plural(value, "minute")} without activity` : "—";
    case "security.password_policy": {
      const v = isRecord(value) ? value : {};
      return `At least ${Number(v.minLength)} characters · sign-in codes expire after ${plural(Number(v.otpExpiryMinutes), "minute")}`;
    }
    case "security.admin_ip_allowlist":
      return Array.isArray(value) && value.length ? value.join(", ") : "Any IP address (no allowlist)";
    case "marketplace.currencies":
      return Array.isArray(value) ? value.map((c) => `${CURRENCY_NAME[String(c)] ?? c} (${c})`).join(", ") : "—";
    case "marketplace.default_currency":
      return typeof value === "string" ? `${CURRENCY_NAME[value] ?? value} (${value})` : "—";
    case "marketplace.supported_countries":
      return Array.isArray(value) && value.length
        ? value.map((c) => countryName(String(c)) ?? String(c)).join(", ")
        : "All countries";
    case "fees.platform_fee_percent":
      return typeof value === "number" ? `${value}%` : "—";
    case "finance.second_approval_threshold_usd":
      return typeof value === "number" ? `$${value.toLocaleString("en-US")}` : "—";
    case "orders.auto_cancel_days":
    case "orders.auto_confirm_days":
    case "orders.clearance_days":
      return typeof value === "number" ? plural(value, "day") : "—";
    default:
      return typeof value === "string" || typeof value === "number" || typeof value === "boolean"
        ? String(value)
        : JSON.stringify(value);
  }
}

/**
 * The source as staff should read it (UX-8): approved business rules by ID (BR-…); internal blocker / decision log and
 * API document references (B-…, D-…, API_REFERENCE) in words.
 */
export function publicSource(source: string): string {
  const parts = source.split(",").map((p) => p.trim());
  const rules = parts.filter((p) => /^BR-[A-Z]+-\d+/.test(p));
  if (rules.length) return `Business rule ${rules.join(", ")}`;
  if (parts.some((p) => /^D-\d+/.test(p))) return "V1 scope ruling";
  if (parts.some((p) => /\bB-\d+/.test(p))) return "Proposed default, pending approval";
  return "Platform default";
}

/** Where a fixed value comes from, in words ("Fixed · Business rule BR-ADM-01"). */
export function sourceText(source: string, flag: string | null | undefined, editable: boolean): string {
  const from = publicSource(source);
  if (editable) return flag ? `Editable (${flag} on) · ${from}` : `Editable · ${from}`;
  if (flag) return `Fixed until ${flag} is approved · ${from}`;
  return `Fixed · ${from}`;
}
