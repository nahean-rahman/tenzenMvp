// PERF B1/B2: the first row of cards is above the fold (2 product cards at 375, 4 on desktop; 1–3 supplier cards):
// their images load eagerly with high fetch priority, the rest stay lazy. A plain module (not "use client"), so the
// card grids on every public page can read the numbers without pulling in the search-results island and the
// "Request order" path it carries (perf M4 P1).
export const PRIORITY_CARDS = 4;
export const PRIORITY_SUPPLIER_CARDS = 3;
