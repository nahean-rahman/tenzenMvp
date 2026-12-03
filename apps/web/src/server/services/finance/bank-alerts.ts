// Backend package A (T5-09; CTO D16): BR-FIN-22 (proposed, B-58) bank-detail change alerts, built behind
// FF_BANK_CHANGE_ALERTS (off). When a supplier's payout account REPLACES an existing one (SUP-04 or the registration
// `legal_bank` step), the supplier Owner and Finance members (`supplier.finance.manage`) get a `system.alert` notice
// with the old and the new account's last 4 digits only (BR-FIN-14, BR-FIN-22). The notice is written in the bank write's transaction (the batch drops it
// while the flag is off); e-mails go out after commit. Settlements keep their `bank_last4` snapshot (ADR-011 item 5).
import type { DbOrTx } from "@tenzen/db";
import type { FlagKey } from "@tenzen/shared";
import { flushNotificationEmails, type PendingNotificationEmail } from "../../notify/registry";
import { NoticeBatch } from "../trade-notify";

/** Inside the bank write transaction: queues the alert (no-op while FF_BANK_CHANGE_ALERTS is off or nothing was replaced). */
export async function queueBankChangedAlert(
  tx: DbOrTx,
  flags: Partial<Record<FlagKey, boolean>>,
  o: { supplierId: string; newLast4: string; previousLast4: string | null; replaced: boolean },
): Promise<PendingNotificationEmail[]> {
  if (!o.replaced || flags.FF_BANK_CHANGE_ALERTS !== true) return [];
  const batch = new NoticeBatch();
  batch.add("supplier.bank_changed", { kind: "supplier", companyId: o.supplierId, permission: "supplier.finance.manage" }, { bankLast4: o.newLast4, previousLast4: o.previousLast4 }, { data: {} });
  return batch.flush(tx, flags);
}

/** After commit. */
export const sendBankChangedEmails = (emails: readonly PendingNotificationEmail[]) => flushNotificationEmails(emails);
