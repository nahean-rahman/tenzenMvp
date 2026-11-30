// SEO-03: a failed public page load is thrown (Next answers 500 through app/error.tsx) with the loader's reference.
import { describe, expect, it } from "vitest";
import { PublicPageLoadError, failPublicPageLoad } from "./load-failure";

describe("failPublicPageLoad", () => {
  it("throws with the loader's ERR- reference as the digest", () => {
    try {
      failPublicPageLoad("Product", "ERR-C0C299BB");
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(PublicPageLoadError);
      expect((e as PublicPageLoadError).message).toBe("Product could not be loaded (ERR-C0C299BB)");
      expect((e as PublicPageLoadError).digest).toBe("C0C299BB");
    }
  });
  it("leaves the digest to Next for other references (a rate-limited request)", () => {
    expect(new PublicPageLoadError("Supplier", "RATE-LIMITED").digest).toBeUndefined();
  });
});
