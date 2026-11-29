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
