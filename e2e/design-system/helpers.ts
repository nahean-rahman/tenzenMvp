import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page } from "@playwright/test";

export const SG = "/__styleguide";

/** Tables and pages never scroll the page horizontally (spec 10). */
export async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

/** WCAG 2.1 A/AA scan with every rule enabled, including colour-contrast (no exclusions, ADR-DS-002). */
export async function expectNoAxeViolations(page: Page, scope?: string) {
  // Let finite enter animations (modal pop-in, drawer slide) finish so axe sees final colours, not blended ones.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
  // After a client-side navigation (search, tab change) Next streams the new <title> in a moment later; axe must see
  // the settled document, not the gap between titles (verify M1 run at 904911a: transient `document-title`). The
  // title is still required: this waits for a non-empty one and fails if none appears.
  await expect(page).toHaveTitle(/\S/);
  let b = new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]);
  if (scope) b = b.include(scope);
  const { violations } = await b.analyze();
  expect(
    violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`),
  ).toEqual([]);
}

export const isMobile = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;

/**
 * A text input is usable: at least `minWidth` px wide and not covered by another element at its centre
 * (UX-21: at 768 px the console content beside the sidebar is about 450 px, and squeezed filter rows let a select
 * sit on top of the search box).
 */
export async function expectUsableInput(input: Locator, minWidth = 200) {
  await input.scrollIntoViewIfNeeded();
  const box = await input.boundingBox();
  expect(box, "input is rendered").not.toBeNull();
  expect(box!.width).toBeGreaterThanOrEqual(minWidth);
  const onTop = await input.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return hit === el;
  });
  expect(onTop, "nothing covers the input at its centre").toBe(true);
}

/** `inner` lies inside `outer` horizontally (nothing runs past a card's edge). */
export async function expectWithin(inner: Locator, outer: Locator) {
  const a = (await inner.boundingBox())!;
  const b = (await outer.boundingBox())!;
  expect(a.x).toBeGreaterThanOrEqual(b.x - 0.5);
  expect(a.x + a.width).toBeLessThanOrEqual(b.x + b.width + 0.5);
}
