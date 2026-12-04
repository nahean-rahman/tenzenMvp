// ADR-011 item 10 (BR-IMP-02, CTO D13): the one write gate for impersonation. Enforcement stays in three layers:
//   1. `route()` refuses every mutating method of a "view as" session except IMP-03 (http/route.ts), and records the
//      attempt with `recordRefusedWrite` (audit `impersonation.write_refused`, its own short transaction);
//   2. `can()` drops non-view keys for an impersonating principal (@tenzen/shared permissions.ts);
//   3. every state service calls `assertWriteAllowed(ctx)` first, before any lock (order-state, finance, settlement-state,
//      dispute-state, ticket-state, custom roles and every other M5 write).
// `order-access/order.ts` `assertOrderWriteAllowed` is the M4 name of the same rule and delegates here.
import { writeAudit } from "@tenzen/db";
import { db } from "../db";
import type { SessionContext } from "../session";
import { forbidden } from "./errors";

/** Anything that may carry the session's "view as" overlay (a SessionContext, an OrderCaller, …). */
export type WriteGateCaller = { impersonation?: unknown };

export const IMPERSONATION_READ_ONLY_MESSAGE = "You are viewing as another user. This session is read-only.";

/** 403 `impersonation_read_only` during a "view as" overlay; otherwise nothing. Never writes. */
export function assertWriteAllowed(ctx: WriteGateCaller): void {
  if (ctx.impersonation) throw forbidden("impersonation_read_only", IMPERSONATION_READ_ONLY_MESSAGE);
}

/**
 * Writes `impersonation.write_refused` for a refused write of a "view as" session (ADR-011 item 10): actor = the staff
 * member, target user, impersonation session id, method and route path; never the request body. Runs outside any
 * request transaction (its own statement), so the row survives the refusal. Failures are logged and swallowed: the
 * refusal itself must never turn into a 500.
 */
export async function recordRefusedWrite(
  ctx: Pick<SessionContext, "impersonation">,
  req: { method: string; url: string },
  meta: { ip: string | null; userAgent: string | null },
): Promise<void> {
  const imp = ctx.impersonation;
  if (!imp) return;
  try {
    const staff = imp.staff;
    await writeAudit(db(), {
      actor: { id: staff.user.id, role: `staff:${staff.staffRoles.join(",")}`, impersonatorId: staff.user.id },
      action: "impersonation.write_refused",
      entityType: "ImpersonationSession",
      entityId: imp.id,
      metadata: {
        impersonationId: imp.id,
        viewingAsUserId: imp.targetUserId,
        method: req.method,
        path: new URL(req.url).pathname,
      },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
  } catch (err) {
    console.error("[write-gate] impersonation.write_refused not recorded", err instanceof Error ? err.message : err);
  }
}
