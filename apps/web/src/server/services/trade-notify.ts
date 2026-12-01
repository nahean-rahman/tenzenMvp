// Trade notifications (T3-09, M3 scope §7, ADR-008 item 4.7): the senders behind the trade-state module. In-app rows are
// written in the trade transaction, so a rolled-back change never notifies; e-mails are queued on the TradeContext and
// sent after commit by runTradeTransaction (BR-NOT-18 sandbox on staging; a failed send never undoes the change).
//
// Recipients are the members of one company whose role holds the event's view key (spec 12), active accounts only, and
// each recipient's NPREF switches still decide in-app and e-mail (BR-NOT-17, dispatchRendered).
// Gates:
// - BR-NOT-20 notices (proposed, B-68) are sent only while FF_NOTIFY_TRADE_EVENTS is on; off → nothing.
// - BR-NOT-21 buyer follow-up notice (proposed, B-78) only while FF_NOTIFY_INQUIRY_MESSAGES is on; off → nothing.
// - Held items (FF_TRADE_HOLD, B-70) are not notified until staff release them (ADR-008 item 8): pass `held`.
import type { DbOrTx } from "@tenzen/db";
import { roleGrants, type FlagKey, type PermissionKey, type RoleCode } from "@tenzen/shared";
import { dispatchNotification, type NOTIFICATION_TEMPLATES, type Recipient } from "../notify/registry";
import type { TradeContext } from "./trade-state";

type Templates = typeof NOTIFICATION_TEMPLATES;
type ParamsOf<T extends keyof Templates> = Parameters<Templates[T]["render"]>[0];

/** The trade notification types (scope §7) and the flag that gates the proposed ones. */
export const TRADE_NOTIFICATION_FLAGS = {
  "inquiry.replied": null,
  "inquiry.quotation_requested": null,
  "inquiry.buyer_message": "FF_NOTIFY_INQUIRY_MESSAGES",
  "rfq.matching": null,
  "quotation.received": null,
  "quotation.revision_requested": null,
  "quotation.accepted": null,
  "quotation.rejected": null,
  "order.created_buyer": null,
  "order.created_supplier": null,
  "rfq.expired_buyer": null,
  "rfq.expired_supplier": null,
  "quotation.not_selected": "FF_NOTIFY_TRADE_EVENTS",
  "quotation.withdrawn": "FF_NOTIFY_TRADE_EVENTS",
  "quotation.expired_buyer": "FF_NOTIFY_TRADE_EVENTS",
  "quotation.expired_supplier": "FF_NOTIFY_TRADE_EVENTS",
  "inquiry.closed_buyer": "FF_NOTIFY_TRADE_EVENTS",
  "inquiry.closed_supplier": "FF_NOTIFY_TRADE_EVENTS",
  "rfq.cancelled": "FF_NOTIFY_TRADE_EVENTS",
  "rfq.removed": "FF_NOTIFY_TRADE_EVENTS",
} as const satisfies Partial<Record<keyof Templates, FlagKey | null>>;
export type TradeNotificationType = keyof typeof TRADE_NOTIFICATION_FLAGS;

/** Which company's members hear about it, and the view key they must hold (scope §7). */
export interface TradeAudience {
  kind: "buyer" | "supplier";
  companyId: string;
  permission: PermissionKey;
}

/** Active members of the company whose role grants `permission`. */
export async function tradeRecipients(tx: DbOrTx, a: TradeAudience): Promise<Recipient[]> {
  const members = await tx.membership.findMany({
    where: {
      companyKind: a.kind,
      ...(a.kind === "buyer" ? { buyerCompanyId: a.companyId } : { supplierCompanyId: a.companyId }),
      user: { status: "active", deletedAt: null },
    },
    select: { role: true, user: { select: { id: true, email: true } } },
    orderBy: { createdAt: "asc" },
  });
  return members
    .filter((m) => roleGrants(`${a.kind}.${m.role}` as RoleCode, a.permission))
    .map((m) => ({ userId: m.user.id, email: m.user.email }));
}

/** True when `type` may be sent with these flags (BR-NOT-20 / BR-NOT-21 gates). */
export function tradeNoticeEnabled(type: TradeNotificationType, flags: Partial<Record<FlagKey, boolean>>): boolean {
  const flag = TRADE_NOTIFICATION_FLAGS[type];
  return flag === null || flags[flag] === true;
}

export interface NotifyTradeOptions {
  /** A held item (FF_TRADE_HOLD) is not notified until released (ADR-008 item 8). */
  held?: boolean;
  /** Extra `notifications.data` (public IDs only). */
  data?: Record<string, unknown>;
}

/**
 * Sends one trade notification inside the trade transaction: in-app rows now, e-mails queued for after commit. Returns
 * the number of recipients considered (0 when gated off, held or nobody holds the key).
 */
export async function notifyTrade<T extends TradeNotificationType>(
  t: TradeContext,
  type: T,
  audience: TradeAudience,
  params: ParamsOf<T>,
  o: NotifyTradeOptions = {},
): Promise<number> {
  if (o.held || !tradeNoticeEnabled(type, t.flags)) return 0;
  const recipients = await tradeRecipients(t.tx, audience);
  if (!recipients.length) return 0;
  const emails = await dispatchNotification(t.tx, type, recipients, params as never, o.data ?? {});
  t.queueEmails(emails);
  return recipients.length;
}
