// Supplier-facing notifications for product moderation (BR-NOT-11: product approved / rejected / changes requested →
// supplier; D-10 appeal decisions; BR-PRD-22 "warn sender"). The in-app rows are written in the caller's transaction
// so they commit with the decision; e-mail goes through the email adapter (outbox on dev/test, sandbox on staging)
// after the transaction, honouring the recipient's NotificationPreference for the event (default on).
import type { DbOrTx } from "@tenzen/db";
import { primaryBaseUrl } from "../base-url";
import { db } from "../db";
import { notificationEmail, sendEmail } from "../email";

/** Roles that work on products (spec 12 supplier.products.write / manage) and so hear about moderation outcomes. */
const PRODUCT_ROLES = ["owner", "manager", "sales"] as const;

export interface SupplierNotice {
  supplierId: string;
  type: string;
  title: string;
  body?: string | null;
  /** In-app deep link, e.g. /supplier/products/PRD-5101 */
  link: string;
  data?: Record<string, unknown>;
  /** Also notify this user even when their role is not a product role (e.g. the submitter). */
  alsoUserId?: string | null;
}

export interface PendingEmail {
  to: string;
  title: string;
  body: string | null;
  url: string;
}

/** Writes in-app notifications in `tx` and returns the e-mails to send once the transaction committed. */
export async function notifySupplier(tx: DbOrTx, n: SupplierNotice): Promise<PendingEmail[]> {
  const members = await tx.membership.findMany({
    where: {
      companyKind: "supplier",
      supplierCompanyId: n.supplierId,
      user: { deletedAt: null, status: "active" },
      OR: [{ role: { in: [...PRODUCT_ROLES] } }, ...(n.alsoUserId ? [{ userId: n.alsoUserId }] : [])],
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
      data: { workspace: "supplier", category: "products", ...(n.data ?? {}) },
    })),
  });
  const optedOut = new Set(
    (
      await tx.notificationPreference.findMany({
        where: { userId: { in: members.map((m) => m.userId) }, eventKey: n.type, emailEnabled: false },
        select: { userId: true },
      })
    ).map((p) => p.userId),
  );
  const url = `${primaryBaseUrl()}${n.link}`;
  return members
    .filter((m) => !optedOut.has(m.userId))
    .map((m) => ({ to: m.user.email, title: n.title, body: n.body ?? null, url }));
}

/** Sends the e-mails collected by notifySupplier (after commit). A failed send never undoes the decision. */
export async function flushEmails(emails: PendingEmail[]): Promise<void> {
  for (const e of emails) {
    try {
      await sendEmail({ to: e.to, ...notificationEmail({ title: e.title, body: e.body, url: e.url }) });
    } catch (err) {
      console.error("[supplier-notify] email not sent", err instanceof Error ? err.message : err);
    }
  }
}

/** Convenience for callers outside a transaction. */
export async function notifySupplierNow(n: SupplierNotice): Promise<void> {
  const emails = await db().$transaction((tx) => notifySupplier(tx, n));
  await flushEmails(emails);
}
