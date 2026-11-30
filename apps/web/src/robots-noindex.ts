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
 * onboarding flows, the API, the maintenance page and internal pages. `/supplier` matches the portal only, never the
 * public `/suppliers` directory.
 */
export const PRIVATE_PATH_PREFIXES = [
  "/buyer",
  "/supplier",
  "/admin",
  "/support",
  "/auth",
  "/onboarding",
  "/api",
  "/maintenance",
  "/__styleguide",
  "/__test",
  "/%5F%5Fstyleguide",
  "/%5F%5Ftest",
] as const;

export function isPrivatePath(pathname: string): boolean {
  return PRIVATE_PATH_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/** The `X-Robots-Tag` value for a response, or null when the page may be indexed. */
export function robotsHeader(
  pathname: string,
  vars: Record<string, string | undefined> = process.env,
): string | null {
  return isNoindex(vars) || isPrivatePath(pathname) ? "noindex, nofollow" : null;
}
