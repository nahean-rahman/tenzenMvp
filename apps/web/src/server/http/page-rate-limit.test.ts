// Security review M2 M-2: SSR catalog pages consume the API's `public-read` budget under the API's own subject.
import { describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("../guards", () => ({ getCurrentUser: async () => null }));
vi.mock("@/env", () => ({ getEnv: () => ({ APP_ENV: "staging" }) }));

const { PageRateLimitedError, clientIpFromHeaders, consumePublicPageRead, exemptLocalClient, loaderErrorRef, rateSubject } =
  await import("./page-rate-limit");

const user = (id: string, staffId?: string) =>
  ({ user: { id }, impersonation: staffId ? { staff: { user: { id: staffId } } } : null }) as never;

describe("page rate limit subject (same key as /api/v1, route.ts)", () => {
  it("uses the left-most X-Forwarded-For, else X-Real-IP", () => {
    expect(clientIpFromHeaders(new Headers({ "x-forwarded-for": "203.0.113.9, 10.0.0.1" }))).toBe("203.0.113.9");
    expect(clientIpFromHeaders(new Headers({ "x-real-ip": "198.51.100.4" }))).toBe("198.51.100.4");
    expect(clientIpFromHeaders(new Headers())).toBeNull();
  });
  it("keys a signed-in caller by user (the impersonating staff member during view-as), else by IP", () => {
    expect(rateSubject(null, "203.0.113.9")).toBe("ip:203.0.113.9");
    expect(rateSubject(null, null)).toBe("ip:unknown");
    expect(rateSubject(user("u1"), "203.0.113.9")).toBe("u:u1");
    expect(rateSubject(user("u1", "s1"), "203.0.113.9")).toBe("u:s1");
  });
});

describe("consumePublicPageRead", () => {
  it("consumes one public-read unit under the API subject on staging", async () => {
    const consume = vi.fn(async () => ({ allowed: false, limit: 120, remaining: 0, resetSeconds: 17 }));
    const h = new Headers({ "x-forwarded-for": "203.0.113.9" });
    const d = await consumePublicPageRead(h, null, { appEnv: "staging", consume });
    expect(consume).toHaveBeenCalledWith("public-read", "ip:203.0.113.9");
    expect(d).toMatchObject({ allowed: false, resetSeconds: 17 });
  });
  it("counts loopback clients everywhere except local development and test servers", async () => {
    const consume = vi.fn(async () => ({ allowed: true, limit: 120, remaining: 119, resetSeconds: 60 }));
    const loop = new Headers({ "x-forwarded-for": "::1" });
    expect(await consumePublicPageRead(loop, null, { appEnv: "test", consume })).toBeNull();
    expect(await consumePublicPageRead(new Headers(), null, { appEnv: "development", consume })).toBeNull();
    expect(consume).not.toHaveBeenCalled();
    await consumePublicPageRead(loop, null, { appEnv: "staging", consume });
    await consumePublicPageRead(new Headers(), null, { appEnv: "production", consume });
    expect(consume.mock.calls).toEqual([
      ["public-read", "ip:::1"],
      ["public-read", "ip:unknown"],
    ]);
    // An isolated (X-Forwarded-For) test client is counted on a test server.
    expect(exemptLocalClient("test", "10.1.2.3")).toBe(false);
    expect(exemptLocalClient("test", "127.0.0.1")).toBe(true);
    expect(exemptLocalClient("staging", "127.0.0.1")).toBe(false);
  });
});

describe("loaderErrorRef", () => {
  it("passes a rate-limit refusal through without logging; logs anything else under a fresh reference", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(loaderErrorRef("search", new PageRateLimitedError(5), () => "ERR-1")).toBe("RATE-LIMITED");
    expect(spy).not.toHaveBeenCalled();
    expect(loaderErrorRef("search", new Error("db"), () => "ERR-2")).toBe("ERR-2");
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });
});
