// Server read of the viewer's display unit system (BR-ACC-16, B-64 (a)): the stored `User.units` while
// FF_UNIT_PREFERENCE is on and someone is signed in, else null (show measurements as stored). Cached per request.
import { cache } from "react";
import { getCurrentUser } from "@/server/guards";
import { isEnabled } from "@/server/flags";
import type { UnitSystem } from "@/lib/units";

export const loadDisplayUnits = cache(async (): Promise<UnitSystem | null> => {
  try {
    const ctx = await getCurrentUser();
    if (!ctx) return null;
    return (await isEnabled("FF_UNIT_PREFERENCE")) ? ctx.user.units : null;
  } catch {
    // A failed session or flag read never blocks a page: measurements show as stored.
    return null;
  }
});
