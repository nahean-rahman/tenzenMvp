// Verification notifications (BR-NOT-10: verification decision / info requested / document expiring → supplier and
// Verification; BR-SUP-05: suspend / reactivate / level change → supplier; BR-NOT-14: document expiries → Super Admin).
// In-app rows are written in the caller's transaction so they commit with the decision. E-mail goes through the email
// adapter (outbox on dev/test, sandbox redirect on staging) AFTER the transaction, honouring the recipient's
// NotificationPreference for the event type (default on). A failed send never undoes the decision.
import type { DbOrTx } from "@tenzen/db";
import type { StaffRole } from "@tenzen/shared";
import { primaryBaseUrl } from "../base-url";
import { notificationEmail, sendEmail } from "../email";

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

export interface QueuedEmail {
  to: string;
  title: string;
  body: string | null;
  url: string;
}

async function emailsFor(tx: DbOrTx, users: { id: string; email: string }[], n: VerificationNotice): Promise<QueuedEmail[]> {
  if (users.length === 0) return [];
  const optedOut = new Set(
    (
      await tx.notificationPreference.findMany({
        where: { userId: { in: users.map((u) => u.id) }, eventKey: n.type, emailEnabled: false },
        select: { userId: true },
      })
    ).map((p) => p.userId),
  );
  const url = `${primaryBaseUrl()}${n.link}`;
  return users.filter((u) => !optedOut.has(u.id)).map((u) => ({ to: u.email, title: n.title, body: n.body ?? null, url }));
}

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
  if (members.length === 0) return [];
  await tx.notification.createMany({
    data: members.map((m) => ({
      userId: m.userId,
      type: n.type,
      title: n.title,
      body: n.body ?? null,
      link: n.link,
      data: { workspace: "supplier", category: "verification", ...(n.data ?? {}) },
    })),
  });
  return emailsFor(
    tx,
    members.map((m) => ({ id: m.userId, email: m.user.email })),
    n,
  );
}

/** In-app notification to every active staff member holding one of `roles` (or to the given user ids). */
export async function notifyStaff(
  tx: DbOrTx,
  target: { roles?: readonly StaffRole[]; userIds?: readonly string[] },
  n: VerificationNotice,
): Promise<number> {
  const ids = new Set(target.userIds ?? []);
  if (target.roles?.length) {
    const rows = await tx.staffRoleAssignment.findMany({
      where: { role: { in: [...target.roles] }, user: { deletedAt: null, status: "active" } },
      select: { userId: true },
    });
    for (const r of rows) ids.add(r.userId);
  }
  if (ids.size === 0) return 0;
  await tx.notification.createMany({
    data: [...ids].map((userId) => ({
      userId,
      type: n.type,
      title: n.title,
      body: n.body ?? null,
      link: n.link,
      data: { workspace: "admin", category: "verification", ...(n.data ?? {}) },
    })),
  });
  return ids.size;
}

/** Sends queued e-mails once the transaction committed. */
export async function sendQueuedEmails(emails: readonly QueuedEmail[]): Promise<void> {
  for (const e of emails) {
    try {
      await sendEmail({ to: e.to, ...notificationEmail({ title: e.title, body: e.body, url: e.url }) });
    } catch (err) {
      console.error("[verification-notify] email not sent", err instanceof Error ? err.message : err);
    }
  }
}
