import { describe, expect, it } from "vitest";
import { isNoindex, isPrivatePath, robotsHeader } from "./robots-noindex";

describe("isNoindex", () => {
  it("defaults to true outside production", () => {
    expect(isNoindex({})).toBe(true);
    expect(isNoindex({ APP_ENV: "staging" })).toBe(true);
  });
  it("defaults to false in production", () => {
    expect(isNoindex({ APP_ENV: "production" })).toBe(false);
  });
  it("ROBOTS_NOINDEX=true always wins (production can opt in to noindex)", () => {
    expect(isNoindex({ APP_ENV: "production", ROBOTS_NOINDEX: "true" })).toBe(true);
    expect(isNoindex({ APP_ENV: "staging", ROBOTS_NOINDEX: "true" })).toBe(true);
  });
  // Review M0 S6 / CLAUDE.md hard limit "Staging is noindex": false is honoured only in production.
  it.each([undefined, "development", "test", "staging", "preview", "Production", ""])(
    "ROBOTS_NOINDEX=false is ignored when APP_ENV=%s",
    (APP_ENV) => {
      expect(isNoindex({ APP_ENV, ROBOTS_NOINDEX: "false" })).toBe(true);
    },
  );
  it("ROBOTS_NOINDEX=false is honoured in production", () => {
    expect(isNoindex({ APP_ENV: "production", ROBOTS_NOINDEX: "false" })).toBe(false);
  });
});

describe("robotsHeader (ADR-007 §4–§5)", () => {
  it("is noindex, nofollow on every path outside production, the sitemap included", () => {
    for (const path of [
      "/",
      "/p/bag-PRD-5201",
      "/sitemap.xml",
      "/sitemaps/products-0.xml",
      "/robots.txt",
    ]) {
      expect(robotsHeader(path, { APP_ENV: "staging" })).toBe("noindex, nofollow");
      expect(robotsHeader(path, { APP_ENV: "staging", ROBOTS_NOINDEX: "false" })).toBe(
        "noindex, nofollow",
      );
    }
  });
  it("in production only private paths are noindex", () => {
    const prod = { APP_ENV: "production" };
    for (const path of [
      "/",
      "/suppliers",
      "/suppliers/featured",
      "/s/x-SUP-1001",
      "/help",
      "/sitemap.xml",
    ]) {
      expect(robotsHeader(path, prod)).toBeNull();
    }
    for (const path of [
      "/buyer",
      "/buyer/saved",
      "/supplier",
      "/supplier/products",
      "/admin/sign-in",
      "/support",
      "/auth/sign-in",
      "/onboarding/buyer",
      "/rfq/new",
      "/rfq/new?supplier=SUP-1002",
      "/api/v1/catalog/home",
      "/maintenance",
      "/__styleguide",
    ]) {
      expect(robotsHeader(path, prod)).toBe("noindex, nofollow");
    }
  });
  it("public files under /api stay indexable in production (SEO-01), the rest of /api does not", () => {
    const prod = { APP_ENV: "production" };
    expect(robotsHeader("/api/v1/files/0b7c1e4a-2f00-4c51-9d55-111111111111", prod)).toBeNull();
    expect(isPrivatePath("/api/v1/files/abc")).toBe(false);
    // Only the file route itself: the bare prefix, look-alike prefixes and other API routes stay private.
    expect(isPrivatePath("/api/v1/files")).toBe(true);
    expect(isPrivatePath("/api/v1/filesx/abc")).toBe(true);
    expect(isPrivatePath("/api/v1/uploads/abc")).toBe(true);
    expect(robotsHeader("/api/v1/files/abc", { APP_ENV: "staging" })).toBe("noindex, nofollow");
  });
  it("prefixes match whole segments only", () => {
    expect(isPrivatePath("/suppliers")).toBe(false);
    expect(isPrivatePath("/supplierx")).toBe(false);
    expect(isPrivatePath("/apis")).toBe(false);
    expect(isPrivatePath("/rfqs")).toBe(false);
    expect(isPrivatePath("/rfq/new")).toBe(true);
    expect(isPrivatePath("/supplier/x")).toBe(true);
  });
});
