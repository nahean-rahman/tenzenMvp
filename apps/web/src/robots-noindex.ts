/**
 * Whether pages must carry noindex (robots.txt disallow + X-Robots-Tag). Every environment other than
 * APP_ENV=production is always noindex: ROBOTS_NOINDEX=false is ignored there (CLAUDE.md "Staging is noindex",
 * review M0 S6). In production it defaults to false and ROBOTS_NOINDEX=true can still switch indexing off.
 */
export function isNoindex(vars: Record<string, string | undefined> = process.env): boolean {
  if (vars.APP_ENV !== "production") return true;
  return vars.ROBOTS_NOINDEX === "true";
}
