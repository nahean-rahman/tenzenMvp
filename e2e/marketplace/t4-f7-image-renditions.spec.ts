// T4-F7 (carry-over T3-PERF-S4, performance review M2 S4): public catalogue images use `srcset` / `sizes` over the
// UPL-09 WebP renditions (`?w=320|640|1200`), so a card never downloads the full-size original. Checked on a product
// card (WF-005 on WF-001), the PDP gallery (WF-006; the original is reserved for the zoom), a supplier card (WF-008)
// and the supplier profile (WF-009), at every width, plus no layout shift at 375 px. Renditions exist for images
// uploaded through UPL-02 (or backfilled); otherwise UPL-09 answers the original for `?w=`, which these checks accept.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { isolateClient } from "../auth/helpers";
import { REMOTE } from "../remote";

test.beforeEach(async ({ page }) => {
  await isolateClient(page);
});

const FILE_URL = /\/api\/v1\/files\/[0-9a-f-]{36}$/;

/** The image's srcset lists the three renditions of one UPL-09 file, with `sizes`; returns the file URL. */
async function expectRenditionSrcset(img: Locator): Promise<string> {
  const srcset = await img.getAttribute("srcset");
  expect(srcset, "srcset").toBeTruthy();
  const entries = srcset!.split(",").map((s) => s.trim().split(/\s+/));
  expect(entries.map((e) => e[1])).toEqual(["320w", "640w", "1200w"]);
  const base = entries[0]![0]!.replace(/\?w=320$/, "");
  expect(base).toMatch(FILE_URL);
  expect(entries.map((e) => e[0])).toEqual([`${base}?w=320`, `${base}?w=640`, `${base}?w=1200`]);
  expect(await img.getAttribute("sizes"), "sizes").toBeTruthy();
  expect(await img.getAttribute("src")).toBe(`${base}?w=1200`);
  return base;
}

/**
 * The browser picked a rendition URL (never the original) no wider than `maxWidth`, and it decoded. When UPL-09 has
 * the rendition (WebP) the decoded width is exactly the requested width; without renditions (not backfilled, as in a
 * fresh seed) UPL-09 answers the original, which is accepted. Returns the chosen width.
 */
async function expectLoadedRendition(page: Page, img: Locator, maxWidth: number): Promise<number> {
  await img.scrollIntoViewIfNeeded();
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
  const { currentSrc, naturalWidth } = await img.evaluate((el: HTMLImageElement) => ({
    currentSrc: el.currentSrc,
    naturalWidth: el.naturalWidth,
  }));
  const m = currentSrc.match(/\/api\/v1\/files\/[0-9a-f-]{36}\?w=(320|640|1200)$/);
  expect(m, `currentSrc ${currentSrc}`).not.toBeNull();
  const chosen = Number(m![1]);
  expect(chosen).toBeLessThanOrEqual(maxWidth);
  expect(naturalWidth).toBeGreaterThan(0);
  // `naturalWidth` of a `srcset` candidate is density-corrected (it equals the slot width), so decode the served bytes.
  // Read them through the request context, not an in-page fetch(): on a preview the image URLs use the primary site
  // origin (publicFileUrl), and a cross-origin fetch() without CORS fails although the <img> itself loads.
  const r = await page.request.get(currentSrc);
  const type = r.headers()["content-type"] ?? null;
  const width = await page.evaluate(
    async ({ b64, mime }) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      return (await createImageBitmap(new Blob([bytes], { type: mime ?? "" }))).width;
    },
    { b64: (await r.body()).toString("base64"), mime: type },
  );
  const served = { status: r.status(), type, width };
  expect(served.status).toBe(200);
  if (served.type === "image/webp") expect(served.width, "rendition pixel width").toBe(chosen);
  else expect(served.type).toMatch(/^image\/(png|jpeg)$/);
  return chosen;
}

async function recordCls(page: Page) {
  await page.addInitScript(() => {
    (window as unknown as { __cls: number }).__cls = 0;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as unknown as { value: number; hadRecentInput: boolean }[])
        if (!e.hadRecentInput) (window as unknown as { __cls: number }).__cls += e.value;
    }).observe({ type: "layout-shift", buffered: true });
  });
}
const cls = (page: Page) => page.evaluate(() => (window as unknown as { __cls: number }).__cls);

test.describe("@WF-001 @WF-005 @WF-006 @WF-008 @WF-009 image renditions (T4-F7)", () => {
  test("@WF-001 @WF-005 product cards on the homepage use srcset over the renditions", async ({ page }) => {
    await recordCls(page);
    await page.goto("/");
    const img = page.locator("article img[srcset]").first();
    await expect(img).toBeVisible();
    await expectRenditionSrcset(img);
    // A card slot is at most ~400 CSS px: at DPR 1 the browser never needs more than the 640 rendition.
    await expectLoadedRendition(page, img, 640);
    if (page.viewportSize()!.width === 375) expect(await cls(page), "cumulative layout shift").toBeLessThan(0.1);
  });

  test("@WF-006 the PDP gallery uses srcset; the zoom dialog loads the original", async ({ page }) => {
    await recordCls(page);
    await page.goto("/p/PRD-5203");
    const gallery = page.getByRole("region", { name: /images$/ });
    const main = gallery.locator("img[fetchpriority=high]");
    await expect(main).toBeVisible();
    const base = await expectRenditionSrcset(main);
    await expectLoadedRendition(page, main, 1200);
    if (page.viewportSize()!.width >= 768) {
      const thumbs = gallery.getByRole("list", { name: "Choose an image" }).locator("img");
      if ((await thumbs.count()) > 0) {
        await expectRenditionSrcset(thumbs.first());
        expect(await thumbs.first().getAttribute("sizes")).toBe("64px");
      }
    }
    if (page.viewportSize()!.width === 375) expect(await cls(page), "cumulative layout shift").toBeLessThan(0.1);
    await gallery.getByRole("button", { name: "Zoom image" }).click();
    const zoomed = page.getByRole("dialog").locator("img");
    await expect(zoomed).toBeVisible();
    expect(await zoomed.getAttribute("srcset")).toBeNull();
    expect(await zoomed.getAttribute("src")).toBe(base);
  });

  test("@WF-008 @WF-009 supplier cards and the supplier profile use srcset", async ({ page }) => {
    await recordCls(page);
    await page.goto("/suppliers");
    const cover = page.getByTestId("supplier-card-cover").first();
    await expect(cover).toBeVisible();
    await expectRenditionSrcset(cover);
    // Supplier card cover: at most ~400 CSS px wide at DPR 1.
    await expectLoadedRendition(page, cover, 640);
    if (page.viewportSize()!.width === 375) expect(await cls(page), "cumulative layout shift").toBeLessThan(0.1);

    await page.goto("/s/x-SUP-1002");
    const header = page.getByTestId("profile-header");
    await expect(header).toBeVisible();
    const imgs = header.locator("img[srcset]");
    expect(await imgs.count()).toBeGreaterThanOrEqual(1);
    for (const img of await imgs.all()) await expectRenditionSrcset(img);
    await expectLoadedRendition(page, imgs.first(), 1200);
  });

  test("@WF-006 UPL-09 ?w= answers an image for every rendition width and 422 for others", async ({ page }) => {
    test.skip(page.viewportSize()!.width !== 1280, "server behaviour: one width is enough");
    await page.goto("/p/PRD-5203");
    const base = await expectRenditionSrcset(page.getByRole("region", { name: /images$/ }).locator("img[fetchpriority=high]"));
    // T6-10: public file URLs are root-relative (same origin as the page); resolve against the page either way.
    const path = new URL(base, page.url()).pathname;
    for (const w of [320, 640, 1200]) {
      const r = await page.request.get(`${path}?w=${w}`);
      expect(r.status()).toBe(200);
      expect(r.headers()["content-type"]).toMatch(/^image\//);
      // Vercel's CDN consumes `s-maxage` and does not pass it on to the client, so a remote run sees the browser part.
      expect(r.headers()["cache-control"]).toBe(REMOTE ? "public, max-age=300" : "public, max-age=300, s-maxage=3600");
    }
    expect((await page.request.get(`${path}?w=500`)).status()).toBe(422);
  });
});
