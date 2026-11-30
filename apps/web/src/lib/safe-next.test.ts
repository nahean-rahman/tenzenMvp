import { describe, expect, it } from "vitest";
import { safeNext, withNextParam } from "./safe-next";

describe("safeNext", () => {
  it("keeps same-origin paths with query and hash", () => {
    expect(safeNext("/buyer")).toBe("/buyer");
    expect(safeNext("/supplier/products?page=2#top")).toBe("/supplier/products?page=2#top");
    expect(safeNext(["/admin", "/x"])).toBe("/admin");
  });

  it("drops off-site, protocol-relative and malformed values", () => {
    for (const bad of [
      null,
      undefined,
      "",
      "buyer",
      "https://evil.example/buyer",
      "//evil.example",
      "/\\evil.example",
      "/%0d%0aSet-Cookie",
      "/a\\b",
      "javascript:alert(1)",
      "/\u0000",
      `/${"a".repeat(3000)}`,
    ]) {
      expect(safeNext(bad as string | null | undefined), String(bad)).toBeNull();
    }
  });

  it("rejects encoded control characters and backslashes", () => {
    expect(safeNext("/%0d%0aSet-Cookie")).toBeNull();
    expect(safeNext("/%5Cevil.example")).toBeNull();
    expect(safeNext("/%7F")).toBeNull();
  });

  it("never returns an auth page or an API route (no sign-in loops)", () => {
    expect(safeNext("/auth/sign-in")).toBeNull();
    expect(safeNext("/auth")).toBeNull();
    expect(safeNext("/admin/sign-in?step=two-factor")).toBeNull();
    expect(safeNext("/support/sign-in")).toBeNull();
    expect(safeNext("/api/v1/me")).toBeNull();
    expect(safeNext("/admin/users")).toBe("/admin/users");
  });

  it("allows only the invitation acceptance page among the auth pages", () => {
    expect(safeNext("/auth/invite/abcDEF_123-xyz")).toBe("/auth/invite/abcDEF_123-xyz");
    expect(safeNext("/auth/invite/")).toBeNull();
    expect(safeNext("/auth/invite/a/b")).toBeNull();
    expect(safeNext("/auth/invited")).toBeNull();
  });
});

describe("withNextParam", () => {
  it("adds next and extra params only when present", () => {
    expect(withNextParam("/auth/sign-in", null)).toBe("/auth/sign-in");
    expect(withNextParam("/auth/sign-in", "/buyer", { reason: "timeout", x: null })).toBe(
      "/auth/sign-in?next=%2Fbuyer&reason=timeout",
    );
  });
});
