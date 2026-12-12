/**
 * Whether WF-029 "Language & Region" shows the Units control (BR-ACC-16, B-64 (a), approved D-31). ME-03 stores
 * `User.units` since migration 20261212300000_d31_discovery_trust (review R-6 closed), so the control follows
 * FF_UNIT_PREFERENCE alone; UNITS_STORABLE stays as the explicit switch for that capability.
 */
export const UNITS_STORABLE = true;

export function unitsControlShown(features: Record<string, boolean | undefined>): boolean {
  return UNITS_STORABLE && features.FF_UNIT_PREFERENCE === true;
}
