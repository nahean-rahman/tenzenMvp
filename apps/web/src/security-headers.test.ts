import { describe, expect, it } from "vitest";
import { securityHeaders } from "./security-headers";

const asMap = (appEnv: string | undefined) => new Map(securityHeaders(appEnv).map((h) => [h.key, h.value]));

describe("security headers (review M0 security M-5)", () => {
  it.each(["development", "test", "staging", "production", undefined])("APP_ENV=%s: framing, CSP basics, referrer, nosniff, permissions", (env) => {
    const h = asMap(env);
    const csp = h.get("Content-Security-Policy")!;
    for (const d of ["frame-ancestors 'none'", "base-uri 'self'", "object-src 'none'", "form-action 'self'"]) {
      expect(csp).toContain(d);
    }
    expect(h.get("X-Frame-Options")).toBe("DENY");
    expect(h.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(h.get("X-Content-Type-Options")).toBe("nosniff");
    expect(h.get("Permissions-Policy")).toBe("camera=(), microphone=(), geolocation=()");
  });

  it("HSTS only on deployed environments (local runs are plain http)", () => {
    expect(asMap("staging").get("Strict-Transport-Security")).toBe("max-age=63072000; includeSubDomains");
    expect(asMap("production").get("Strict-Transport-Security")).toBe("max-age=63072000; includeSubDomains");
    for (const env of ["development", "test", undefined]) expect(asMap(env).has("Strict-Transport-Security")).toBe(false);
  });
});

describe("nonce-based CSP (security R2-02, T1-20)", () => {
  it("script-src carries the nonce and 'strict-dynamic', never 'unsafe-inline'; inline handlers are blocked", async () => {
    const { contentSecurityPolicy, newCspNonce } = await import("./security-headers");
    const nonce = newCspNonce();
    expect(nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(newCspNonce()).not.toBe(nonce);
    const csp = contentSecurityPolicy(nonce);
    expect(csp).toContain(`script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`);
    expect(csp).toContain("script-src-attr 'none'");
    expect(csp).not.toContain("unsafe-inline");
    expect(csp).not.toContain("unsafe-eval");
    for (const d of ["frame-ancestors 'none'", "base-uri 'self'", "object-src 'none'", "form-action 'self'"]) expect(csp).toContain(d);
    expect(contentSecurityPolicy(nonce, { dev: true })).toContain("'unsafe-eval'");
    expect(() => contentSecurityPolicy("x'; script-src *")).toThrow();
  });

  it("WF-086 viewer: blob: documents may be framed (no default-src / frame-src / child-src) and object-src stays 'none'", async () => {
    // The document viewer frames a sniffed PDF as a blob: URL. A blob: document inherits this policy; framing is only
    // limited by frame-src (falling back to child-src, then default-src), none of which is set, and Chrome's PDF viewer
    // renders under object-src 'none' (checked against Chrome 158 while fixing the M1 integration gap). If one of
    // these directives is ever added, it must allow blob: or the viewer breaks.
    const { CONTENT_SECURITY_POLICY, contentSecurityPolicy, newCspNonce } = await import("./security-headers");
    for (const csp of [CONTENT_SECURITY_POLICY, contentSecurityPolicy(newCspNonce())]) {
      const directives = csp.split(";").map((d) => d.trim());
      for (const name of ["default-src", "frame-src", "child-src"]) {
        const d = directives.find((x) => x.startsWith(`${name} `));
        if (d) expect(d, name).toMatch(/\bblob:/);
      }
      expect(directives).toContain("object-src 'none'");
    }
  });

  it("the proxy sets a fresh policy on the request (for Next.js) and the response (for the browser)", async () => {
    const { NextRequest } = await import("next/server");
    const { proxy } = await import("./proxy");
    // The proxy is async since SEO-02 (it may probe a public detail URL); /auth/* is never probed.
    const res1 = await proxy(new NextRequest("http://localhost/auth/sign-in"));
    const res2 = await proxy(new NextRequest("http://localhost/auth/sign-in"));
    const csp1 = res1.headers.get("content-security-policy")!;
    const csp2 = res2.headers.get("content-security-policy")!;
    expect(csp1).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
    expect(csp1).not.toBe(csp2);
    // NextResponse.next({ request: { headers } }) forwards overridden request headers as x-middleware-request-*.
    expect(res1.headers.get("x-middleware-request-content-security-policy")).toBe(csp1);
    const nonce = /'nonce-([^']+)'/.exec(csp1)![1];
    expect(res1.headers.get("x-middleware-request-x-nonce")).toBe(nonce);
  });
});
