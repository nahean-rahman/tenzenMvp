// ADR-007 §2–§4 metadata helpers: absolute URLs from the site URL (never the Host header), ≤ 160-character
// descriptions, canonical + Open Graph, and `noindex, follow` only for filtered listing views.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resetEnvCache } from "@/env";
import { absoluteUrl, metaDescription, publicMetadata } from "./metadata";

const saved = { ...process.env };

beforeEach(() => {
  process.env.APP_ENV = "test";
  process.env.APP_BASE_URL = "https://staging.example.test";
  resetEnvCache();
});
afterEach(() => {
  process.env = { ...saved };
  resetEnvCache();
});

describe("absoluteUrl", () => {
  it("joins a path onto APP_BASE_URL", () => {
    expect(absoluteUrl("/")).toBe("https://staging.example.test/");
    expect(absoluteUrl("/c/jute-products?page=2")).toBe(
      "https://staging.example.test/c/jute-products?page=2",
    );
  });
});

describe("metaDescription", () => {
  it("keeps short text and collapses whitespace", () => {
    expect(metaDescription("  Verified   suppliers\n from Bangladesh ")).toBe(
      "Verified suppliers from Bangladesh",
    );
  });
  it("cuts long text on a word boundary at 160 characters or fewer", () => {
    const long = "word ".repeat(60);
    const d = metaDescription(long);
    expect(d.length).toBeLessThanOrEqual(160);
    expect(d.endsWith("…")).toBe(true);
    expect(d).not.toMatch(/\s…$/);
  });
});

describe("publicMetadata", () => {
  it("sets title, description, canonical and og:url from the site URL", () => {
    const m = publicMetadata({
      title: "About Us",
      description: "About Tenzen.",
      canonicalPath: "/about",
    });
    expect(m.title).toBe("About Us | Tenzen.shop");
    expect(m.description).toBe("About Tenzen.");
    expect(m.alternates?.canonical).toBe("https://staging.example.test/about");
    expect(m.openGraph).toMatchObject({
      url: "https://staging.example.test/about",
      title: "About Us | Tenzen.shop",
    });
    expect(m.robots).toBeUndefined();
  });
  it("marks filtered listing views noindex, follow", () => {
    const m = publicMetadata({
      title: "Jute",
      description: "Jute.",
      canonicalPath: "/c/jute",
      noindexFollow: true,
    });
    expect(m.robots).toEqual({ index: false, follow: true });
    expect(m.alternates?.canonical).toBe("https://staging.example.test/c/jute");
  });
});
