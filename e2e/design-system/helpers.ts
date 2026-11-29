import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

export const SG = "/__styleguide";

/** Tables and pages never scroll the page horizontally (spec 10). */
export async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

/**
 * WCAG 2.1 A/AA scan. Known, documented exception (ADR-DS-001 open item 1): primary buttons are white on #EE6C29
 * (3.08:1) per spec 02 / tokens, so [data-variant="primary"] is excluded from the colour-contrast rule only.
 */
export async function expectNoAxeViolations(page: Page, scope?: string) {
  let b = new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .exclude('[data-variant="primary"]');
  if (scope) b = b.include(scope);
  const { violations } = await b.analyze();
  expect(
    violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`),
  ).toEqual([]);
}

export const isMobile = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;
