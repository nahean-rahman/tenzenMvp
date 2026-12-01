// Supplier-facing notifications for product moderation (BR-NOT-11: product approved / rejected / changes requested →
// supplier; D-10 appeal decisions). Delivered through the shared dispatcher (notify/registry.ts dispatchRendered): the
// in-app rows are written in the caller's transaction so they commit with the decision, and each recipient's NPREF
// switches for the mapped event (`product.moderation`, NOTIFICATION_TYPE_EVENTS) decide in-app and e-mail (BR-NOT-17,
// default on). E-mail goes out after commit (outbox on dev/test, sandbox on staging, BR-NOT-18).
import type { DbOrTx } from "@tenzen/db";
import { db } from "../db";
import { dispatchRendered, flushNotificationEmails, type PendingNotificationEmail } from "../notify/registry";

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

export type PendingEmail = PendingNotificationEmail;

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
  return dispatchRendered(
    tx,
    { type: n.type, title: n.title, body: n.body ?? null, link: n.link, workspace: "supplier", category: "products" },
    members.map((m) => ({ userId: m.userId, email: m.user.email })),
    n.data ?? {},
  );
}

/** Sends the e-mails collected by notifySupplier (after commit). A failed send never undoes the decision. */
export async function flushEmails(emails: PendingEmail[]): Promise<void> {
  await flushNotificationEmails(emails);
}

/** Convenience for callers outside a transaction. */
export async function notifySupplierNow(n: SupplierNotice): Promise<void> {
  const emails = await db().$transaction((tx) => notifySupplier(tx, n));
  await flushEmails(emails);
}
