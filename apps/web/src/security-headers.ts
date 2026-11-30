// Response security headers for every route (review M0 security M-5), applied by next.config.ts `headers()`, plus the
// per-request Content-Security-Policy with a nonce-based `script-src` (security R2-02, T1-20) that proxy.ts sets on
// every page and API response.
//
// Script policy: `'nonce-<per request>' 'strict-dynamic'`. Next.js reads the nonce from the request's CSP header (set by
// the proxy) and puts it on its own bootstrap and chunk scripts; 'strict-dynamic' lets those load further chunks. No
// 'unsafe-inline': injected markup (rich text, company "about") cannot run inline script or event handlers, and
// `script-src-attr 'none'` states that explicitly. Development adds 'unsafe-eval' for React's dev tooling only.
// 'self' is kept for browsers without CSP3 nonces/'strict-dynamic' support (CSP3 browsers ignore it here).

/** Directives without scripts: framing, base URI, plugins and form targets (M-5). */
export const BASE_CSP_DIRECTIVES = [
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "object-src 'none'",
  "form-action 'self'",
] as const;

/** The static policy (assets and anything the proxy does not cover). */
export const CONTENT_SECURITY_POLICY = BASE_CSP_DIRECTIVES.join("; ");

/** Per-request policy with a nonce-based script-src (R2-02). */
export function contentSecurityPolicy(nonce: string, opts: { dev?: boolean } = {}): string {
  if (!/^[A-Za-z0-9+/_-]{16,}={0,2}$/.test(nonce)) throw new Error("invalid CSP nonce");
  const script = ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", ...(opts.dev ? ["'unsafe-eval'"] : [])];
  return [...BASE_CSP_DIRECTIVES, `script-src ${script.join(" ")}`, "script-src-attr 'none'"].join("; ");
}

/** 128-bit random nonce, base64 (Web Crypto: works in the Node.js and Edge proxy runtimes). */
export function newCspNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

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
