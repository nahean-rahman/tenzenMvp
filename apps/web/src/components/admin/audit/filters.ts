// WF-074 audit filter state (URL ⇄ AUD-01 query). Plain module: the server page reads AUDIT_RANGES too.

export const AUDIT_RANGES = ["today", "7d", "30d", "all", "custom"] as const;
export type AuditRange = (typeof AUDIT_RANGES)[number];
export const RANGE_LABEL: Record<AuditRange, string> = {
  today: "Today",
  "7d": "Last 7 days",
  "30d": "Last 30 days",
  all: "All time",
  custom: "Custom range",
};

export interface AuditUrlState {
  actorId: string | null;
  actorName: string | null;
  action: string | null;
  entityType: string | null;
  entityId: string | null;
  range: AuditRange;
  /** YYYY-MM-DD, custom range only. */
  from: string | null;
  to: string | null;
}

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

/** The applied range as ISO date-times for AUD-01 / AUD-03 (local days; presets end now). */
export function rangeBounds(s: Pick<AuditUrlState, "range" | "from" | "to">, at: Date = new Date()): {
  from: string | null;
  to: string | null;
} {
  const day = 86_400_000;
  switch (s.range) {
    case "today":
      return { from: startOfDay(at).toISOString(), to: at.toISOString() };
    case "7d":
      return { from: new Date(startOfDay(at).getTime() - 6 * day).toISOString(), to: at.toISOString() };
    case "30d":
      return { from: new Date(startOfDay(at).getTime() - 29 * day).toISOString(), to: at.toISOString() };
    case "custom": {
      const f = s.from ? new Date(`${s.from}T00:00:00`) : null;
      const t = s.to ? new Date(`${s.to}T23:59:59.999`) : null;
      return {
        from: f && !Number.isNaN(f.getTime()) ? f.toISOString() : null,
        to: t && !Number.isNaN(t.getTime()) ? t.toISOString() : null,
      };
    }
    default:
      return { from: null, to: null };
  }
}

/** Puts `{ masked: true }` at every masked path so JsonDiff shows "Hidden" instead of a blank (BR-FIN-11). */
export function withMaskMarkers(
  blob: Record<string, unknown> | null,
  label: "before" | "after" | "metadata",
  maskedFields: readonly string[],
): Record<string, unknown> | null {
  if (!blob) return blob;
  const paths = maskedFields.filter((p) => p.startsWith(`${label}.`)).map((p) => p.slice(label.length + 1).split("."));
  if (!paths.length) return blob;
  const copy = structuredClone(blob) as Record<string, unknown>;
  for (const path of paths) {
    let node: unknown = copy;
    for (let i = 0; i < path.length - 1; i++) {
      const k = path[i] as string;
      node = node && typeof node === "object" ? (node as Record<string, unknown>)[k] : undefined;
    }
    const last = path[path.length - 1] as string;
    if (node && typeof node === "object") (node as Record<string, unknown>)[last] = { masked: true };
  }
  return copy;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The object reference shown in the list (UX-7): the public ID (ORD-24009) when there is one; an internal UUID is
 * shortened to its first 8 characters (`#3f9a2c1b`, the full ID stays in the detail drawer and the timeline filter).
 */
export function entityRefText(r: { entityPublicId?: string | null; entityId?: string | null }): string {
  if (r.entityPublicId) return r.entityPublicId;
  if (!r.entityId) return "—";
  return UUID_RE.test(r.entityId) ? `#${r.entityId.slice(0, 8)}` : r.entityId;
}
