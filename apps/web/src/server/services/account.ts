// ME-03 (my profile, display currency, time zone) and NPREF-01/02 (my notification matrix, BR-NOT-17). Ownership is
// always the caller (SELF); there is no other user to address. A user record has one editor, so no ADR-005 version.
import type { MeUpdateInput, NotificationPreferencesUpdateInput } from "@tenzen/shared";
import { actorOf, audit, type RequestMeta } from "../audit";
import { db } from "../db";
import { getFlags } from "../flags";
import { validationFailed } from "../http/errors";
import { assertWriteAllowed } from "../http/write-gate";
import type { SessionContext, SessionUser } from "../session";
import { meUserDto } from "./me";

// ---- ME-03 ----------------------------------------------------------------------------------------------------------

const userSelect = {
  id: true,
  email: true,
  name: true,
  emailVerified: true,
  status: true,
  phone: true,
  image: true,
  locale: true,
  currency: true,
  timezone: true,
  twoFactorEnabled: true,
  signupAccountType: true,
  createdAt: true,
} as const;

/** An IANA zone name the runtime knows (e.g. `Europe/Berlin`, `Asia/Dhaka`, `UTC`), returned in canonical form. */
export function canonicalTimeZone(tz: string): string | null {
  if (!/^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+)*$/.test(tz)) return null;
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: tz }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

export async function updateMe(ctx: SessionContext, input: MeUpdateInput, meta: RequestMeta) {
  if (input.units !== undefined) {
    // BR-ACC-16 is proposed (FF_UNIT_PREFERENCE, B-64): with the flag off there is no units setting. The column waits
    // for the flag (CTO decision D11 f), so the value is refused either way until database-engineer adds `User.units`.
    const flags = await getFlags();
    throw validationFailed([
      {
        path: "units",
        code: flags.FF_UNIT_PREFERENCE ? "not_supported" : "unavailable",
        message: flags.FF_UNIT_PREFERENCE
          ? "Units can't be saved yet. Measurements show as listed by the supplier."
          : "The units preference is not available.",
      },
    ]);
  }
  let timezone: string | undefined;
  if (input.timezone !== undefined) {
    const tz = canonicalTimeZone(input.timezone);
    if (!tz) throw validationFailed([{ path: "timezone", code: "invalid_timezone", message: "Choose a time zone from the list." }]);
    timezone = tz;
  }
  const wanted: Record<string, unknown> = {
    ...(input.name !== undefined ? { name: input.name } : {}),
    ...(input.phone !== undefined ? { phone: input.phone } : {}),
    ...(input.locale !== undefined ? { locale: input.locale } : {}),
    ...(input.currency !== undefined ? { currency: input.currency } : {}),
    ...(timezone !== undefined ? { timezone } : {}),
  };
  return db().$transaction(async (tx) => {
    const before = await tx.user.findUniqueOrThrow({ where: { id: ctx.user.id }, select: userSelect });
    const data: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(wanted)) {
      if ((before as Record<string, unknown>)[k] !== v) data[k] = v;
    }
    if (Object.keys(data).length === 0) return meUserDto(before as SessionUser);
    const after = await tx.user.update({ where: { id: ctx.user.id }, data, select: userSelect });
    await audit(tx, {
      actor: actorOf(ctx),
      action: "user.profile_updated",
      entityType: "User",
      entityId: ctx.user.id,
      before: Object.fromEntries(Object.keys(data).map((k) => [k, (before as Record<string, unknown>)[k]])),
      after: data,
      meta,
    });
    return meUserDto(after as SessionUser);
  });
}

// ---- NPREF-01 / NPREF-02 --------------------------------------------------------------------------------------------

type Audience = "buyer" | "supplier" | "staff";

/** Spec 08 §L events per audience (OpenAPI NotificationEventKey). `saved_search.alert` only with FF_SAVED_SEARCHES. */
export const AUDIENCE_EVENTS: Record<Audience, readonly string[]> = {
  buyer: [
    "inquiry.replied",
    "quotation.received",
    "order.status",
    "shipment.status",
    "payment.status",
    "dispute.status",
    "ticket.status",
    "saved_search.alert",
  ],
  supplier: [
    "inquiry.received",
    "rfq.matching",
    "quotation.decision",
    "order.status",
    "order.delivery_confirmed",
    "payment.status",
    "verification.status",
    "product.moderation",
    "dispute.status",
    "ticket.status",
  ],
  staff: [
    "order.rejected",
    "shipment.delay",
    "order.delivery_confirmed",
    "payment.status",
    "verification.status",
    "dispute.status",
    "ticket.status",
    "system.alert",
  ],
};

async function matrixRowsFor(ctx: SessionContext): Promise<{ event: string; audience: Audience }[]> {
  const flags = await getFlags();
  const audiences: Audience[] = [];
  if (ctx.memberships.some((m) => m.companyKind === "buyer")) audiences.push("buyer");
  if (ctx.memberships.some((m) => m.companyKind === "supplier")) audiences.push("supplier");
  if (ctx.isStaff) audiences.push("staff");
  return audiences.flatMap((audience) =>
    AUDIENCE_EVENTS[audience]
      .filter((event) => event !== "saved_search.alert" || flags.FF_SAVED_SEARCHES)
      .map((event) => ({ event, audience })),
  );
}

async function matrix(ctx: SessionContext) {
  const rows = await matrixRowsFor(ctx);
  const stored = await db().notificationPreference.findMany({
    where: { userId: ctx.user.id, eventKey: { in: [...new Set(rows.map((r) => r.event))] } },
    select: { eventKey: true, inAppEnabled: true, emailEnabled: true },
  });
  const byEvent = new Map(stored.map((p) => [p.eventKey, p]));
  return {
    items: rows.map((r) => {
      const p = byEvent.get(r.event);
      // Events without a stored row default to both channels on (BR-NOT-17).
      return { event: r.event, audience: r.audience, inApp: p?.inAppEnabled ?? true, email: p?.emailEnabled ?? true };
    }),
  };
}

export async function getNotificationPreferences(ctx: SessionContext) {
  return matrix(ctx);
}

export async function updateNotificationPreferences(ctx: SessionContext, input: NotificationPreferencesUpdateInput, meta: RequestMeta) {
  assertWriteAllowed(ctx); // ADR-011 item 10 layer 3 (T5-28 security S4)
  const allowed = new Set((await matrixRowsFor(ctx)).map((r) => r.event));
  const issues = input.items.flatMap((item, i) =>
    allowed.has(item.event)
      ? []
      : [{ path: `items.${i}.event`, code: "unknown_event", message: "You don't receive this notification." }],
  );
  if (issues.length) throw validationFailed(issues);
  await db().$transaction(async (tx) => {
    const existing = await tx.notificationPreference.findMany({
      where: { userId: ctx.user.id, eventKey: { in: input.items.map((i) => i.event) } },
      select: { eventKey: true, inAppEnabled: true, emailEnabled: true },
    });
    const byEvent = new Map(existing.map((p) => [p.eventKey, p]));
    const before: Record<string, { inApp: boolean; email: boolean }> = {};
    const after: Record<string, { inApp: boolean; email: boolean }> = {};
    for (const item of input.items) {
      const cur = byEvent.get(item.event);
      const old = { inApp: cur?.inAppEnabled ?? true, email: cur?.emailEnabled ?? true };
      if (old.inApp === item.inApp && old.email === item.email) continue;
      await tx.notificationPreference.upsert({
        where: { userId_eventKey: { userId: ctx.user.id, eventKey: item.event } },
        create: { userId: ctx.user.id, eventKey: item.event, inAppEnabled: item.inApp, emailEnabled: item.email },
        update: { inAppEnabled: item.inApp, emailEnabled: item.email },
      });
      before[item.event] = old;
      after[item.event] = { inApp: item.inApp, email: item.email };
    }
    if (Object.keys(after).length === 0) return;
    await audit(tx, {
      actor: actorOf(ctx),
      action: "notification_preference.updated",
      entityType: "NotificationPreference",
      entityId: ctx.user.id,
      before,
      after,
      meta,
    });
  });
  return matrix(ctx);
}
