// BR-AUTH-16: a guest who triggers a gated action signs in and comes back to the same page with the action resumed.
// The pending action travels in the `next` URL as `?resume=<action>.<ID>[.<ID>]` (public IDs only, never free text),
// e.g. `resume=inquiry.SUP-1001.PRD-5201` or `resume=save.PRD-5201`. Pure helpers, used by server and client.
import { parsePublicId } from "@tenzen/shared";

export const RESUME_PARAM = "resume";

export type ResumeAction =
  | { action: "inquiry"; supplierId: string; productId: string | null; quote: boolean }
  | { action: "save"; itemId: string };

const isId = (v: string | undefined, prefix: "SUP" | "PRD") =>
  !!v && parsePublicId(v)?.prefix === prefix;

/** Encodes an action as the `resume` value. */
export function encodeResume(a: ResumeAction): string {
  if (a.action === "save") return `save.${a.itemId}`;
  return [a.quote ? "quote" : "inquiry", a.supplierId, ...(a.productId ? [a.productId] : [])].join(
    ".",
  );
}

/** Decodes a `resume` value; anything malformed is ignored (null). */
export function parseResume(raw: string | null | undefined): ResumeAction | null {
  if (!raw || raw.length > 64) return null;
  const [kind, a, b, ...rest] = raw.split(".");
  if (rest.length) return null;
  if (kind === "save") {
    if (b !== undefined || !a || !(isId(a, "PRD") || isId(a, "SUP"))) return null;
    return { action: "save", itemId: a };
  }
  if (kind === "inquiry" || kind === "quote") {
    if (!isId(a, "SUP")) return null;
    if (b !== undefined && !isId(b, "PRD")) return null;
    return { action: "inquiry", supplierId: a!, productId: b ?? null, quote: kind === "quote" };
  }
  return null;
}

/**
 * The `next` path for the sign-in link: the current path and query with `resume` set (any older `resume` replaced).
 * `search` is `location.search` (with or without `?`).
 */
export function resumeNext(pathname: string, search: string, a: ResumeAction): string {
  const q = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  q.delete(RESUME_PARAM);
  q.set(RESUME_PARAM, encodeResume(a));
  return `${pathname}?${q.toString()}`;
}

/** The same URL without the `resume` parameter (after the action resumed, so a reload does not repeat it). */
export function withoutResume(pathname: string, search: string, hash = ""): string {
  const q = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  q.delete(RESUME_PARAM);
  const s = q.toString();
  return `${pathname}${s ? `?${s}` : ""}${hash}`;
}

/** `/auth/sign-in?next=…` for a resumable action. */
export function signInForResume(pathname: string, search: string, a: ResumeAction): string {
  return `/auth/sign-in?${new URLSearchParams({ next: resumeNext(pathname, search, a) }).toString()}`;
}
