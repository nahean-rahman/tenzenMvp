// SEO-02: the proxy probes only the public detail routes whose page decides 404 itself, and only document requests.
import { describe, expect, it } from "vitest";
import {
  isDocumentRequest,
  isHelpSlug,
  notFoundKindOf,
  notFoundTarget,
  parseNotFoundKind,
} from "./not-found-target";

describe("notFoundTarget", () => {
  it("classifies the six detail route families", () => {
    expect(notFoundTarget("/p/jute-bag-PRD-5201")).toEqual({
      family: "product",
      segment: "jute-bag-PRD-5201",
    });
    expect(notFoundTarget("/s/rupsha-SUP-1001")).toEqual({
      family: "supplier",
      segment: "rupsha-SUP-1001",
    });
    expect(notFoundTarget("/c/jute")).toEqual({ family: "category", category: "jute", sub: [] });
    expect(notFoundTarget("/c/jute/bags")).toEqual({
      family: "category",
      category: "jute",
      sub: ["bags"],
    });
    expect(notFoundTarget("/c/a/b/c")).toEqual({
      family: "category",
      category: "a",
      sub: ["b", "c"],
    });
    expect(notFoundTarget("/help/verification-levels")).toEqual({
      family: "help",
      slug: "verification-levels",
    });
    expect(notFoundTarget("/collections/eco")).toEqual({ family: "collection", slug: "eco" });
    expect(notFoundTarget("/legal/terms")).toEqual({ family: "legal", slug: "terms" });
  });
  it("leaves everything else to Next and the page", () => {
    for (const path of [
      "/",
      "/p",
      "/p/",
      "/p/a/b",
      "/s/a/b",
      "/help",
      "/help/a/b",
      "/collections",
      "/legal/verification-criteria",
      "/suppliers",
      "/suppliers/featured",
      "/search",
      "/buyer/saved",
      "/api/v1/files/x",
      "/p/caf%C3%A9-PRD-1",
      "/c/jute/",
      "/c//x",
    ]) {
      expect(notFoundTarget(path), path).toBeNull();
    }
  });
  it("product and supplier get their own 404 body, the rest the generic one", () => {
    expect(notFoundKindOf({ family: "product", segment: "x" })).toBe("product");
    expect(notFoundKindOf({ family: "supplier", segment: "x" })).toBe("supplier");
    expect(notFoundKindOf({ family: "category", category: "x", sub: [] })).toBe("page");
    expect(notFoundKindOf({ family: "legal", slug: "x" })).toBe("page");
  });
  it("parses the header defensively", () => {
    expect(parseNotFoundKind("product")).toBe("product");
    expect(parseNotFoundKind("supplier")).toBe("supplier");
    expect(parseNotFoundKind("admin")).toBe("page");
    expect(parseNotFoundKind(null)).toBe("page");
  });
});

describe("isHelpSlug", () => {
  it("accepts the page's slug shape up to 160 characters", () => {
    expect(isHelpSlug("verification-levels")).toBe(true);
    expect(isHelpSlug("a".repeat(160))).toBe(true);
    expect(isHelpSlug("a".repeat(161))).toBe(false);
    expect(isHelpSlug("Bad_Slug")).toBe(false);
    expect(isHelpSlug("a--b")).toBe(false);
  });
});

describe("isDocumentRequest", () => {
  const h = (...names: string[]) => new Headers(names.map((n): [string, string] => [n, "1"]));
  it("is true for plain GET and HEAD page loads only", () => {
    expect(isDocumentRequest("GET", h())).toBe(true);
    expect(isDocumentRequest("HEAD", h())).toBe(true);
    expect(isDocumentRequest("POST", h())).toBe(false);
    expect(isDocumentRequest("GET", h("rsc"))).toBe(false);
    expect(isDocumentRequest("GET", h("next-router-prefetch"))).toBe(false);
    expect(isDocumentRequest("POST", h("next-action"))).toBe(false);
  });
});
