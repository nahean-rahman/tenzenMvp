import { describe, expect, it } from "vitest";
import {
  DEFAULT_FILTERS,
  activeFilterCount,
  clearFilters,
  feedApiQuery,
  feedHref,
  parseFeedFilters,
} from "./feed-query";

const parse = (qs: string, hiddenAllowed = false) =>
  parseFeedFilters(new URLSearchParams(qs), { hiddenAllowed });

describe("supplier RFQ feed URL state (WF-046)", () => {
  it("defaults to Matching, newest first, no filters", () => {
    expect(parse("")).toEqual(DEFAULT_FILTERS);
    expect(feedHref("feed", DEFAULT_FILTERS)).toBe("/supplier/rfqs");
    expect(feedApiQuery("feed", DEFAULT_FILTERS, null)).toBe("view=matching&limit=20");
  });

  it("round-trips every 05 §8 filter through the page URL", () => {
    const qs =
      "view=all&category=jute-bags&destinationCountry=DE&buyerCountry=US&quantityMin=100&quantityMax=5000" +
      "&deadlineBefore=2026-12-31&postedAfter=2026-11-01&certifications=GOTS&certifications=BSCI" +
      "&responseStatus=quoted&responseStatus=not_responded&q=tote&sort=deadline_asc";
    const f = parse(qs);
    expect(f).toMatchObject({
      view: "all",
      category: "jute-bags",
      destinationCountry: "DE",
      buyerCountry: "US",
      quantityMin: 100,
      quantityMax: 5000,
      deadlineBefore: "2026-12-31",
      postedAfter: "2026-11-01",
      certifications: ["GOTS", "BSCI"],
      responseStatus: ["quoted", "not_responded"],
      q: "tote",
      sort: "deadline_asc",
    });
    expect(parse(feedHref("feed", f).split("?")[1]!)).toEqual(f);
    expect(activeFilterCount(f)).toBe(11);
  });

  it("drops malformed values instead of sending them", () => {
    const f = parse(
      "view=bogus&category=Bad Slug&destinationCountry=de&quantityMin=0&quantityMax=-3" +
        "&deadlineBefore=2026-02-30&postedAfter=yesterday&responseStatus=won&sort=price",
    );
    expect(f).toEqual(DEFAULT_FILTERS);
  });

  it("sends view only for the plain feed (T3-13) and saved=true on the saved list", () => {
    const f = { ...DEFAULT_FILTERS, view: "all" as const, q: "rug" };
    expect(feedApiQuery("feed", f, "c1", 10)).toBe("q=rug&view=all&cursor=c1&limit=10");
    expect(feedApiQuery("saved", f, null)).toBe("q=rug&saved=true&limit=20");
    expect(feedHref("saved", f)).toBe("/supplier/rfqs/saved?q=rug");
  });

  it("allows the Hidden list only while FF_RFQ_FEED_RULES is on", () => {
    expect(parse("hidden=1").hidden).toBe(false);
    const f = parse("hidden=1", true);
    expect(f.hidden).toBe(true);
    expect(feedApiQuery("feed", f, null)).toBe("dismissed=true&limit=20");
    expect(feedHref("feed", f)).toBe("/supplier/rfqs?hidden=1");
  });

  it("clearing keeps view, sort and Hidden", () => {
    const f = parse("view=all&sort=deadline_asc&q=x&buyerCountry=US");
    expect(clearFilters(f)).toEqual({ ...DEFAULT_FILTERS, view: "all", sort: "deadline_asc" });
  });
});
