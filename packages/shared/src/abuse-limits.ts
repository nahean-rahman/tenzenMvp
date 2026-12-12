// B-67 abuse limits (security M2 L-6 / L-7; approved D-31, built without a flag): caps on per-user saved searches and
// on daily inquiries, answered with 429 RATE_LIMITED and a clear message (docs/API_REFERENCE.md "Errors").

/** B-67 (a): saved searches one user may keep (SAVE-05), and how many of them may send alerts (SAVE-05/06). */
export const SAVED_SEARCH_LIMITS = { total: 25, withAlerts: 10 } as const;

/**
 * B-67 (b): inquiries (INQ-01) per buyer company per day, and per buyer company and supplier per day. "Per day" is a
 * rolling 24-hour window, so the limit cannot be doubled around midnight.
 */
export const INQUIRY_DAILY_LIMITS = { perBuyer: 50, perBuyerSupplier: 5, windowSeconds: 24 * 60 * 60 } as const;
