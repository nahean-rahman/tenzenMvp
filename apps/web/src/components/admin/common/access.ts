// Server-side page access for the M1 admin screens. Every page guards itself (the layout already admitted the caller
// to the Admin console, incl. staff 2FA): `requirePermission` redirects visitors to /admin/sign-in?next= and staff
// without 2FA in this session to the 2FA step; a staff role without the page key gets the permission-denied state.
// `caps` tells the client which actions to offer. Hiding is a courtesy: every endpoint checks again (BR-GEN-09).
import { can, type FlagKey, type PermissionKey } from "@tenzen/shared";
import { getFlags } from "@/server/flags";
import { requirePermission } from "@/server/guards";

export type Caps<K extends string> = Record<K, boolean>;

export async function adminPageAccess<P extends PermissionKey, F extends FlagKey = never>(
  key: PermissionKey,
  capKeys: readonly P[],
  flagKeys: readonly F[] = [],
): Promise<
  | { ok: false }
  | { ok: true; userId: string; caps: Caps<P>; flags: Caps<F>; staffRoles: readonly string[] }
> {
  const r = await requirePermission("admin", key);
  if (!r.ok) return { ok: false };
  const caps = Object.fromEntries(capKeys.map((k) => [k, can(r.ctx.principal, k)])) as Caps<P>;
  const all = flagKeys.length ? await getFlags() : null;
  const flags = Object.fromEntries(flagKeys.map((k) => [k, all ? all[k] : false])) as Caps<F>;
  return { ok: true, userId: r.ctx.user.id, caps, flags, staffRoles: r.ctx.principal.staffRoles };
}

/** First value of a search param. */
export function param(v: string | string[] | undefined): string | undefined {
  const s = Array.isArray(v) ? v[0] : v;
  return s && s.length <= 200 ? s : undefined;
}
