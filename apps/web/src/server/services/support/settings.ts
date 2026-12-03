// SSET-01…04 support settings and team (WF-084, D-10 F-SUPP-09; routes behind FF_SUPPORT_SETTINGS). Business hours
// are the B-30 calendar (display only, B-101); the auto-reply is part of the D-10 feature and goes through the
// sandboxed e-mail adapter on staging (BR-NOT-18); routing `auto` needs FF_TICKET_AUTO_ROUTING (B-30). Agent queues and
// max load only drive FF_TICKET_AUTO_ROUTING. Stored in `system_settings` key `support.settings` and
// `support_agent_profiles`.
import type { DbOrTx } from "@tenzen/db";
import {
  can,
  TICKET_CATEGORIES,
  type Principal,
  type StaffRole,
  type SupportAgent,
  type SupportAgentUpdateInput,
  type SupportSettings,
  type SupportSettingsUpdateInput,
} from "@tenzen/shared";
import { actorOf, audit, type RequestMeta } from "../../audit";
import { db } from "../../db";
import { getFlags } from "../../flags";
import { notFound, validationFailed } from "../../http/errors";
import { assertWriteAllowed } from "../../http/write-gate";
import type { SessionContext } from "../../session";

export const SUPPORT_SETTINGS_KEY = "support.settings";

interface StoredSettings {
  autoReply: { enabled: boolean; subject: string | null; body: string | null };
  routing: { mode: "manual" | "auto" };
}

const DEFAULTS: StoredSettings = { autoReply: { enabled: false, subject: null, body: null }, routing: { mode: "manual" } };

/** The stored support settings merged over the defaults. */
export async function loadSupportSettings(client: DbOrTx = db()): Promise<StoredSettings> {
  const row = await client.systemSetting.findUnique({ where: { key: SUPPORT_SETTINGS_KEY }, select: { value: true } });
  const v = (row?.value ?? {}) as Partial<StoredSettings>;
  return {
    autoReply: { ...DEFAULTS.autoReply, ...(v.autoReply ?? {}) },
    routing: { mode: v.routing?.mode === "auto" ? "auto" : "manual" },
  };
}

const settingsDto = (s: StoredSettings): SupportSettings => ({
  hours: { timezone: "Asia/Dhaka", days: ["sun", "mon", "tue", "wed", "thu"], start: "09:00", end: "18:00", editable: false },
  autoReply: s.autoReply,
  routing: s.routing,
});

export async function getSupportSettings(): Promise<SupportSettings> {
  return settingsDto(await loadSupportSettings());
}

export async function updateSupportSettings(ctx: SessionContext, input: SupportSettingsUpdateInput, meta: RequestMeta): Promise<SupportSettings> {
  assertWriteAllowed(ctx);
  const flags = await getFlags();
  if (input.routing?.mode === "auto" && !flags.FF_TICKET_AUTO_ROUTING)
    throw validationFailed([{ path: "routing.mode", code: "unavailable", message: "Automatic routing is not available." }]);
  return db().$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM system_settings WHERE key = ${SUPPORT_SETTINGS_KEY} FOR UPDATE`;
    const before = await loadSupportSettings(tx);
    const next: StoredSettings = {
      autoReply: input.autoReply
        ? {
            enabled: input.autoReply.enabled,
            subject: input.autoReply.subject === undefined ? before.autoReply.subject : input.autoReply.subject || null,
            body: input.autoReply.body === undefined ? before.autoReply.body : input.autoReply.body || null,
          }
        : before.autoReply,
      routing: input.routing ?? before.routing,
    };
    if (next.autoReply.enabled && (!next.autoReply.subject || !next.autoReply.body)) {
      throw validationFailed([
        ...(!next.autoReply.subject ? [{ path: "autoReply.subject", code: "required", message: "Write the auto-reply subject." }] : []),
        ...(!next.autoReply.body ? [{ path: "autoReply.body", code: "required", message: "Write the auto-reply text." }] : []),
      ]);
    }
    await tx.systemSetting.upsert({
      where: { key: SUPPORT_SETTINGS_KEY },
      create: { key: SUPPORT_SETTINGS_KEY, value: next as object, description: "Support console settings (WF-084)", updatedById: ctx.user.id },
      update: { value: next as object, updatedById: ctx.user.id },
    });
    await audit(tx, { actor: actorOf(ctx), action: "support_settings.updated", entityType: "SystemSetting", entityId: null, entityPublicId: SUPPORT_SETTINGS_KEY, before, after: next, meta });
    return settingsDto(next);
  });
}

// ---- Team -----------------------------------------------------------------------------------------------------------

const agentSelect = {
  id: true,
  name: true,
  email: true,
  staffRoles: { select: { role: true }, orderBy: { createdAt: "asc" as const } },
  customRoles: { select: { customRole: { select: { permissions: { select: { permissionKey: true } } } } } },
  supportAgentProfile: { select: { queues: true, maxLoad: true, available: true } },
} as const;

type AgentRow = {
  id: string;
  name: string;
  email: string;
  staffRoles: { role: string }[];
  customRoles: { customRole: { permissions: { permissionKey: string }[] } }[];
  supportAgentProfile: { queues: string[]; maxLoad: number | null; available: boolean } | null;
};

/** Holds `support.tickets.work` (in any scope) through a system or custom staff role. */
function works(u: AgentRow): boolean {
  const p: Principal = {
    userId: u.id,
    staffRoles: u.staffRoles.map((r) => r.role as StaffRole),
    memberships: [],
    twoFactorVerified: true,
    customPermissions: u.customRoles.flatMap((c) => c.customRole.permissions.map((x) => x.permissionKey)) as Principal["customPermissions"],
  };
  return p.staffRoles.length > 0 && can(p, "support.tickets.work");
}

const agentDto = (u: AgentRow, open: number): SupportAgent => ({
  user: { id: u.id, name: u.name, email: u.email },
  roles: u.staffRoles.map((r) => r.role as StaffRole),
  queues: (u.supportAgentProfile?.queues ?? []).filter((q): q is (typeof TICKET_CATEGORIES)[number] => (TICKET_CATEGORIES as readonly string[]).includes(q)),
  maxLoad: u.supportAgentProfile?.maxLoad ?? null,
  available: u.supportAgentProfile?.available ?? true,
  openTickets: open,
});

async function openLoad(client: DbOrTx, ids: string[]): Promise<Map<string, number>> {
  if (!ids.length) return new Map();
  const g = await client.ticket.groupBy({ by: ["assigneeId"], where: { assigneeId: { in: ids }, status: { in: ["assigned", "pending"] } }, _count: { _all: true } });
  return new Map(g.map((x) => [x.assigneeId!, x._count._all]));
}

export async function getSupportTeam(): Promise<{ items: SupportAgent[] }> {
  const users = (await db().user.findMany({
    where: { status: "active", deletedAt: null, staffRoles: { some: {} } },
    select: agentSelect,
    orderBy: [{ name: "asc" }, { id: "asc" }],
  })) as AgentRow[];
  const agents = users.filter(works);
  const load = await openLoad(db(), agents.map((a) => a.id));
  return { items: agents.map((a) => agentDto(a, load.get(a.id) ?? 0)) };
}

export async function updateSupportAgent(ctx: SessionContext, userId: string, input: SupportAgentUpdateInput, meta: RequestMeta): Promise<SupportAgent> {
  assertWriteAllowed(ctx);
  return db().$transaction(async (tx) => {
    const u = (await tx.user.findFirst({ where: { id: userId, status: "active", deletedAt: null }, select: agentSelect })) as AgentRow | null;
    if (!u || !works(u)) throw notFound("Agent");
    const before = { queues: u.supportAgentProfile?.queues ?? [], maxLoad: u.supportAgentProfile?.maxLoad ?? null, available: u.supportAgentProfile?.available ?? true };
    const after = {
      queues: input.queues ?? before.queues,
      maxLoad: input.maxLoad === undefined ? before.maxLoad : input.maxLoad,
      available: input.available ?? before.available,
    };
    await tx.supportAgentProfile.upsert({
      where: { userId },
      create: { userId, ...after, updatedById: ctx.user.id },
      update: { ...after, updatedById: ctx.user.id },
    });
    await audit(tx, { actor: actorOf(ctx), action: "support_agent.updated", entityType: "User", entityId: userId, before, after, meta });
    const fresh = (await tx.user.findUniqueOrThrow({ where: { id: userId }, select: agentSelect })) as AgentRow;
    const load = await openLoad(tx, [userId]);
    return agentDto(fresh, load.get(userId) ?? 0);
  });
}
