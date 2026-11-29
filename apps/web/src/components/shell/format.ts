/** "2 mins ago" style relative time for notification rows. `now` is injectable for tests. */
export function timeAgo(iso: string, now: Date = new Date()): string {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "";
  const s = Math.max(0, Math.round((now.getTime() - t) / 1000));
  if (s < 60) return "Just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min${m === 1 ? "" : "s"} ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} hour${h === 1 ? "" : "s"} ago`;
  const d = Math.floor(h / 24);
  if (d === 1) return "Yesterday";
  if (d < 7) return `${d} days ago`;
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  })
    .format(new Date(t))
    .replace(/^0/, "");
}

/** Only same-site relative paths may be followed from API data (never `//host` or schemes). */
export function safeInternalPath(link: string, fallback = "/"): string {
  return /^\/(?!\/)/.test(link) ? link : fallback;
}

/** "02:00 BST, 30 Nov 2026" style deadline for the maintenance page (UTC, spec date format). */
export function formatUntil(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const date = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(d);
  const time = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: "UTC",
  }).format(d);
  return `${time} UTC, ${date}`;
}

/**
 * WF-123 / spec 10 error reference: `ERR-` plus the first six characters of Next's error digest, upper-cased
 * (e.g. digest "2093445127" -> "ERR-209344"). The digest is in the server log next to the error, so support can
 * find it by that prefix. Null when there is no usable digest.
 */
export function errorRef(digest: string | null | undefined): string | null {
  const clean = (digest ?? "")
    .replace(/[^a-z0-9]/gi, "")
    .slice(0, 6)
    .toUpperCase();
  return clean ? `ERR-${clean}` : null;
}

/** Static wording for the dialog description, fixed when the dialog opens (A11Y-09: no ticking text in the name). */
export function describeLeft(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  if (s >= 90) return `about ${Math.round(s / 60)} minutes`;
  if (s >= 60) return "about 1 minute";
  return `${s} second${s === 1 ? "" : "s"}`;
}
