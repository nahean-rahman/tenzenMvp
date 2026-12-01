// SEO-02: which public detail URLs the proxy checks before rendering, so their 404 is server-rendered.
//
// Root cause: React's server renderer has no error boundaries, so a `notFound()` thrown while a page renders escapes to
// the shell. Next then answers 404 with its bare error document (`<html id="__next_error__">`, empty body) and the
// not-found boundary only appears after client JavaScript runs. That happens for every page that calls notFound(), in
// any route group; only unmatched URLs (rendered through the `/_not-found` tree) were server-rendered. So for the
// public detail routes the proxy asks the same visibility checks the page uses (not-found-probe.ts) and, when the page
// would 404, rewrites a document request to an unmatched path: app/not-found.tsx then renders server-side with the
// marketplace header, an h1 and search, status 404, on the original URL. The pages keep their notFound() calls for
// anything the probe does not decide (client navigations, encoded segments, a failed probe).
//
// Pure and dependency-free: the proxy imports it on every request; the database checks load only for a match.

/** Request header naming the 404 body for app/not-found.tsx; set only by the proxy (an incoming one is dropped). */
export const NOT_FOUND_HEADER = "x-tz-not-found";

/** Unmatched internal path the proxy rewrites to, so Next renders app/not-found.tsx with status 404. */
export const NOT_FOUND_REWRITE_PATH = "/__tz-not-found";

export type NotFoundKind = "product" | "supplier" | "page";

export type NotFoundTarget =
  | { family: "product"; segment: string }
  | { family: "supplier"; segment: string }
  | { family: "category"; category: string; sub: string[] }
  | { family: "help"; slug: string }
  | { family: "collection"; slug: string }
  | { family: "legal"; slug: string };

/** `/help/:article` slugs the page accepts before it reads the database (anything else is a 404). */
export const HELP_SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const isHelpSlug = (s: string) => HELP_SLUG.test(s) && s.length <= 160;

/** Static routes that sit beside a dynamic segment (Next serves them first, so they are never probed). */
const STATIC_SIBLINGS: Record<string, readonly string[]> = { legal: ["verification-criteria"] };

/**
 * The detail route a pathname belongs to, or null when the proxy should not probe it. Segments with `%` are left to
 * the page (it decodes them itself), as are paths with empty segments and shapes no route matches (Next already
 * server-renders those 404s).
 */
export function notFoundTarget(pathname: string): NotFoundTarget | null {
  if (pathname.includes("%")) return null;
  const [head, ...rest] = pathname.split("/").slice(1);
  if (!head || rest.length === 0 || rest.some((p) => p === "")) return null;
  if (STATIC_SIBLINGS[head]?.includes(rest[0]!)) return null;
  const one = rest.length === 1 ? rest[0]! : null;
  switch (head) {
    case "p":
      return one ? { family: "product", segment: one } : null;
    case "s":
      return one ? { family: "supplier", segment: one } : null;
    case "c":
      return { family: "category", category: rest[0]!, sub: rest.slice(1) };
    case "help":
      return one ? { family: "help", slug: one } : null;
    case "collections":
      return one ? { family: "collection", slug: one } : null;
    case "legal":
      return one ? { family: "legal", slug: one } : null;
    default:
      return null;
  }
}

/** The 404 body for a family: the product and supplier pages have their own (BR-DISC-04, BR-SUP-02). */
export function notFoundKindOf(target: NotFoundTarget): NotFoundKind {
  if (target.family === "product") return "product";
  if (target.family === "supplier") return "supplier";
  return "page";
}

export function parseNotFoundKind(v: string | null | undefined): NotFoundKind {
  return v === "product" || v === "supplier" ? v : "page";
}

/** Only full document loads are probed: never client navigations, prefetches or server actions (they use the RSC
 * payload, where the page's own notFound() renders the boundary). */
export function isDocumentRequest(method: string, h: Pick<Headers, "has">): boolean {
  return (
    (method === "GET" || method === "HEAD") &&
    !h.has("rsc") &&
    !h.has("next-router-prefetch") &&
    !h.has("next-action")
  );
}
