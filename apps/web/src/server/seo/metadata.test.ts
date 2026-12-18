// ADR-007 §2–§5 metadata helpers: absolute URLs from the site URL (never the Host header), ≤ 160-character
// descriptions, canonical + Open Graph, and the robots meta. While isNoindex() is true (staging and every non-production
// APP_ENV, §5) every page says `noindex, nofollow`, overriding the per-page rule; T2-26 changed the staging
// expectations from "no robots meta" to that override. In production the per-page §4 rule applies (`noindex, follow`
// only for filtered listing views; private pages always `noindex, nofollow`).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resetEnvCache } from "@/env";
import {
  DEFAULT_OG_IMAGE,
  absoluteUrl,
  hasViewParams,
  isTrackingParam,
  listingCanonical,
  listingPage,
  loadErrorMetadata,
  metaDescription,
  notFoundMetadata,
  pageRobots,
  privateMetadata,
  publicMetadata,
  shareImageUrl,
  sectionTitle,
} from "./metadata";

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
    // Staging override (§5).
    expect(m.robots).toEqual({ index: false, follow: false });
  });
  it("keeps the unfiltered canonical for filtered listing views", () => {
    const m = publicMetadata({
      title: "Jute",
      description: "Jute.",
      canonicalPath: "/c/jute",
      noindexFollow: true,
    });
    expect(m.robots).toEqual({ index: false, follow: false });
    expect(m.alternates?.canonical).toBe("https://staging.example.test/c/jute");
  });
  it("makes a site-path Open Graph image absolute and keeps an absolute one", () => {
    const m = publicMetadata({
      title: "Bag",
      description: "Bag.",
      canonicalPath: "/p/bag-PRD-5201",
      image: { url: "/api/v1/files/abc", alt: "Bag" },
    });
    expect(m.openGraph).toMatchObject({
      images: [{ url: "https://staging.example.test/api/v1/files/abc", alt: "Bag" }],
    });
    const ext = publicMetadata({
      title: "Bag",
      description: "Bag.",
      canonicalPath: "/x",
      image: { url: "https://cdn.example.test/i.png", alt: "Bag" },
    });
    expect(ext.openGraph).toMatchObject({ images: [{ url: "https://cdn.example.test/i.png" }] });
  });
});

describe("Open Graph image (SEO-06, ADR-007 §3)", () => {
  it("every public page without its own image gets the site default", () => {
    const m = publicMetadata({ title: "About Us", description: "About.", canonicalPath: "/about" });
    expect(m.openGraph).toMatchObject({
      images: [
        {
          url: "https://staging.example.test/og-image.png",
          width: 1200,
          height: 630,
          alt: DEFAULT_OG_IMAGE.alt,
        },
      ],
    });
  });
  it("a page's own image replaces the default", () => {
    const m = publicMetadata({
      title: "Rupsha",
      description: "Rupsha.",
      canonicalPath: "/s/rupsha-SUP-1001",
      image: { url: "/api/v1/files/logo", alt: "Rupsha logo" },
    });
    const images = (m.openGraph as { images: { url: string }[] }).images;
    expect(images).toHaveLength(1);
    expect(images[0]!.url).toBe("https://staging.example.test/api/v1/files/logo");
  });
});

describe("share image rendition (SEO-M4-01)", () => {
  const file = "/api/v1/files/0b6c3f6e-6a51-4c2e-9d0f-6f4b1a2c3d4e";
  it("uses the 1200 px rendition of a UPL-09 file for og:image, not the original", () => {
    const m = publicMetadata({
      title: "Bag",
      description: "Bag.",
      canonicalPath: "/p/bag-PRD-5201",
      image: { url: file, alt: "Bag" },
    });
    expect(m.openGraph).toMatchObject({
      images: [{ url: `https://staging.example.test${file}?w=1200`, alt: "Bag" }],
    });
  });
  it("leaves other URLs unchanged", () => {
    expect(shareImageUrl(`https://staging.example.test${file}`)).toBe(
      `https://staging.example.test${file}?w=1200`,
    );
    expect(shareImageUrl("https://cdn.example.test/i.png")).toBe("https://cdn.example.test/i.png");
    expect(shareImageUrl(`${file}?w=640`)).toBe(`${file}?w=640`);
    expect(shareImageUrl("/og-image.png")).toBe("/og-image.png");
  });
});

describe("listing pages 2+ (SEO-09)", () => {
  it("adds the page number to the title, Open Graph title and description", () => {
    const m = publicMetadata({
      title: "Garments & Textiles",
      description: "40 products in Garments & Textiles.",
      canonicalPath: "/c/garments-textiles?page=2",
      page: 2,
    });
    expect(m.title).toBe("Garments & Textiles – Page 2 | Tenzen.shop");
    expect(m.description).toBe("Page 2: 40 products in Garments & Textiles.");
    expect(m.openGraph).toMatchObject({ title: "Garments & Textiles – Page 2 | Tenzen.shop" });
  });
  it("page 1 is unchanged", () => {
    const m = publicMetadata({
      title: "Jute",
      description: "Jute.",
      canonicalPath: "/c/jute",
      page: 1,
    });
    expect(m.title).toBe("Jute | Tenzen.shop");
    expect(m.description).toBe("Jute.");
  });
  it("listingPage reads ?page= like listingCanonical (1 when absent or malformed)", () => {
    expect(listingPage({})).toBe(1);
    expect(listingPage({ page: "3" })).toBe(3);
    expect(listingPage({ page: "0" })).toBe(1);
    expect(listingPage({ page: "x" })).toBe(1);
    expect(listingPage({ page: ["2", "3"] })).toBe(1);
    expect(listingPage({ page: "1234567" })).toBe(1);
  });
});

describe("load failures (SEO-03)", () => {
  it("have a neutral title, no canonical and no 'not found' wording", () => {
    const m = loadErrorMetadata();
    expect(m.title).toBe("Temporarily unavailable | Tenzen.shop");
    expect(m.alternates).toBeUndefined();
    expect(String(m.title)).not.toMatch(/not found/i);
  });
});

describe("tracking parameters (SEO-18)", () => {
  it("utm_*, gclid, fbclid and msclkid are tracking; view parameters are not", () => {
    for (const k of ["utm_source", "UTM_campaign", "gclid", "fbclid", "msclkid"]) {
      expect(isTrackingParam(k), k).toBe(true);
    }
    for (const k of ["currency", "tab", "page", "utm"]) expect(isTrackingParam(k), k).toBe(false);
  });
  it("only view parameters make a detail page noindex", () => {
    expect(hasViewParams({})).toBe(false);
    expect(hasViewParams({ utm_source: "x", gclid: "y" })).toBe(false);
    expect(hasViewParams({ utm_source: "x", currency: "BDT" })).toBe(true);
  });
});

describe("section titles (SEO-16)", () => {
  it("keeps the section while the full title stays within 60 characters", () => {
    expect(sectionTitle("Contact support", "Help Center")).toBe("Contact support | Help Center");
  });
  it("drops the section for long titles", () => {
    const t = "How verification levels work on Tenzen";
    expect(sectionTitle(t, "Help Center")).toBe(t);
  });
});

/**
 * APP_ENV=production needs its required variables to parse (env.ts); these are inert unit-test placeholders, not
 * credentials. TEST_SUPPORT_SECRET must be unset in production.
 */
function asProduction() {
  process.env.APP_ENV = "production";
  process.env.VERCEL_ENV = "production";
  process.env.DATABASE_URL = "postgresql://unit:unit@localhost:1/unit_placeholder";
  process.env.AUTH_SECRET = "unit-test-placeholder-auth-value-000000000000";
  process.env.CRON_SECRET = "unit-test-placeholder-cron-value-000000000000";
  process.env.BANK_DETAILS_ENCRYPTION_KEY = "unit-test-placeholder-bank-value-0000000000";
  process.env.EMAIL_PROVIDER_API_KEY = "unit-test-placeholder-email-key";
  process.env.EMAIL_FROM = "Tenzen <no-reply@example.test>";
  process.env.BLOB_READ_WRITE_TOKEN = "unit-test-placeholder-blob-token";
  delete process.env.EMAIL_SANDBOX_REDIRECT;
  delete process.env.TEST_SUPPORT_SECRET;
  delete process.env.MARKETING_MODE;
  resetEnvCache();
}

describe("robots per environment (ADR-007 §4–§5, BR-MKT-04)", () => {
  it("every non-production APP_ENV is noindex, nofollow everywhere; ROBOTS_NOINDEX=false is ignored", () => {
    for (const appEnv of ["test", "staging", "development", "preview"]) {
      process.env.APP_ENV = appEnv;
      process.env.ROBOTS_NOINDEX = "false";
      expect(pageRobots("index")).toEqual({ index: false, follow: false });
      expect(pageRobots("noindex-follow")).toEqual({ index: false, follow: false });
      expect(pageRobots("private")).toEqual({ index: false, follow: false });
    }
  });
  it("production applies the per-page rule", () => {
    asProduction();
    delete process.env.ROBOTS_NOINDEX;
    expect(pageRobots("index")).toBeUndefined();
    expect(pageRobots("noindex-follow")).toEqual({ index: false, follow: true });
    expect(pageRobots("private")).toEqual({ index: false, follow: false });
    const listing = publicMetadata({ title: "Jute", description: "J.", canonicalPath: "/c/jute" });
    expect(listing.robots).toBeUndefined();
    const filtered = publicMetadata({
      title: "Jute",
      description: "J.",
      canonicalPath: "/c/jute",
      noindexFollow: true,
    });
    expect(filtered.robots).toEqual({ index: false, follow: true });
    expect(privateMetadata("Saved").robots).toEqual({ index: false, follow: false });
    expect(notFoundMetadata().robots).toEqual({ index: false, follow: true });
  });
  it("production with ROBOTS_NOINDEX=true switches indexing off", () => {
    process.env.APP_ENV = "production";
    process.env.ROBOTS_NOINDEX = "true";
    expect(pageRobots("index")).toEqual({ index: false, follow: false });
  });
  it("private and not-found titles carry the site suffix", () => {
    expect(privateMetadata("Saved Items").title).toBe("Saved Items | Tenzen.shop");
    expect(notFoundMetadata().title).toBe("Page not found | Tenzen.shop");
  });
});

describe("listingCanonical (ADR-007 §4)", () => {
  it("the bare path is canonical and indexable", () => {
    expect(listingCanonical("/c/jute", {})).toEqual({
      canonicalPath: "/c/jute",
      noindexFollow: false,
    });
    expect(listingCanonical("/c/jute", { page: "1" })).toEqual({
      canonicalPath: "/c/jute",
      noindexFollow: false,
    });
  });
  it("?page=N for N > 1 is self-canonical", () => {
    expect(listingCanonical("/suppliers", { page: "3" })).toEqual({
      canonicalPath: "/suppliers?page=3",
      noindexFollow: false,
    });
  });
  it("any filter, sort, view or currency makes the view noindex, follow with the unfiltered canonical", () => {
    for (const q of [
      { sort: "newest" },
      { view: "list" },
      { pageSize: "48" },
      { currency: "BDT" },
      { verification: ["verified", "verified_exporter"] },
      { page: "2", moqMax: "500" },
    ]) {
      expect(listingCanonical("/c/jute", q)).toEqual({
        canonicalPath: "/c/jute",
        noindexFollow: true,
      });
    }
  });
  it("ignores empty values and treats a malformed page as page 1", () => {
    expect(listingCanonical("/c/jute", { sort: "", view: undefined, cert: [] })).toEqual({
      canonicalPath: "/c/jute",
      noindexFollow: false,
    });
    expect(listingCanonical("/c/jute", { page: "abc" })).toEqual({
      canonicalPath: "/c/jute",
      noindexFollow: false,
    });
  });
});
