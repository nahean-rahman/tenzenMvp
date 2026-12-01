/**
 * Whether WF-029 "Language & Region" shows the Units control (BR-ACC-16, B-64). FF_UNIT_PREFERENCE alone is not
 * enough: the user record has no stored units yet, so ME-03 refuses `units` even with the flag on (review R-6,
 * KNOWN_ISSUES). Flip UNITS_STORABLE when the field ships; until then the control never shows.
 */
export const UNITS_STORABLE = false;

export function unitsControlShown(features: Record<string, boolean | undefined>): boolean {
  return UNITS_STORABLE && features.FF_UNIT_PREFERENCE === true;
}
