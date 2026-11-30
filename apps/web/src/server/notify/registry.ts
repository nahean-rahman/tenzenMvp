// Notification template registry for the M2 senders (T2-09): INQ-01 (BR-NOT-01), CRON-09 (BR-DISC-17) and the
// requester ticket replies RTKT-04 (BR-NOT-13). Each notification `type` names the NPREF event key whose in-app and
// email switches it obeys (BR-NOT-17, NotificationEventKey in the OpenAPI contract), its NTF category and workspace,
// and a renderer for title, body and deep link. Text is plain English (BR-GEN-16), carries no free text a user typed
// (no PII in titles), and dates are never rendered here.
//
// `dispatchNotification` writes the in-app rows in the caller's transaction (so they commit with the state change) and
// returns the emails to send after commit with `flushNotificationEmails` (email adapter: outbox on dev/test, sandbox
// redirect on staging, BR-NOT-18). A failed send never undoes the change.
import type { DbOrTx } from "@tenzen/db";
import type { NotificationCategory, WorkspaceKind } from "@tenzen/shared";
import { primaryBaseUrl } from "../base-url";
import { notificationEmail, sendEmail } from "../email";

/** components/schemas/NotificationEventKey values used by the M2 senders. */
export type NotificationEventKey = "inquiry.received" | "saved_search.alert" | "ticket.status";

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
}
export interface TicketReplyParams {
  ticketPublicId: string;
  subject: string;
  /** Who should open it: the assigned agent / Support queue (support console). */
  audience: "support";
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
      title: `New inquiry ${p.inquiryPublicId} from ${p.buyerCompanyName}`,
      body: p.productName ? `About ${p.productName}.` : null,
      link: `/supplier/inquiries/${p.inquiryPublicId}`,
    }),
  } satisfies TemplateDef<InquiryReceivedParams>,
  // BR-DISC-17 (proposed, FF_SAVED_SEARCHES): daily alert for a saved search with new public matches (CRON-09).
  "saved_search.new_matches": {
    event: "saved_search.alert",
    category: "products",
    workspace: "buyer",
    render: (p: SavedSearchMatchesParams) => ({
      title: `${p.newMatches} new ${p.newMatches === 1 ? "product matches" : "products match"} “${p.searchName}”`,
      body: null,
      link: `/buyer/saved?tab=searches&search=${encodeURIComponent(p.savedSearchId)}`,
    }),
  } satisfies TemplateDef<SavedSearchMatchesParams>,
  // BR-NOT-13: requester replied on a ticket → assignee (if any) and Support (RTKT-04).
  "ticket.requester_replied": {
    event: "ticket.status",
    category: "tickets",
    workspace: "support",
    render: (p: TicketReplyParams) => ({
      title: `New reply on ${p.ticketPublicId}: ${p.subject}`,
      body: null,
      link: `/${p.audience}/tickets/${p.ticketPublicId}`,
    }),
  } satisfies TemplateDef<TicketReplyParams>,
} as const;

export type NotificationType = keyof typeof NOTIFICATION_TEMPLATES;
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

/**
 * Writes one in-app notification per recipient whose `inAppEnabled` switch for the event is on, and returns the
 * emails for recipients whose `emailEnabled` switch is on (BR-NOT-17; no stored row = both on). Duplicate recipients
 * are notified once. `data` is merged into the row's data (ids only, never free text).
 */
export async function dispatchNotification<T extends NotificationType>(
  tx: DbOrTx,
  type: T,
  recipients: readonly Recipient[],
  params: ParamsOf<T>,
  data: Record<string, unknown> = {},
): Promise<PendingNotificationEmail[]> {
  const unique = [...new Map(recipients.map((r) => [r.userId, r])).values()];
  if (unique.length === 0) return [];
  const def = NOTIFICATION_TEMPLATES[type];
  const rendered = (def.render as (p: ParamsOf<T>) => Rendered)(params);
  const prefs = await tx.notificationPreference.findMany({
    where: { userId: { in: unique.map((r) => r.userId) }, eventKey: def.event },
    select: { userId: true, inAppEnabled: true, emailEnabled: true },
  });
  const pref = new Map(prefs.map((p) => [p.userId, p]));
  const inApp = unique.filter((r) => pref.get(r.userId)?.inAppEnabled !== false);
  if (inApp.length) {
    await tx.notification.createMany({
      data: inApp.map((r) => ({
        userId: r.userId,
        type,
        title: rendered.title,
        body: rendered.body,
        link: rendered.link,
        data: { workspace: def.workspace, category: def.category, event: def.event, ...data },
      })),
    });
  }
  const url = `${primaryBaseUrl()}${rendered.link}`;
  return unique
    .filter((r) => pref.get(r.userId)?.emailEnabled !== false)
    .map((r) => ({ to: r.email, title: rendered.title, body: rendered.body, url }));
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
