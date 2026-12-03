// NTPL-01 / NTPL-02 (T5-12; 06 §14 "Notifications: templates per event", WF-109; ADR-011 item 7, scope S7).
// `notification_templates` hold one row per registry event key and channel; `notify/registry.ts` stays the default
// rendering and the list of allowed `{{placeholder}}` tokens, and `trade-notify.ts` applies edited rows at flush.
// - `admin.settings.notifications` (Super Admin) at the route.
// - NTPL-01 materialises a missing default row per event key and channel (the registry default text, which changes
//   nothing at flush), so the screen lists every event even on a database without the fictional seed. Not audited:
//   no behaviour changes.
// - NTPL-02: plain text; unknown tokens → 422 `unknown_placeholder`; in-app rows have no subject, e-mail rows need one;
//   `resetToDefault` restores the registry text. Audit `notification_template.updated` (before / after). BR-IMP-02
//   gate first.
import type { Prisma } from "@tenzen/db";
import { NOTIFICATION_EVENT_KEYS, type NotificationTemplateUpdateInput } from "@tenzen/shared";
import { actorOf, audit, type RequestMeta } from "../audit";
import { db } from "../db";
import { notFound, validationFailed, type ValidationIssue } from "../http/errors";
import { assertWriteAllowed } from "../http/write-gate";
import {
  DEFAULT_NOTIFICATION_TEMPLATE_TEXT,
  NOTIFICATION_TEMPLATE_PLACEHOLDERS,
  isDefaultTemplateText,
  unknownTemplatePlaceholders,
} from "../notify/registry";
import type { SessionContext } from "../session";

const CHANNELS = ["in_app", "email"] as const;
type Channel = (typeof CHANNELS)[number];

const templateInclude = { updatedBy: { select: { id: true, name: true } } } satisfies Prisma.NotificationTemplateInclude;
type TemplateRow = Prisma.NotificationTemplateGetPayload<{ include: typeof templateInclude }>;

export function notificationTemplateDto(t: TemplateRow) {
  const channel = t.channel as Channel;
  return {
    id: t.id,
    key: t.eventKey,
    eventKey: t.eventKey as (typeof NOTIFICATION_EVENT_KEYS)[number],
    channel,
    subject: t.subject,
    body: t.body,
    placeholders: [...NOTIFICATION_TEMPLATE_PLACEHOLDERS],
    isDefault: isDefaultTemplateText(channel, t.subject, t.body),
    updatedAt: t.updatedAt.toISOString(),
    updatedBy: t.updatedBy ? { id: t.updatedBy.id, name: t.updatedBy.name, kind: "staff" as const, role: null } : null,
  };
}

/** Inserts the registry default for every event key and channel that has no row yet (idempotent). */
export async function ensureDefaultTemplates(): Promise<void> {
  await db().notificationTemplate.createMany({
    skipDuplicates: true,
    data: NOTIFICATION_EVENT_KEYS.flatMap((eventKey) =>
      CHANNELS.map((channel) => ({
        eventKey,
        channel,
        subject: DEFAULT_NOTIFICATION_TEMPLATE_TEXT[channel].subject,
        body: DEFAULT_NOTIFICATION_TEMPLATE_TEXT[channel].body,
      })),
    ),
  });
}

/** NTPL-01 */
export async function listNotificationTemplates(q: { eventKey?: string; channel?: Channel; q?: string }) {
  await ensureDefaultTemplates();
  const and: Prisma.NotificationTemplateWhereInput[] = [{ eventKey: { in: [...NOTIFICATION_EVENT_KEYS] } }];
  if (q.eventKey) and.push({ eventKey: q.eventKey });
  if (q.channel) and.push({ channel: q.channel });
  if (q.q) {
    const text = q.q.trim();
    and.push({ OR: [{ eventKey: { contains: text, mode: "insensitive" } }, { subject: { contains: text, mode: "insensitive" } }] });
  }
  const rows = await db().notificationTemplate.findMany({
    where: { AND: and },
    include: templateInclude,
    orderBy: [{ eventKey: "asc" }, { channel: "asc" }],
  });
  return { items: rows.map(notificationTemplateDto) };
}

/** NTPL-02 */
export async function updateNotificationTemplate(ctx: SessionContext, id: string, input: NotificationTemplateUpdateInput, meta: RequestMeta) {
  assertWriteAllowed(ctx);
  const current = await db().notificationTemplate.findUnique({ where: { id }, include: templateInclude });
  if (!current || !(NOTIFICATION_EVENT_KEYS as readonly string[]).includes(current.eventKey)) throw notFound("Template");
  const channel = current.channel as Channel;

  const issues: ValidationIssue[] = [];
  const editing = input.subject !== undefined || input.body !== undefined;
  if (input.resetToDefault && editing) {
    issues.push({ path: "resetToDefault", code: "conflicting_fields", message: "Reset to the default or edit the text, not both." });
  }
  if (!input.resetToDefault && !editing) {
    issues.push({ path: "body", code: "required", message: "Change the subject or the body, or reset to the default." });
  }
  if (channel === "in_app" && input.subject !== undefined && input.subject !== null) {
    issues.push({ path: "subject", code: "subject_not_allowed", message: "In-app notices have no subject." });
  }
  if (channel === "email" && input.subject === null) {
    issues.push({ path: "subject", code: "required", message: "E-mail templates need a subject." });
  }
  for (const field of ["subject", "body"] as const) {
    const unknown = unknownTemplatePlaceholders(input[field] ?? null);
    if (unknown.length) {
      issues.push({
        path: field,
        code: "unknown_placeholder",
        message: `Unknown placeholder${unknown.length > 1 ? "s" : ""}: ${unknown.map((n) => `{{${n}}}`).join(", ")}. Use ${NOTIFICATION_TEMPLATE_PLACEHOLDERS.map((n) => `{{${n}}}`).join(", ")}.`,
      });
    }
  }
  if (issues.length) throw validationFailed(issues);

  const next = input.resetToDefault
    ? { subject: DEFAULT_NOTIFICATION_TEMPLATE_TEXT[channel].subject as string | null, body: DEFAULT_NOTIFICATION_TEMPLATE_TEXT[channel].body as string }
    : {
        subject: channel === "in_app" ? null : input.subject !== undefined ? input.subject : current.subject,
        body: input.body ?? current.body,
      };
  if (next.subject === current.subject && next.body === current.body) return notificationTemplateDto(current);

  const updated = await db().$transaction(async (tx) => {
    const row = await tx.notificationTemplate.update({
      where: { id },
      data: { subject: next.subject, body: next.body, updatedById: ctx.user.id },
      include: templateInclude,
    });
    await audit(tx, {
      actor: actorOf(ctx),
      action: "notification_template.updated",
      entityType: "NotificationTemplate",
      entityId: id,
      before: { eventKey: current.eventKey, channel, subject: current.subject, body: current.body },
      after: { eventKey: current.eventKey, channel, subject: row.subject, body: row.body },
      metadata: input.resetToDefault ? { resetToDefault: true } : undefined,
      meta,
    });
    return row;
  });
  return notificationTemplateDto(updated);
}
