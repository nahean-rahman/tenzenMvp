// B-23 (approved D-31; FF_SUPPLIER_METRICS and FF_SUPPLIER_REVIEWS on outside production): a public supplier card shows
// the CRON-11 metrics the catalogue API returns (response rate "92%", response time "≤ 9h"; "—" while a metric is not
// computed yet) and a rating only when the supplier has reviews. Shared by the WF-001 and WF-008 / WF-011 specs.
import { expect, type Locator } from "@playwright/test";

export interface CardMetrics {
  metrics?: { responseRate: number | null; avgResponseHours: number | null } | null;
  rating?: { average: number; count: number } | null;
}

/** The card shows exactly the API's metrics and rating for `s` (rendered by the shared SupplierCard). */
export async function expectCardMetrics(card: Locator, s: CardMetrics) {
  expect(s.metrics, "FF_SUPPLIER_METRICS on: the catalogue API returns the supplier's metrics").toBeTruthy();
  const { responseRate, avgResponseHours } = s.metrics!;
  await expect(card).toContainText(`Response rate${responseRate == null ? "—" : `${Math.round(responseRate)}%`}`);
  await expect(card).toContainText(
    `Response time${avgResponseHours == null ? "—" : `≤ ${Math.round(avgResponseHours)}h`}`,
  );
  const rating = card.getByTestId("supplier-card-rating");
  if (s.rating && s.rating.count > 0) await expect(rating).toContainText(`(${s.rating.count})`);
  else await expect(rating).toHaveCount(0);
}
