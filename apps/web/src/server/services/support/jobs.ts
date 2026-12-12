// CRON-07 `ticket-sla` (07 "SLA events", BR-TKT-03, BR-TKT-05, ADR-011 item 8; T5-11). A pure function of the `at`
// clock the route passes (now(), or the `now` query parameter in development / test only). Per run:
//   1. SLA stamps: Open / Assigned tickets whose indicator (shared `slaState` via ticketSlaDto) is at risk or breached
//      get `sla_at_risk_at` / `sla_breached_at` stamped once; a first response past `first_response_due` sets
//      `first_response_breached` once. Each stamp writes a system `ticket_events` row and its audit row. Reads never
//      depend on these stamps.
//   2. Auto-close: Resolved tickets with `resolved_at ≤ at − 5 d` and no requester message since → Closed
//      (`auto_close`, system; `ticket.auto_closed`; BR-NOT-13 notice to the requester).
//   3. Only with FF_SLA_ESCALATION_RULES on (D-10): enabled escalation rules in `position` order, at most once per
//      ticket and rule (`escalation_rule.applied` audit rows are the record).
// Shape as CRON-04/05 (ADR-010 item 7): batches of 50 in one runTradeTransaction each, rows selected after a cursor and
// locked `FOR UPDATE SKIP LOCKED` (lockTickets) and re-checked under the lock; at most 20 batches per phase and a 40 s
// budget; a timed-out batch stops the phase (taken on the next run); any other failure rolls its batch back, sends one
// `system.job_failed` alert to Super Admins (BR-NOT-14) and the route answers 500. Idempotent: stamped, closed or
// applied rows are never selected again.
import { Prisma, type PrismaClient } from "@tenzen/db";
import { SLA_AT_RISK_SHARE, type MachineFlags, type StaffRole, type TicketEscalationTarget, type TicketPriority } from "@tenzen/shared";
import { audit, SYSTEM_ACTOR } from "../../audit";
import { db } from "../../db";
import { getFlags } from "../../flags";
import { ApiError } from "../../http/errors";
import type { CronResult } from "../document-expiry";
import { systemCaller } from "../order-state/events";
import { alertJobFailure } from "../order-jobs";
import {
  lockTickets,
  moveTicket,
  notifySlaRule,
  notifyTicketAssignee,
  notifyTicketRequester,
  ticketSlaDto,
  writeTicketEvent,
  type LockedTicket,
} from "../ticket-state";
import { runTradeTransaction, type TradeContext } from "../trade-state";
import { rederivedDueDates } from "./common";
import { EFFECTIVE_DUE_SQL } from "./sla-sql";
import { ticketCategoryInSql } from "../tickets";

export const TICKET_SLA_JOB = "ticket-sla";
export const TICKET_JOB_BATCH = 50;
export const MAX_TICKET_JOB_BATCHES = 20;
export const TICKET_JOB_BUDGET_MS = 40_000;
/** BR-TKT-05: a Resolved ticket closes after this many days without a reply. */
export const AUTO_CLOSE_DAYS = 5;
const DAY_MS = 86_400_000;
const HOUR = 3_600_000;
const MAX_AFFECTED_IDS = 500;

export interface TicketJobOptions {
  batchSize?: number;
  maxBatches?: number;
  budgetMs?: number;
  wallClock?: () => number;
  client?: PrismaClient;
  /** Test seam: runs inside the batch transaction before each row action. */
  beforeRow?: (t: TradeContext, ticket: LockedTicket) => Promise<void>;
}

interface BatchResult {
  selected: number;
  lastId: string | null;
  affected: string[];
}

const isConcurrentUpdate = (e: unknown) =>
  e instanceof ApiError && e.code === "CONFLICT" && (e.details as { reason?: unknown } | undefined)?.reason === "concurrent_update";

type Batch = (t: TradeContext, afterId: string | null, limit: number) => Promise<BatchResult>;

async function runPhase(batch: Batch, at: Date, flags: MachineFlags, o: TicketJobOptions, deadline: () => boolean, out: { processed: number; affected: string[] }) {
  const limit = o.batchSize ?? TICKET_JOB_BATCH;
  let cursor: string | null = null;
  for (let i = 0; i < (o.maxBatches ?? MAX_TICKET_JOB_BATCHES); i += 1) {
    if (deadline()) break;
    let r: BatchResult;
    try {
      r = await runTradeTransaction((t) => batch(t, cursor, limit), { flags, at, client: o.client });
    } catch (e) {
      if (isConcurrentUpdate(e)) break;
      throw e;
    }
    out.processed += r.selected;
    out.affected.push(...r.affected);
    if (r.selected < limit || !r.lastId) break;
    cursor = r.lastId;
  }
}

const after = (afterId: string | null) => (afterId ? Prisma.sql`AND id > ${afterId}::uuid` : Prisma.empty);

// ---- 1. SLA stamps --------------------------------------------------------------------------------------------------

function slaStampCandidatesSql(at: Date): Prisma.Sql {
  const due = EFFECTIVE_DUE_SQL;
  return Prisma.sql`status IN ('open', 'assigned') AND (
      (${due} IS NOT NULL AND sla_breached_at IS NULL AND ${due} < ${at}::timestamptz)
   OR (${due} IS NOT NULL AND sla_at_risk_at IS NULL AND sla_breached_at IS NULL
       AND (${due} - ${at}::timestamptz) <= (${due} - created_at) * ${SLA_AT_RISK_SHARE}::float8)
   OR (NOT first_response_breached AND first_responded_at IS NULL AND first_response_due IS NOT NULL AND first_response_due < ${at}::timestamptz))`;
}

function slaBatch(o: TicketJobOptions): Batch {
  return async (t, afterId, limit) => {
    const ids = await t.tx.$queryRaw<{ id: string }[]>`
      SELECT id::text AS id FROM tickets WHERE ${slaStampCandidatesSql(t.at)} ${after(afterId)} ORDER BY id LIMIT ${limit}`;
    const affected: string[] = [];
    const locked = await lockTickets(t, ids.map((r) => r.id), { skipLocked: true });
    for (const tk of locked) {
      if (tk.status !== "open" && tk.status !== "assigned") continue;
      await o.beforeRow?.(t, tk);
      const row = await t.tx.ticket.findUniqueOrThrow({ where: { id: tk.id } });
      const sla = ticketSlaDto(row, t.at);
      const data: Prisma.TicketUpdateInput = {};
      const stamps: ("sla_at_risk" | "sla_breached" | "first_response_breached")[] = [];
      if (sla.indicator === "breached" && !row.slaBreachedAt) {
        data.slaBreachedAt = t.at;
        stamps.push("sla_breached");
      } else if (sla.indicator === "at_risk" && !row.slaAtRiskAt && !row.slaBreachedAt) {
        data.slaAtRiskAt = t.at;
        stamps.push("sla_at_risk");
      }
      if (!row.firstResponseBreached && row.firstRespondedAt === null && row.firstResponseDue && row.firstResponseDue.getTime() < t.at.getTime()) {
        data.firstResponseBreached = true;
        stamps.push("first_response_breached");
      }
      if (!stamps.length) continue;
      await t.tx.ticket.update({ where: { id: tk.id }, data });
      for (const kind of stamps) {
        await audit(t.tx, {
          actor: SYSTEM_ACTOR,
          action: `ticket.${kind}`,
          entityType: "Ticket",
          entityId: tk.id,
          entityPublicId: tk.publicId,
          after: { status: tk.status, priority: tk.priority, firstResponseDue: sla.firstResponseDue, resolutionDue: sla.resolutionDue },
          metadata: { job: TICKET_SLA_JOB },
        });
        await writeTicketEvent(t, { ticketId: tk.id, kind, party: systemCaller().party, visibility: "staff", metadata: { firstResponseDue: sla.firstResponseDue, resolutionDue: sla.resolutionDue } });
      }
      affected.push(tk.publicId);
    }
    return { selected: ids.length, lastId: ids.at(-1)?.id ?? null, affected };
  };
}

// ---- 2. Auto-close --------------------------------------------------------------------------------------------------

function autoCloseBatch(o: TicketJobOptions): Batch {
  return async (t, afterId, limit) => {
    const cutoff = new Date(t.at.getTime() - AUTO_CLOSE_DAYS * DAY_MS);
    const ids = await t.tx.$queryRaw<{ id: string }[]>`
      SELECT id::text AS id FROM tickets
       WHERE status = 'resolved' AND resolved_at <= ${cutoff}::timestamptz ${after(afterId)}
       ORDER BY id LIMIT ${limit}`;
    const affected: string[] = [];
    const locked = await lockTickets(t, ids.map((r) => r.id), { skipLocked: true });
    for (const tk of locked) {
      if (tk.status !== "resolved") continue;
      const row = await t.tx.ticket.findUniqueOrThrow({ where: { id: tk.id }, select: { resolvedAt: true } });
      if (!row.resolvedAt || row.resolvedAt.getTime() > cutoff.getTime()) continue;
      const replied = await t.tx.ticketMessage.count({ where: { ticketId: tk.id, senderId: tk.requesterId, createdAt: { gt: row.resolvedAt } } });
      if (replied > 0) continue;
      await o.beforeRow?.(t, tk);
      await moveTicket(t, tk, { to: "closed", action: "auto_close", caller: systemCaller(), metadata: { job: TICKET_SLA_JOB, resolvedAt: row.resolvedAt.toISOString() } });
      const target = { publicId: tk.publicId, subject: tk.subject, status: tk.status, requesterId: tk.requesterId, companyKind: tk.companyKind, assigneeId: tk.assigneeId };
      notifyTicketRequester(t, target, "status");
      notifyTicketAssignee(t, target, "status");
      affected.push(tk.publicId);
    }
    return { selected: ids.length, lastId: ids.at(-1)?.id ?? null, affected };
  };
}

// ---- 3. Escalation rules (FF_SLA_ESCALATION_RULES) ------------------------------------------------------------------

type Rule = Prisma.EscalationRuleGetPayload<object>;
const RAISE: Record<TicketPriority, TicketPriority> = { low: "medium", medium: "high", high: "urgent", urgent: "urgent" };

function ruleMatchSql(rule: Rule, at: Date): Prisma.Sql {
  const due = EFFECTIVE_DUE_SQL;
  const parts: Prisma.Sql[] = [];
  if (rule.trigger === "open_for_hours") {
    parts.push(Prisma.sql`status IN ('open', 'assigned', 'pending') AND created_at <= ${new Date(at.getTime() - (rule.openForHours ?? 0) * HOUR)}::timestamptz`);
  } else if (rule.trigger === "sla_breached") {
    parts.push(Prisma.sql`status IN ('open', 'assigned') AND ${due} IS NOT NULL AND ${due} < ${at}::timestamptz`);
  } else {
    const used = (rule.thresholdPercent ?? 75) / 100;
    parts.push(Prisma.sql`status IN ('open', 'assigned') AND ${due} IS NOT NULL AND ${due} > created_at
      AND (${at}::timestamptz - created_at) >= (${due} - created_at) * ${used}::float8`);
  }
  if (rule.priorities.length) parts.push(Prisma.sql`priority = ANY(${rule.priorities}::ticket_priority[])`);
  if (rule.category) parts.push(ticketCategoryInSql([rule.category]));
  parts.push(Prisma.sql`NOT EXISTS (SELECT 1 FROM audit_logs a WHERE a.entity_type = 'Ticket' AND a.entity_id = tickets.id AND a.action = 'escalation_rule.applied' AND a.metadata->>'ruleId' = ${rule.id})`);
  return Prisma.join(parts, " AND ");
}

function ruleBatch(rule: Rule, o: TicketJobOptions): Batch {
  return async (t, afterId, limit) => {
    const ids = await t.tx.$queryRaw<{ id: string }[]>`
      SELECT id::text AS id FROM tickets WHERE ${ruleMatchSql(rule, t.at)} ${after(afterId)} ORDER BY id LIMIT ${limit}`;
    const affected: string[] = [];
    const locked = await lockTickets(t, ids.map((r) => r.id), { skipLocked: true });
    const caller = systemCaller();
    for (const tk of locked) {
      // Re-check under the lock (status may have moved; the audit row is the once-per-rule record).
      const again = await t.tx.$queryRaw<{ id: string }[]>`SELECT id::text AS id FROM tickets WHERE id = ${tk.id}::uuid AND ${ruleMatchSql(rule, t.at)}`;
      if (!again.length) continue;
      await o.beforeRow?.(t, tk);
      const applied: Record<string, unknown> = { action: rule.action };
      const kind = rule.trigger === "sla_breached" ? "breached" : rule.trigger === "sla_at_risk" ? "at_risk" : "open_for_hours";
      if (rule.action === "notify") {
        notifySlaRule(t, tk, rule.notifyRoles as StaffRole[], kind, rule.name);
      } else if (rule.action === "reassign") {
        // B-30 update (approved D-31): an Assigned ticket goes back to the queue (Assigned → Open, `unassign` by the
        // system, assignee cleared) so a Support manager assigns it again; the queue owners (the rule's notify roles,
        // else Support) are told. An Open ticket is already in the queue and a Pending one waits on the customer: both
        // keep their status and only the notice goes out.
        const roles = rule.notifyRoles.length ? (rule.notifyRoles as StaffRole[]) : (["support"] as StaffRole[]);
        if (tk.status === "assigned") {
          const previous = tk.assigneeId;
          await moveTicket(t, tk, {
            to: "open",
            action: "unassign",
            caller,
            data: { assigneeId: null },
            before: { assigneeId: previous },
            after: { assigneeId: null },
            metadata: { ruleId: rule.id, job: TICKET_SLA_JOB },
            note: `Escalation rule: ${rule.name}`,
          });
          tk.assigneeId = null;
          applied.unassigned = { from: previous };
        }
        notifySlaRule(t, tk, roles, kind, rule.name);
        applied.notified = roles;
      } else if (rule.action === "escalate" && rule.targetTeam) {
        const team = rule.targetTeam as TicketEscalationTarget;
        const open = await t.tx.ticketEscalation.count({ where: { ticketId: tk.id, targetTeam: team, status: "open" } });
        if (!open) {
          const reason = `Escalation rule: ${rule.name}`;
          const e = await t.tx.ticketEscalation.create({ data: { ticketId: tk.id, targetTeam: team, reason, createdAt: t.at }, select: { id: true } });
          await audit(t.tx, {
            actor: SYSTEM_ACTOR,
            action: "ticket.escalated",
            entityType: "Ticket",
            entityId: tk.id,
            entityPublicId: tk.publicId,
            after: { escalationId: e.id, targetTeam: team, reason, status: "open" },
            metadata: { escalationId: e.id, targetTeam: team, ruleId: rule.id },
          });
          await writeTicketEvent(t, { ticketId: tk.id, kind: "escalated", party: caller.party, note: reason, metadata: { target: team, escalationId: e.id, ruleId: rule.id } });
          applied.escalationId = e.id;
        }
      }
      if (rule.raisePriority && tk.priority !== "urgent") {
        const row = await t.tx.ticket.findUniqueOrThrow({ where: { id: tk.id } });
        const to = RAISE[tk.priority];
        const dues = rederivedDueDates(row, to);
        await t.tx.ticket.update({ where: { id: tk.id }, data: { priority: to, ...dues, slaAtRiskAt: null, slaBreachedAt: null, version: { increment: 1 } } });
        await writeTicketEvent(t, { ticketId: tk.id, kind: "priority_changed", party: caller.party, visibility: "staff", metadata: { priority: to, from: tk.priority, ruleId: rule.id } });
        applied.priority = { from: tk.priority, to };
        tk.priority = to;
        tk.version += 1;
      }
      await audit(t.tx, {
        actor: SYSTEM_ACTOR,
        action: "escalation_rule.applied",
        entityType: "Ticket",
        entityId: tk.id,
        entityPublicId: tk.publicId,
        after: applied,
        metadata: { ruleId: rule.id, ruleName: rule.name, trigger: rule.trigger, job: TICKET_SLA_JOB },
      });
      affected.push(tk.publicId);
    }
    return { selected: ids.length, lastId: ids.at(-1)?.id ?? null, affected };
  };
}

// ---- Run ------------------------------------------------------------------------------------------------------------

export async function runTicketSla(at: Date, o: TicketJobOptions = {}): Promise<CronResult> {
  const flags = await getFlags();
  const wall = o.wallClock ?? Date.now;
  const started = wall();
  const budget = o.budgetMs ?? TICKET_JOB_BUDGET_MS;
  const deadline = () => wall() - started >= budget;
  const out = { processed: 0, affected: [] as string[] };
  try {
    await runPhase(slaBatch(o), at, flags, o, () => false, out);
    await runPhase(autoCloseBatch(o), at, flags, o, deadline, out);
    if (flags.FF_SLA_ESCALATION_RULES) {
      const rules = await (o.client ?? db()).escalationRule.findMany({ where: { enabled: true }, orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }] });
      for (const rule of rules) await runPhase(ruleBatch(rule, o), at, flags, o, deadline, out);
    }
  } catch (err) {
    await alertJobFailure(TICKET_SLA_JOB, flags, at, o.client);
    throw err;
  }
  const affected = [...new Set(out.affected)];
  return { job: TICKET_SLA_JOB, ranAt: at.toISOString(), processed: out.processed, affected: affected.length, affectedIds: affected.slice(0, MAX_AFFECTED_IDS) };
}
