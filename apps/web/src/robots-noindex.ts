/** ROBOTS_NOINDEX=true|false wins; when unset it defaults to true unless APP_ENV=production. */
export function isNoindex(vars: Record<string, string | undefined> = process.env): boolean {
  if (vars.ROBOTS_NOINDEX === "true") return true;
  if (vars.ROBOTS_NOINDEX === "false") return false;
  return vars.APP_ENV !== "production";
}
