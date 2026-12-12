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
// - M4 (T4-11, scope §8): BR-NOT-19 (FF_NOTIFY_EXTRA), BR-NOT-23 (FF_NOTIFY_ORDER_EVENTS) and BR-ORD-36
//   (FF_DELIVERY_CONDITION_ALERTS) order notices are sent only while their flag is on.
//
// Batched fan-out (ADR-010 item 8, T4-11 / T4-F1, performance M3 S8): every TradeContext carries a NoticeBatch. Actions
// and jobs `add()` entries; runTradeTransaction flushes the batch ONCE at the end of the transaction:
//   1. one membership read for every (company kind, company id) in the batch; the role → permission check runs in
//      memory, so each (company, permission) pair is resolved once;
//   2. one user read for every staff role audience (Operations, Finance, Super Admin) and one for named users;
//   3. one NPREF read for the whole recipient set and every event key involved (BR-NOT-17; no stored row = on);
//   4. one `createMany` for every in-app row;
//   5. the e-mails go out after commit as one outbox `createMany` (flushNotificationEmails, BR-NOT-18).
// So a batch costs a constant number of statements however many orders, companies or recipients it covers.
// `notifyTrade` (M3 user actions) runs the same flush on a batch of one, immediately, so it can report its count.
import type { DbOrTx } from "@tenzen/db";
import {
  roleGrants,
  type FlagKey,
  type NotificationCategory,
  type PermissionKey,
  type RoleCode,
  type StaffRole,
  type WorkspaceKind,
} from "@tenzen/shared";
import {
  dispatchNotification,
  eventKeyFor,
  isDefaultTemplateText,
  NOTIFICATION_TEMPLATES,
  renderTemplateText,
  type NotificationType,
  type PendingNotificationEmail,
  type Recipient,
  type TradeEscalatedParams,
} from "../notify/registry";
import { primaryBaseUrl } from "../base-url";
import type { TradeContext } from "./trade-state";

type Templates = typeof NOTIFICATION_TEMPLATES;
type ParamsOf<T extends keyof Templates> = Parameters<Templates[T]["render"]>[0];

/** The trade notification types (scope §7) and the flag that gates the proposed ones. */
export const TRADE_NOTIFICATION_FLAGS = {
  // BR-NOT-01 on ATRD-13 Release of a held inquiry (INQ-01 sends it itself when nothing is held).
  "inquiry.received": null,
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
  // B-70 (FF_TRADE_HOLD; ATRD-14 is served only while it is on): the sender of a held item closed by staff.
  "inquiry.held_closed_buyer": "FF_TRADE_HOLD",
  "inquiry.held_closed_supplier": "FF_TRADE_HOLD",
  "rfq.held_closed": "FF_TRADE_HOLD",
  "quotation.message_held_closed_buyer": "FF_TRADE_HOLD",
  "quotation.message_held_closed_supplier": "FF_TRADE_HOLD",
} as const satisfies Partial<Record<keyof Templates, FlagKey | null>>;
export type TradeNotificationType = keyof typeof TRADE_NOTIFICATION_FLAGS;

/** The M4 order and shipment notices (scope §8, T4-11) and the flag that gates the proposed ones. */
export const ORDER_NOTIFICATION_FLAGS = {
  "order.submitted_buyer": null,
  "order.submitted_supplier": null,
  "order.draft_created_buyer": null,
  "order.accepted_buyer": null,
  "order.accepted_supplier": null,
  "order.rejected_buyer": null,
  "order.rejected_supplier": null,
  "order.rejected_staff": null,
  "shipment.status": null,
  "shipment.tracking_added": null,
  "shipment.delayed_buyer": null,
  "shipment.delayed_staff": null,
  "order.delivery_confirmed_supplier": null,
  "order.delivery_confirmed_finance": null,
  "order.auto_cancelled_buyer": null,
  "order.auto_cancelled_supplier": null,
  "order.auto_confirmed_buyer": null,
  "order.auto_confirmed_supplier": null,
  "order.reminder_buyer": null,
  "shipment.reminder_supplier": null,
  "shipment.nudge_supplier": null,
  "shipment.nudge_buyer": null,
  "system.job_failed": null,
  // BR-NOT-23 (proposed, B-92).
  "order.status_changed_buyer": "FF_NOTIFY_ORDER_EVENTS",
  "order.status_changed_supplier": "FF_NOTIFY_ORDER_EVENTS",
  // BR-NOT-19 (proposed, B-36).
  "order.acceptance_warning": "FF_NOTIFY_EXTRA",
  // BR-ORD-36 (proposed, B-91).
  "order.delivery_issue_staff": "FF_DELIVERY_CONDITION_ALERTS",
  // BR-INQ-18 (proposed, B-94).
  "order.draft_ended_supplier": "FF_INQUIRY_REOPEN_ON_DRAFT_END",
} as const satisfies Partial<Record<keyof Templates, FlagKey | null>>;
export type OrderNotificationType = keyof typeof ORDER_NOTIFICATION_FLAGS;

/**
 * The M5 notices (scope §8, ADR-011 item 7) and the flag that gates the proposed ones: escalation routing (B-96), SLA
 * rule alerts (D-10 FF_SLA_ESCALATION_RULES) and bank-change alerts (B-58).
 */
export const M5_NOTIFICATION_FLAGS = {
  "payment.cleared_buyer": null,
  "payment.cleared_supplier": null,
  "payment.cleared_finance": null,
  "payment.refund_recorded_buyer": null,
  "payment.refund_recorded_supplier": null,
  "settlement.paid_supplier": null,
  "settlement.paid_buyer": null,
  "settlement.paid_finance": null,
  "settlement.failed_staff": null,
  "dispute.opened_buyer": null,
  "dispute.opened_supplier": null,
  "dispute.opened_staff": null,
  "dispute.updated_buyer": null,
  "dispute.updated_supplier": null,
  "dispute.updated_staff": null,
  "dispute.resolved_buyer": null,
  "dispute.resolved_supplier": null,
  "dispute.resolved_staff": null,
  "ticket.updated_buyer": null,
  "ticket.updated_supplier": null,
  "ticket.updated_agent": null,
  // BR-DSP-16 / BR-TKT-19 (proposed, B-96).
  "dispute.escalated_staff": "FF_ESCALATION_ROUTING",
  "ticket.escalated_staff": "FF_ESCALATION_ROUTING",
  "ticket.escalation_closed_agent": "FF_ESCALATION_ROUTING",
  // D-10 WF-081 rules.
  "ticket.sla_alert": "FF_SLA_ESCALATION_RULES",
  // BR-FIN-22 (proposed, B-58).
  "supplier.bank_changed": "FF_BANK_CHANGE_ALERTS",
} as const satisfies Partial<Record<keyof Templates, FlagKey | null>>;
export type M5NotificationType = keyof typeof M5_NOTIFICATION_FLAGS;

/** Gate of every batched notice type: trade (M3), order (M4) and M5; a registry type in none is never gated. */
const NOTICE_FLAGS: Partial<Record<NotificationType, FlagKey | null>> = {
  ...TRADE_NOTIFICATION_FLAGS,
  ...ORDER_NOTIFICATION_FLAGS,
  ...M5_NOTIFICATION_FLAGS,
};

/** True when `type` may be sent with these flags. */
export function noticeEnabled(type: NotificationType, flags: Partial<Record<FlagKey, boolean>>): boolean {
  const flag = NOTICE_FLAGS[type];
  return !flag || flags[flag] === true;
}

/** Staff by role (scope §8: Operations, Finance, Super Admin), in-app and e-mail. */
export interface StaffAudience {
  kind: "staff";
  roles: readonly StaffRole[];
}
/** Named users (active accounts only). */
export interface UsersAudience {
  kind: "users";
  userIds: readonly string[];
}
export type NoticeAudience = TradeAudience | StaffAudience | UsersAudience;

interface NoticeEntry {
  type: NotificationType;
  audience: NoticeAudience;
  params: unknown;
  data: Record<string, unknown>;
  /** M5 (contract: "Finance staff (in-app)", "Disputes staff (in-app)"): no e-mail for this entry. */
  inAppOnly: boolean;
}

/** What a flush wrote: the e-mails to send after commit and the recipients considered (before NPREF). */
export interface FlushResult {
  emails: PendingNotificationEmail[];
  recipients: number;
}

/**
 * Notices collected during one transaction (ADR-010 item 8). `add()` is synchronous and writes nothing; `flush()` writes
 * every in-app row with a constant number of statements and returns the e-mails for after commit.
 */
export class NoticeBatch {
  private entries: NoticeEntry[] = [];

  get size(): number {
    return this.entries.length;
  }

  /** Adds one notice for an audience. Gated (flag off) and held items are dropped at flush time. */
  add<T extends NotificationType>(
    type: T,
    audience: NoticeAudience,
    params: ParamsOf<T>,
    o: { held?: boolean; data?: Record<string, unknown>; inAppOnly?: boolean } = {},
  ): void {
    if (o.held) return;
    this.entries.push({ type, audience, params, data: o.data ?? {}, inAppOnly: o.inAppOnly === true });
  }

  /** Writes the batch in `tx` and empties it; returns the e-mails to send after commit. */
  async flush(tx: DbOrTx, flags: Partial<Record<FlagKey, boolean>>): Promise<PendingNotificationEmail[]> {
    return (await this.flushCounted(tx, flags)).emails;
  }

  async flushCounted(tx: DbOrTx, flags: Partial<Record<FlagKey, boolean>>): Promise<FlushResult> {
    const entries = this.entries.filter((e) => noticeEnabled(e.type, flags));
    this.entries = [];
    if (!entries.length) return { emails: [], recipients: 0 };
    const resolve = await loadRecipients(tx, entries.map((e) => e.audience));

    interface Out {
      entry: NoticeEntry;
      recipients: Recipient[];
      event: ReturnType<typeof eventKeyFor>;
      title: string;
      body: string | null;
      link: string;
      category: NotificationCategory;
      workspace: WorkspaceKind;
    }
    const outs: Out[] = [];
    let count = 0;
    for (const entry of entries) {
      const recipients = resolve(entry.audience);
      if (!recipients.length) continue;
      count += recipients.length;
      const def = NOTIFICATION_TEMPLATES[entry.type];
      const r = (def.render as (p: unknown) => { title: string; body: string | null; link: string })(entry.params);
      outs.push({ entry, recipients, event: eventKeyFor(entry.type), ...r, category: def.category, workspace: def.workspace });
    }
    if (!outs.length) return { emails: [], recipients: 0 };

    // BR-NOT-17: one preference read for every recipient and event of the batch.
    const userIds = [...new Set(outs.flatMap((o) => o.recipients.map((r) => r.userId)))];
    const events = [...new Set(outs.map((o) => o.event).filter((e): e is NonNullable<typeof e> => e !== null))];
    const prefs = events.length
      ? await tx.notificationPreference.findMany({
          where: { userId: { in: userIds }, eventKey: { in: events } },
          select: { userId: true, eventKey: true, inAppEnabled: true, emailEnabled: true },
        })
      : [];
    const pref = new Map(prefs.map((p) => [`${p.userId}|${p.eventKey}`, p]));
    // ADR-011 item 7 (NTPL-01/02): edited `notification_templates` rows override title / body per event and channel. One
    // read for the batch; rows equal to the seeded default change nothing and are skipped.
    const stored = events.length
      ? await tx.notificationTemplate.findMany({
          where: { eventKey: { in: events } },
          select: { eventKey: true, channel: true, subject: true, body: true },
        })
      : [];
    const override = new Map(
      stored.filter((t) => !isDefaultTemplateText(t.channel, t.subject, t.body)).map((t) => [`${t.eventKey}|${t.channel}`, t]),
    );
    const applyTemplate = (o: Out, channel: "in_app" | "email") => {
      const t = o.event ? override.get(`${o.event}|${channel}`) : undefined;
      if (!t) return { title: o.title, body: o.body };
      const vars = { title: o.title, body: o.body, link: o.link };
      const body = renderTemplateText(t.body, vars).trim();
      return { title: t.subject ? renderTemplateText(t.subject, vars).trim() || o.title : o.title, body: body || null };
    };

    const rows: { userId: string; type: string; title: string; body: string | null; link: string; data: object }[] = [];
    const emails: PendingNotificationEmail[] = [];
    const base = primaryBaseUrl();
    for (const o of outs) {
      for (const r of o.recipients) {
        const p = o.event ? pref.get(`${r.userId}|${o.event}`) : undefined;
        if (p?.inAppEnabled !== false) {
          const shown = applyTemplate(o, "in_app");
          rows.push({
            userId: r.userId,
            type: o.entry.type,
            title: shown.title,
            body: shown.body,
            link: o.link,
            data: { workspace: o.workspace, category: o.category, ...(o.event ? { event: o.event } : {}), ...o.entry.data },
          });
        }
        if (p?.emailEnabled !== false && !o.entry.inAppOnly) {
          const mail = applyTemplate(o, "email");
          emails.push({ to: r.email, title: mail.title, body: mail.body, url: `${base}${o.link}` });
        }
      }
    }
    if (rows.length) await tx.notification.createMany({ data: rows });
    return { emails, recipients: count };
  }
}

/**
 * Reads every recipient a set of audiences needs with at most three statements (company members, staff by role, named
 * users) and returns a resolver. Company audiences are cached per (kind, company, permission).
 */
async function loadRecipients(tx: DbOrTx, audiences: readonly NoticeAudience[]): Promise<(a: NoticeAudience) => Recipient[]> {
  const buyerIds = new Set<string>();
  const supplierIds = new Set<string>();
  const roles = new Set<StaffRole>();
  const named = new Set<string>();
  for (const a of audiences) {
    if (a.kind === "buyer") buyerIds.add(a.companyId);
    else if (a.kind === "supplier") supplierIds.add(a.companyId);
    else if (a.kind === "staff") a.roles.forEach((r) => roles.add(r));
    else if (a.kind === "users") a.userIds.forEach((u) => named.add(u));
  }
  const or = [
    ...(buyerIds.size ? [{ companyKind: "buyer" as const, buyerCompanyId: { in: [...buyerIds] } }] : []),
    ...(supplierIds.size ? [{ companyKind: "supplier" as const, supplierCompanyId: { in: [...supplierIds] } }] : []),
  ];
  const members = or.length
    ? await tx.membership.findMany({
        where: { OR: or, user: { status: "active", deletedAt: null } },
        select: { companyKind: true, buyerCompanyId: true, supplierCompanyId: true, role: true, user: { select: { id: true, email: true } } },
        orderBy: { createdAt: "asc" },
      })
    : [];
  const staff = roles.size
    ? await tx.user.findMany({
        where: { status: "active", deletedAt: null, staffRoles: { some: { role: { in: [...roles] } } } },
        select: { id: true, email: true, staffRoles: { select: { role: true } } },
        orderBy: { createdAt: "asc" },
      })
    : [];
  const users = named.size
    ? await tx.user.findMany({
        where: { id: { in: [...named] }, status: "active", deletedAt: null },
        select: { id: true, email: true },
        orderBy: { createdAt: "asc" },
      })
    : [];
  const cache = new Map<string, Recipient[]>();
  return (a) => {
    const key =
      a.kind === "staff"
        ? `staff|${[...a.roles].sort().join(",")}`
        : a.kind === "users"
          ? `users|${[...a.userIds].sort().join(",")}`
          : `${a.kind}|${a.companyId}|${a.permission}`;
    const hit = cache.get(key);
    if (hit) return hit;
    let out: Recipient[];
    if (a.kind === "staff") {
      out = staff.filter((u) => u.staffRoles.some((r) => a.roles.includes(r.role))).map((u) => ({ userId: u.id, email: u.email }));
    } else if (a.kind === "users") {
      const want = new Set(a.userIds);
      out = users.filter((u) => want.has(u.id)).map((u) => ({ userId: u.id, email: u.email }));
    } else {
      out = members
        .filter(
          (m) =>
            m.companyKind === a.kind &&
            (a.kind === "buyer" ? m.buyerCompanyId : m.supplierCompanyId) === a.companyId &&
            roleGrants(`${a.kind}.${m.role}` as RoleCode, a.permission),
        )
        .map((m) => ({ userId: m.user.id, email: m.user.email }));
    }
    // One user is notified once per notice even if several memberships match.
    out = [...new Map(out.map((r) => [r.userId, r])).values()];
    cache.set(key, out);
    return out;
  };
}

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
  // The batched path on a batch of one, flushed now so the caller gets its count (ADR-010 item 8: one code path).
  const one = new NoticeBatch();
  one.add(type, audience, params, { data: o.data });
  const { emails, recipients } = await one.flushCounted(t.tx, t.flags);
  t.queueEmails(emails);
  return recipients;
}

/**
 * B-70 (ATRD-14): one user, the sender of a held item that staff closed, told in-app only (no e-mail is queued). The
 * user must still be active. Returns 1 when a row was considered, else 0.
 */
export async function notifyTradeUser<T extends TradeNotificationType>(
  t: TradeContext,
  type: T,
  userId: string | null,
  params: ParamsOf<T>,
  o: { data?: Record<string, unknown> } = {},
): Promise<number> {
  if (!userId || !tradeNoticeEnabled(type, t.flags)) return 0;
  const u = await t.tx.user.findFirst({ where: { id: userId, status: "active", deletedAt: null }, select: { id: true, email: true } });
  if (!u) return 0;
  await dispatchNotification(t.tx, type, [{ userId: u.id, email: u.email }], params as never, o.data ?? {});
  return 1;
}

/**
 * B-75 (ATRD-08, FF_TRADE_ESCALATION): every active Super Admin gets an in-app `system.alert` (no e-mail; the B-75
 * default names in-app only). Returns the number of recipients.
 */
export async function notifyTradeEscalation(tx: DbOrTx, params: TradeEscalatedParams, data: Record<string, unknown>): Promise<number> {
  const admins = await tx.user.findMany({
    where: { status: "active", deletedAt: null, staffRoles: { some: { role: "super_admin" } } },
    select: { id: true, email: true },
    orderBy: { createdAt: "asc" },
  });
  if (!admins.length) return 0;
  await dispatchNotification(tx, "trade_case.escalated", admins.map((a) => ({ userId: a.id, email: a.email })), params, data);
  return admins.length;
}
