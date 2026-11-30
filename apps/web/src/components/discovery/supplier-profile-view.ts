// CATL-06 profile DTO → WF-009 view data. Pure functions (server and browser), unit-tested in
// supplier-profile-view.test.ts. Labels only: visibility, contact rules and flags are decided by the service.
import {
  VERIFICATION_LEVEL_LABELS,
  exportMarketLabel,
  type VerificationLevelValue,
} from "@tenzen/shared";
import type { TimelineEntry } from "@tenzen/ui";
import { companyTypeLabel } from "./catalog-view";

const ANNUAL_EXPORT_LABELS: Record<string, string> = {
  "<100k": "Under US$100k",
  "100k-500k": "US$100k – 500k",
  "500k-1m": "US$500k – 1M",
  "1m-5m": "US$1M – 5M",
  "5m-20m": "US$5M – 20M",
  ">20m": "Over US$20M",
};
export const annualExportLabel = (v: string | null | undefined) =>
  v ? (ANNUAL_EXPORT_LABELS[v] ?? v) : null;

const levelLabel = (v: string | null) =>
  v && v in VERIFICATION_LEVEL_LABELS
    ? VERIFICATION_LEVEL_LABELS[v as VerificationLevelValue]
    : null;

/** Verification timeline (decided cases only, spec 04 §5) as StatusTimeline entries, oldest first; the last is current. */
export function timelineEntries(
  events: readonly {
    at: string;
    event: "submitted" | "approved" | "level_changed";
    level: string | null;
  }[],
): TimelineEntry[] {
  return events.map((e, i) => {
    const level = levelLabel(e.level);
    const action =
      e.event === "submitted"
        ? "Documents submitted for verification"
        : e.event === "level_changed"
          ? `Level changed to ${level ?? "a new level"}`
          : `Verified${level ? ` as ${level}` : ""}`;
    return {
      id: `${e.at}-${i}`,
      action,
      actor: e.event === "submitted" ? "Supplier" : "Tenzen verification team",
      at: e.at,
      ...(i === events.length - 1 ? { current: true } : {}),
    };
  });
}

export interface ProfileFactsInput {
  establishedYear: number | null;
  yearsInBusiness: number | null;
  employeeRange: string | null;
  annualExportRange: string | null;
  exportMarkets: readonly string[];
  mainProducts?: readonly string[] | null;
  factory: { factoryAreaSqft: number | null };
  companyType: string | null;
}

/** spec 04 §5 Overview key facts; facts without data are left out (never invented). */
export function keyFacts(p: ProfileFactsInput): { label: string; value: string }[] {
  const out: { label: string; value: string }[] = [];
  const type = companyTypeLabel(p.companyType);
  if (type) out.push({ label: "Business type", value: type });
  if (p.establishedYear) {
    out.push({
      label: "Established",
      value: p.yearsInBusiness
        ? `${p.establishedYear} (${p.yearsInBusiness} yrs)`
        : String(p.establishedYear),
    });
  }
  if (p.employeeRange) out.push({ label: "Employees", value: p.employeeRange });
  if (p.factory.factoryAreaSqft) {
    out.push({
      label: "Factory area",
      value: `${p.factory.factoryAreaSqft.toLocaleString("en-US")} sq ft`,
    });
  }
  const exports = annualExportLabel(p.annualExportRange);
  if (exports) out.push({ label: "Annual export value", value: exports });
  if (p.exportMarkets.length) {
    out.push({ label: "Main markets", value: p.exportMarkets.map(exportMarketLabel).join(", ") });
  }
  if (p.mainProducts?.length)
    out.push({ label: "Main products", value: p.mainProducts.join(", ") });
  return out;
}

/** "Khulna, Bangladesh" from area / district / division (most specific two). */
export function profileLocation(p: {
  area: string | null;
  district: string | null;
  division: string | null;
}) {
  const place = [p.area, p.district ?? p.division].filter(
    (x): x is string => !!x && x.trim() !== "",
  );
  const unique = [...new Set(place)];
  return unique.length ? `${unique.join(", ")}, Bangladesh` : "Bangladesh";
}

export const CERT_STATUS_LABEL = {
  valid: "Valid",
  expiring: "Expiring soon",
  expired: "Expired",
} as const;
export const CERT_STATUS_TONE = {
  valid: "success",
  expiring: "warning",
  expired: "error",
} as const;

export const DOCUMENT_KIND_LABEL: Record<string, string> = {
  catalog: "Catalogue",
  brochure: "Brochure",
};

/** The profile tabs (spec 04 §5), in order; `?tab=` selects one, anything else is Overview. */
export const PROFILE_TABS = [
  "overview",
  "products",
  "factory",
  "certifications",
  "documents",
  "photos",
] as const;
export type ProfileTab = (typeof PROFILE_TABS)[number];
export const profileTabOf = (v: string | string[] | undefined): ProfileTab =>
  typeof v === "string" && (PROFILE_TABS as readonly string[]).includes(v)
    ? (v as ProfileTab)
    : "overview";

/** `slug-SUP-1234` → its parts; null when the segment does not end in a SUP- id (404). The id is authoritative. */
export function parseSupplierSlugId(segment: string): { slug: string; id: string } | null {
  let s: string;
  try {
    s = decodeURIComponent(segment);
  } catch {
    return null;
  }
  // SEO-13: the prefix in any case, returned upper-case; the page answers 308 to the canonical spelling.
  const m = /^(?:(.*)-)?(SUP-[0-9]{4,8})$/i.exec(s);
  if (!m) return null;
  return { slug: m[1] ?? "", id: m[2]!.toUpperCase() };
}
