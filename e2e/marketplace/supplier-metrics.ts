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

export interface DetailMetrics {
  responseRate: number | null;
  avgResponseHours: number | null;
  onTimeRate: number | null;
}

/**
 * The PDP supplier rail (WF-006) and the profile trust panel (WF-009) show the three CATL-03 / CATL-06 metrics as the
 * API returns them: "—" while CRON-11 has not computed one yet, the value once it has (staging computes them daily).
 */
export async function expectDetailMetrics(panel: Locator, m: DetailMetrics | null | undefined) {
  expect(m, "FF_SUPPLIER_METRICS on: the API returns the supplier's metrics").toBeTruthy();
  const pct = (v: number | null) => (v == null ? "—" : `${Math.round(v)}%`);
  await expect(panel).toContainText(`Response rate${pct(m!.responseRate)}`);
  await expect(panel).toContainText(
    `Response time${m!.avgResponseHours == null ? "—" : `≤ ${Math.round(m!.avgResponseHours)}h`}`,
  );
  await expect(panel).toContainText(`On-time delivery${pct(m!.onTimeRate)}`);
}
