"use client";
// BR-ACC-16 (B-64 (a), FF_UNIT_PREFERENCE): the signed-in viewer's display unit system for client components. The
// shells provide it from the server session (loadDisplayUnits); null = show units as stored (guest, or flag off).
import { createContext, useContext, type ReactNode } from "react";
import type { UnitSystem } from "@/lib/units";

const DisplayUnitsContext = createContext<UnitSystem | null>(null);

export function DisplayUnitsProvider({
  units,
  children,
}: {
  units: UnitSystem | null;
  children: ReactNode;
}) {
  return <DisplayUnitsContext.Provider value={units}>{children}</DisplayUnitsContext.Provider>;
}

/** The viewer's unit system, or null when measurements show as stored. */
export function useDisplayUnits(): UnitSystem | null {
  return useContext(DisplayUnitsContext);
}
