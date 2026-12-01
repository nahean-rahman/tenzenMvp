// Notification template registry for the M2 senders (T2-09): INQ-01 (BR-NOT-01), CRON-09 (BR-DISC-17) and the
// requester ticket replies RTKT-04 (BR-NOT-13). Each notification `type` names the NPREF event key whose in-app and
// email switches it obeys (BR-NOT-17, NotificationEventKey in the OpenAPI contract), its NTF category and workspace,
// and a renderer for title, body and deep link. Text is plain English (BR-GEN-16) and dates are never rendered here.
// Titles (also the email subject) carry fixed text and public IDs only (security review M2 L-2): text a user typed
// (company names, ticket subjects, saved-search names, product names) goes in the body only, as a labelled, quoted
// line built by `quotedUserText` (control and format characters stripped, length capped), so nobody can put their own
// words in a Tenzen.shop-branded subject line.
//
// `dispatchNotification` writes the in-app rows in the caller's transaction (so they commit with the state change) and
// returns the emails to send after commit with `flushNotificationEmails` (email adapter: outbox on dev/test, sandbox
// redirect on staging, BR-NOT-18). A failed send never undoes the change.
import type { DbOrTx } from "@tenzen/db";
import type { NotificationCategory, WorkspaceKind } from "@tenzen/shared";
import { primaryBaseUrl } from "../base-url";
import { notificationEmail, sendEmail } from "../email";

/** components/schemas/NotificationEventKey values the senders map to (BR-NOT-17 matrix rows, NPREF-01). */
export type NotificationEventKey =
  | "inquiry.received"
  | "saved_search.alert"
  | "ticket.status"
  | "product.moderation"
  | "verification.status";

interface Rendered {
  title: string;
  body: string | null;
  /** In-app deep link (path), also the email "Open" link. */
  link: string;
}

interface TemplateDef<P> {
  event: NotificationEventKey;
  category: NotificationCategory;
  workspace: WorkspaceKind;
  render: (p: P) => Rendered;
}

export interface InquiryReceivedParams {
  inquiryPublicId: string;
  buyerCompanyName: string;
  productName: string | null;
}
export interface SavedSearchMatchesParams {
  savedSearchId: string;
  searchName: string;
  newMatches: number;
  /** The run hit ALERT_MAX_MATCHES_PER_RUN, so there may be more: shown as "240+" (reviewer R-8). */
  capped?: boolean;
}
export interface TicketReplyParams {
  ticketPublicId: string;
  subject: string;
  /** Who should open it: the assigned agent / Support queue (support console). */
  audience: "support";
}

/** Longest user-typed value quoted in a notification body (security review M2 L-2). */
export const QUOTED_TEXT_MAX = 80;

/**
 * A user-typed value for a notification body: control (\p{Cc}) and format (\p{Cf}, e.g. bidi overrides) characters
 * removed, whitespace collapsed, capped at QUOTED_TEXT_MAX characters (with an ellipsis), in typographic quotes.
 */
export function quotedUserText(value: string, max = QUOTED_TEXT_MAX): string {
  const clean = value
    .replace(/[\p{Cc}\p{Cf}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  const chars = [...clean];
  const capped = chars.length > max ? `${chars.slice(0, max - 1).join("").trimEnd()}…` : clean;
  return `“${capped}”`;
}

/** `Label: “value”` lines for a notification body; null when there is nothing to show. */
function labelledLines(lines: readonly [label: string, value: string | null | undefined][]): string | null {
  const out = lines.filter(([, v]) => v && v.trim()).map(([label, v]) => `${label}: ${quotedUserText(v!)}`);
  return out.length ? out.join("\n") : null;
}

/** Registry: notification `type` → event key, category, workspace and template. */
export const NOTIFICATION_TEMPLATES = {
  // BR-NOT-01: new inquiry → supplier members holding supplier.inquiries.view (INQ-01). The supplier inbox ships in
  // M3; until then the link opens the supplier inquiries route that M3 builds (WF-016).
  "inquiry.received": {
    event: "inquiry.received",
    category: "inquiries",
    workspace: "supplier",
    render: (p: InquiryReceivedParams) => ({
      title: `New inquiry ${p.inquiryPublicId}`,
      body: labelledLines([
        ["From", p.buyerCompanyName],
        ["Product", p.productName],
      ]),
      link: `/supplier/inquiries/${p.inquiryPublicId}`,
    }),
  } satisfies TemplateDef<InquiryReceivedParams>,
  // BR-DISC-17 (proposed, FF_SAVED_SEARCHES): daily alert for a saved search with new public matches (CRON-09).
  "saved_search.new_matches": {
    event: "saved_search.alert",
    category: "products",
    workspace: "buyer",
    render: (p: SavedSearchMatchesParams) => ({
      title: `${p.newMatches}${p.capped ? "+" : ""} new ${p.newMatches === 1 && !p.capped ? "product matches" : "products match"} your saved search`,
      body: labelledLines([["Saved search", p.searchName]]),
      link: `/buyer/saved?tab=searches&search=${encodeURIComponent(p.savedSearchId)}`,
    }),
  } satisfies TemplateDef<SavedSearchMatchesParams>,
  // BR-NOT-13: requester replied on a ticket → assignee (if any) and Support (RTKT-04).
  "ticket.requester_replied": {
    event: "ticket.status",
    category: "tickets",
    workspace: "support",
    render: (p: TicketReplyParams) => ({
      title: `New reply on ${p.ticketPublicId}`,
      body: labelledLines([["Subject", p.subject]]),
      link: `/${p.audience}/tickets/${p.ticketPublicId}`,
    }),
  } satisfies TemplateDef<TicketReplyParams>,
} as const;

export type NotificationType = keyof typeof NOTIFICATION_TEMPLATES;

/**
 * The one table from a notification `type` (notifications.type) to the NPREF event key whose in-app and email switches
 * govern it (BR-NOT-17). Registry templates contribute their own `event`; the M1 senders (product moderation BR-NOT-11,
 * verification BR-NOT-10 / BR-SUP-05, document expiry BR-NOT-14, BR-PRD-22 warning) are listed here. `null` marks
 * account notices that are not in the matrix and are always delivered (NPREF-01: security and account e-mails).
 * A type missing from the table is a programming error (`eventKeyFor` throws), so a new sender can't bypass NPREF.
 */
export const NOTIFICATION_TYPE_EVENTS: Readonly<Record<string, NotificationEventKey | null>> = {
  ...Object.fromEntries(Object.entries(NOTIFICATION_TEMPLATES).map(([type, def]) => [type, def.event])),
  // Product moderation outcomes and D-10 appeal decisions (supplier).
  "product.approved": "product.moderation",
  "product.rejected": "product.moderation",
  "product.changes_requested": "product.moderation",
  "product.revision_approved": "product.moderation",
  "product.revision_rejected": "product.moderation",
  "product.revision_changes_requested": "product.moderation",
  "product.appeal_overturned": "product.moderation",
  "product.appeal_upheld": "product.moderation",
  "product.flag_warning": "product.moderation",
  // Verification decisions, level changes and document expiry (supplier and staff).
  "verification.approved": "verification.status",
  "verification.rejected": "verification.status",
  "verification.re_review_rejected": "verification.status",
  "verification.info_requested": "verification.status",
  "verification.level_changed": "verification.status",
  "document.expiring": "verification.status",
  "document.expired": "verification.status",
  "verification.document_renewed": "verification.status",
  "verification.documents_expiry": "verification.status",
  "verification.case_assigned": "verification.status",
  "verification.case_escalated": "verification.status",
  "verification.case_reopened": "verification.status",
  "verification.case_submitted": "verification.status",
  "verification.case_resubmitted": "verification.status",
  // Account status of the company (BR-SUP-05): an account notice, always sent.
  "account.supplier_suspended": null,
  "account.supplier_reactivated": null,
};

/** NPREF event key for a notification type; null = account notice (always delivered). Unknown types throw. */
export function eventKeyFor(type: string): NotificationEventKey | null {
  if (!Object.prototype.hasOwnProperty.call(NOTIFICATION_TYPE_EVENTS, type)) {
    throw new Error(`notification type ${type} has no NPREF event mapping (notify/registry.ts NOTIFICATION_TYPE_EVENTS)`);
  }
  return NOTIFICATION_TYPE_EVENTS[type]!;
}
type ParamsOf<T extends NotificationType> = Parameters<
  (typeof NOTIFICATION_TEMPLATES)[T]["render"]
>[0];

export interface Recipient {
  userId: string;
  email: string;
}

export interface PendingNotificationEmail {
  to: string;
  title: string;
  body: string | null;
  url: string;
}

/** A notice whose text the sender already rendered (M1 senders); `type` must be in NOTIFICATION_TYPE_EVENTS. */
export interface RenderedNotice {
  type: string;
  title: string;
  body?: string | null;
  link: string;
  category: NotificationCategory;
  workspace: WorkspaceKind;
}

/**
 * Writes one in-app notification per recipient whose `inAppEnabled` switch for the notice's event is on, and returns
 * the emails for recipients whose `emailEnabled` switch is on (BR-NOT-17; no stored row = both on; account notices
 * without an event are always delivered). Duplicate recipients are notified once. `data` is merged into the row's data.
 */
export async function dispatchRendered(
  tx: DbOrTx,
  notice: RenderedNotice,
  recipients: readonly Recipient[],
  data: Record<string, unknown> = {},
): Promise<PendingNotificationEmail[]> {
  const unique = [...new Map(recipients.map((r) => [r.userId, r])).values()];
  if (unique.length === 0) return [];
  const event = eventKeyFor(notice.type);
  const prefs = event
    ? await tx.notificationPreference.findMany({
        where: { userId: { in: unique.map((r) => r.userId) }, eventKey: event },
        select: { userId: true, inAppEnabled: true, emailEnabled: true },
      })
    : [];
  const pref = new Map(prefs.map((p) => [p.userId, p]));
  const inApp = unique.filter((r) => pref.get(r.userId)?.inAppEnabled !== false);
  if (inApp.length) {
    await tx.notification.createMany({
      data: inApp.map((r) => ({
        userId: r.userId,
        type: notice.type,
        title: notice.title,
        body: notice.body ?? null,
        link: notice.link,
        data: { workspace: notice.workspace, category: notice.category, ...(event ? { event } : {}), ...data },
      })),
    });
  }
  const url = `${primaryBaseUrl()}${notice.link}`;
  return unique
    .filter((r) => pref.get(r.userId)?.emailEnabled !== false)
    .map((r) => ({ to: r.email, title: notice.title, body: notice.body ?? null, url }));
}

/** Registry templates (M2 senders): renders `type` with `params` and delivers it through dispatchRendered. */
export async function dispatchNotification<T extends NotificationType>(
  tx: DbOrTx,
  type: T,
  recipients: readonly Recipient[],
  params: ParamsOf<T>,
  data: Record<string, unknown> = {},
): Promise<PendingNotificationEmail[]> {
  const def = NOTIFICATION_TEMPLATES[type];
  const rendered = (def.render as (p: ParamsOf<T>) => Rendered)(params);
  return dispatchRendered(tx, { type, ...rendered, category: def.category, workspace: def.workspace }, recipients, data);
}

/** Sends the emails returned by dispatchNotification, after the transaction committed. Failures are logged only. */
export async function flushNotificationEmails(
  emails: readonly PendingNotificationEmail[],
): Promise<void> {
  for (const e of emails) {
    try {
      await sendEmail({
        to: e.to,
        ...notificationEmail({ title: e.title, body: e.body, url: e.url }),
      });
    } catch (err) {
      console.error("[notify] email not sent", err instanceof Error ? err.message : err);
    }
  }
}
