// Verification notifications (BR-NOT-10: verification decision / info requested / document expiring → supplier and
// Verification; BR-SUP-05: suspend / reactivate / level change → supplier; BR-NOT-14: document expiries → Super Admin).
// Delivered through the shared dispatcher (notify/registry.ts dispatchRendered): in-app rows are written in the caller's
// transaction so they commit with the decision, and each recipient's NPREF switches for the mapped event
// (NOTIFICATION_TYPE_EVENTS, e.g. `verification.status`) decide in-app and e-mail (BR-NOT-17, default on). Account
// notices (suspension, reactivation) are always delivered. E-mail goes out AFTER the transaction (outbox on dev/test,
// sandbox redirect on staging); a failed send never undoes the decision.
import type { DbOrTx } from "@tenzen/db";
import type { NotificationCategory, StaffRole } from "@tenzen/shared";
import { dispatchRendered, flushNotificationEmails, type PendingNotificationEmail } from "../notify/registry";

/** Supplier roles that handle verification (spec 12: documents write = Owner, Manager; submit = Owner). */
const VERIFICATION_ROLES = ["owner", "manager"] as const;

export interface VerificationNotice {
  type: string;
  title: string;
  body?: string | null;
  /** In-app deep link, e.g. /supplier/verification */
  link: string;
  data?: Record<string, unknown>;
}

export type QueuedEmail = PendingNotificationEmail;

const categoryOf = (n: VerificationNotice): NotificationCategory =>
  (typeof n.data?.category === "string" ? n.data.category : "verification") as NotificationCategory;

/**
 * In-app notification (and queued e-mail) to the supplier's Owners and Managers. `roles` widens the audience, e.g.
 * suspension is told to every member.
 */
export async function notifySupplierMembers(
  tx: DbOrTx,
  supplierId: string,
  n: VerificationNotice,
  roles: readonly string[] = VERIFICATION_ROLES,
): Promise<QueuedEmail[]> {
  const members = await tx.membership.findMany({
    where: {
      companyKind: "supplier",
      supplierCompanyId: supplierId,
      role: { in: [...roles] as never },
      user: { deletedAt: null, status: "active" },
    },
    select: { userId: true, user: { select: { email: true } } },
  });
  return dispatchRendered(
    tx,
    { type: n.type, title: n.title, body: n.body ?? null, link: n.link, workspace: "supplier", category: categoryOf(n) },
    members.map((m) => ({ userId: m.userId, email: m.user.email })),
    n.data ?? {},
  );
}

/**
 * In-app notification to every active staff member holding one of `roles` (or to the given user ids), honouring their
 * in-app switch. Staff work these from the console queues, so no e-mail is sent (unchanged from M1). Returns the
 * number of recipients.
 */
export async function notifyStaff(
  tx: DbOrTx,
  target: { roles?: readonly StaffRole[]; userIds?: readonly string[] },
  n: VerificationNotice,
): Promise<number> {
  const users = await tx.user.findMany({
    where: {
      deletedAt: null,
      status: "active",
      OR: [
        ...(target.roles?.length ? [{ staffRoles: { some: { role: { in: [...target.roles] } } } }] : []),
        ...(target.userIds?.length ? [{ id: { in: [...target.userIds] } }] : []),
      ],
    },
    select: { id: true, email: true },
  });
  if (users.length === 0) return 0;
  await dispatchRendered(
    tx,
    { type: n.type, title: n.title, body: n.body ?? null, link: n.link, workspace: "admin", category: categoryOf(n) },
    users.map((u) => ({ userId: u.id, email: u.email })),
    n.data ?? {},
  );
  return users.length;
}

/** Sends queued e-mails once the transaction committed. */
export async function sendQueuedEmails(emails: readonly QueuedEmail[]): Promise<void> {
  await flushNotificationEmails(emails);
}
