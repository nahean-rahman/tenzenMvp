// Server-side page access for the Support Console screens (WF-077…084, `/support/tickets/new`, `/support/search`).
// Every page guards itself (docs/SYSTEM_ARCHITECTURE.md): the console layout already admitted the caller (sign-in
// redirect, staff 2FA step, workspace denial); the page key is checked here. A staff role without it gets
// the permission-denied state. `caps` tells the client which actions to offer and `flags` which D-10 features are on;
// hiding is a courtesy, every endpoint checks again (BR-GEN-09).
import { can, type FlagKey, type PermissionKey } from "@tenzen/shared";
import { getFlags } from "@/server/flags";
import { requireWorkspace } from "@/server/guards";

export type Caps<K extends string> = Record<K, boolean>;

export async function supportPageAccess<P extends PermissionKey, F extends FlagKey = never>(
  key: PermissionKey,
  capKeys: readonly P[],
  flagKeys: readonly F[] = [],
): Promise<
  | { ok: false; layout: boolean }
  | { ok: true; userId: string; caps: Caps<P>; flags: Caps<F> }
> {
  const r = await requireWorkspace("support");
  // Denied by the workspace guard: the layout already shows its own denial, so the page renders nothing.
  if (!r.ok) return { ok: false, layout: true };
  if (!can(r.ctx.principal, key)) return { ok: false, layout: false };
  const caps = Object.fromEntries(capKeys.map((k) => [k, can(r.ctx.principal, k)])) as Caps<P>;
  const all = flagKeys.length ? await getFlags() : null;
  const flags = Object.fromEntries(flagKeys.map((k) => [k, all ? all[k] : false])) as Caps<F>;
  return { ok: true, userId: r.ctx.user.id, caps, flags };
}

/** First value of a search param (≤ 200 characters). */
export function param(v: string | string[] | undefined): string | undefined {
  const s = Array.isArray(v) ? v[0] : v;
  return s && s.length <= 200 ? s : undefined;
}

export const TICKET_ID_RE = /^TKT-[0-9]{4,8}$/;
