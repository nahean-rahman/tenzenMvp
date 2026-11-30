// Response security headers for every route (review M0 security M-5), applied by next.config.ts `headers()`.
// CSP covers framing, base URI, plugins and form targets. `script-src` is deliberately not set yet: Next 16 inlines
// bootstrap scripts, so a script policy needs per-request nonces (proxy + dynamic rendering) — tracked as a follow-up
// rather than shipping 'unsafe-inline', which would add no protection.

export const CONTENT_SECURITY_POLICY = [
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "object-src 'none'",
  "form-action 'self'",
].join("; ");

export const HSTS = "max-age=63072000; includeSubDomains";

/** True for deployed environments (staging, production): served over HTTPS only, so HSTS is safe to send. */
function isDeployed(appEnv: string | undefined): boolean {
  return appEnv === "staging" || appEnv === "production";
}

export function securityHeaders(appEnv: string | undefined = process.env.APP_ENV): { key: string; value: string }[] {
  return [
    { key: "Content-Security-Policy", value: CONTENT_SECURITY_POLICY },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
    ...(isDeployed(appEnv) ? [{ key: "Strict-Transport-Security", value: HSTS }] : []),
  ];
}
