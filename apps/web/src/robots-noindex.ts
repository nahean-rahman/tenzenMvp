/**
 * Whether pages must carry noindex (robots.txt disallow + X-Robots-Tag). Every environment other than
 * APP_ENV=production is always noindex: ROBOTS_NOINDEX=false is ignored there (CLAUDE.md "Staging is noindex",
 * review M0 S6). In production it defaults to false and ROBOTS_NOINDEX=true can still switch indexing off.
 */
export function isNoindex(vars: Record<string, string | undefined> = process.env): boolean {
  if (vars.APP_ENV !== "production") return true;
  return vars.ROBOTS_NOINDEX === "true";
}

/**
 * Path prefixes that are never indexed in any environment (ADR-007 §4): signed-in workspaces, staff consoles, auth and
 * onboarding flows, the guest RFQ sign-in prompt (`/rfq/new`, M3 SEO-M3-01: one URL per supplier/category/query would
 * otherwise be a crawlable noindex page), the API, the maintenance page and internal pages. `/supplier` matches the portal only, never the
 * public `/suppliers` directory.
 */
export const PRIVATE_PATH_PREFIXES = [
  "/buyer",
  "/supplier",
  "/admin",
  "/support",
  "/auth",
  "/onboarding",
  "/rfq",
  "/api",
  "/maintenance",
  "/__styleguide",
  "/__test",
  "/%5F%5Fstyleguide",
  "/%5F%5Ftest",
] as const;

/**
 * Public paths inside a private prefix (SEO-01): UPL-09 serves only public files (product images, supplier logos,
 * category images, collection banners) from `/api/v1/files/<id>`, and those URLs are named in Product JSON-LD and
 * `og:image`, so crawlers must be able to fetch them. robots.txt allows the prefix ahead of `Disallow: /api/` (the
 * longest match wins) and the proxy sends no production `X-Robots-Tag` on them. Private files never use this route
 * (UPL-05 redirects to a short-lived URL).
 */
export const PUBLIC_PATH_EXCEPTIONS = ["/api/v1/files"] as const;

const under = (pathname: string, p: string) => pathname === p || pathname.startsWith(`${p}/`);

export function isPrivatePath(pathname: string): boolean {
  if (PUBLIC_PATH_EXCEPTIONS.some((p) => pathname.startsWith(`${p}/`))) return false;
  return PRIVATE_PATH_PREFIXES.some((p) => under(pathname, p));
}

/** The `X-Robots-Tag` value for a response, or null when the page may be indexed. */
export function robotsHeader(
  pathname: string,
  vars: Record<string, string | undefined> = process.env,
): string | null {
  return isNoindex(vars) || isPrivatePath(pathname) ? "noindex, nofollow" : null;
}
