// Shared failure shape and copy for the browser API clients (supplier, buyer, inquiry, orders). Kept apart from the
// large per-portal clients so the public islands (send inquiry, "Request order") stay small (perf M4 P1). Pure: no
// React, no fetch.

export interface FieldIssue {
  path: string;
  message: string;
  code?: string;
}

export interface ApiFailure {
  ok: false;
  /** 0 = network failure. */
  status: number;
  code: string | null;
  /** `error.details.reason`, e.g. stale_version, locked, missing_permission. */
  reason: string | null;
  message: string | null;
  issues: FieldIssue[];
  requestId: string | null;
  details: Record<string, unknown>;
}

export type ApiResult<T> = { ok: true; data: T } | ApiFailure;

/** Plain-language text for a failure. Never blames the user (spec 10); 5xx carry the reference. */
export function describeFailure(f: ApiFailure, what = "save"): string {
  if (f.status === 0) return "We couldn't reach Tenzen. Check your connection and try again.";
  if (f.status === 401) return "Your session has ended. Sign in again to continue.";
  if (f.status === 429) return "Too many requests in a short time. Wait a moment and try again.";
  if (f.status === 403) {
    if (f.reason === "purpose_not_allowed") {
      return "Uploads for this step aren't available in your current workspace. Switch to your supplier workspace and try again.";
    }
    return "Your role doesn't allow this action. Ask your company Owner for access.";
  }
  if (f.status === 409) {
    if (f.reason === "stale_version")
      return "Someone else changed this record. Reload to see the latest version.";
    if (f.reason === "locked" || f.reason === "case_in_review") {
      return f.message ?? "This is locked while verification is in review.";
    }
    return f.message ?? "This record changed meanwhile. Reload and try again.";
  }
  if (f.status === 413 || (f.status === 422 && f.issues.some((i) => i.code === "too_big"))) {
    return "This file is larger than allowed. Images can be up to 10 MB and PDF documents up to 20 MB.";
  }
  if (f.status === 422) {
    return f.issues[0]?.message ?? f.message ?? "Check the highlighted fields.";
  }
  if (f.status === 503) return `File storage is not available right now. Try again later${ref(f)}.`;
  if (f.status >= 500) return `Something went wrong on our side. Try again in a moment${ref(f)}.`;
  return f.message ?? `We couldn't ${what} that. Try again.`;
}

const ref = (f: ApiFailure) => (f.requestId ? ` (reference ${f.requestId})` : "");

/** Maps server issue paths (e.g. `data.legal.tinBin`) to keys, dropping a prefix. */
export function issuesByPath(issues: readonly FieldIssue[], prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of issues) {
    const p = prefix && i.path.startsWith(prefix) ? i.path.slice(prefix.length) : i.path;
    if (p && !out[p]) out[p] = i.message;
  }
  return out;
}
