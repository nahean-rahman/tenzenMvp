// Zod schemas for the M5 support console API (docs/api/openapi.yaml, x-milestone M5; T5-03 commit 9f61dc6): tickets
// (TKT-01…16), SLA (SLA-01…07), support settings (SSET-01…04), knowledge base and canned responses (KB-01…11) and
// CRON-07. Owned by backend package C (T5-11) after T5-07; shared with the frontend. `m5.test.ts` compares every schema
// with the contract. Ticket rules (BR-TKT-02…15, scoped staff keys, SLA) live in the ticket state service (ADR-011).
// Zod is configured (jitless in the browser) before this module creates a schema; see zod-config.ts.
import "../zod-config";
import { z } from "zod";
import { STAFF_ROLES } from "../permissions";
import { SLA_INDICATORS } from "../sla";
import { TICKET_STATUSES, USER_STATUSES } from "../status-machines";
import { countryCodeSchema, cursorSchema, emailSchema, limitSchema, uuidSchema } from "./m0";
import { VERIFICATION_LEVELS } from "./m1";
import { COMPANY_KINDS, TICKET_CATEGORIES, queryArray, queryInt, ticketIdSchema } from "./m2";
import { actorRefSchema, moneyResponseSchema } from "./m4";

const isoDateTime = z.iso.datetime({ offset: true });
const isoDate = z.iso.date();
const q = z.string().min(1).max(200);
const unique = (a: readonly unknown[]) => new Set(a).size === a.length;

/** components/schemas/CannedResponse */
export const cannedResponseSchema = z.strictObject({
  id: uuidSchema,
  title: z.string().max(120),
  body: z.string().max(5000),
  category: z.enum(TICKET_CATEGORIES).nullable(),
  status: z.enum(["draft", "published", "archived"]),
  author: actorRefSchema.nullable().optional(),
  updatedAt: isoDateTime,
});
export type CannedResponse = z.infer<typeof cannedResponseSchema>;

/** components/schemas/CannedResponseCreate */
export const cannedResponseCreateSchema = z.strictObject({
  title: z.string().trim().min(3).max(120),
  body: z.string().trim().min(1).max(5000),
  category: z.enum(TICKET_CATEGORIES).nullable().optional(),
  status: z.enum(["draft", "published"]).optional(),
});
export type CannedResponseCreateInput = z.input<typeof cannedResponseCreateSchema>;

/** components/schemas/CannedResponseList */
export const cannedResponseListSchema = z.strictObject({
  items: z.array(cannedResponseSchema),
});
export type CannedResponseList = z.infer<typeof cannedResponseListSchema>;

/** components/schemas/CannedResponseUpdate */
export const cannedResponseUpdateSchema = z.strictObject({
  title: z.string().trim().min(3).max(120).optional(),
  body: z.string().trim().min(1).max(5000).optional(),
  category: z.enum(TICKET_CATEGORIES).nullable().optional(),
  status: z.enum(["draft", "published", "archived"]).optional(),
});
export type CannedResponseUpdateInput = z.input<typeof cannedResponseUpdateSchema>;

/** components/schemas/ErrorCode */
export const ERROR_CODE_VALUES = [
  "UNAUTHENTICATED",
  "FORBIDDEN",
  "NOT_FOUND",
  "VALIDATION_FAILED",
  "CONFLICT",
  "RATE_LIMITED",
  "INTERNAL_ERROR",
] as const;
export type ErrorCode = (typeof ERROR_CODE_VALUES)[number];
export const errorCodeSchema = z.enum(ERROR_CODE_VALUES);

/** components/schemas/EscalationRuleTrigger */
export const ESCALATION_RULE_TRIGGER_VALUES = [
  "sla_at_risk",
  "sla_breached",
  "open_for_hours",
] as const;
export type EscalationRuleTrigger = (typeof ESCALATION_RULE_TRIGGER_VALUES)[number];
export const escalationRuleTriggerSchema = z.enum(ESCALATION_RULE_TRIGGER_VALUES);

/** components/schemas/TicketPriority */
export const TICKET_PRIORITY_VALUES = ["low", "medium", "high", "urgent"] as const;
export type TicketPriority = (typeof TICKET_PRIORITY_VALUES)[number];
export const ticketPrioritySchema = z.enum(TICKET_PRIORITY_VALUES);

/** components/schemas/EscalationRuleAction */
export const ESCALATION_RULE_ACTION_VALUES = ["notify", "reassign", "escalate"] as const;
export type EscalationRuleAction = (typeof ESCALATION_RULE_ACTION_VALUES)[number];
export const escalationRuleActionSchema = z.enum(ESCALATION_RULE_ACTION_VALUES);

/** components/schemas/TicketEscalationTarget: BR-TKT-07 target teams; each maps to the staff role of the same name */
export const TICKET_ESCALATION_TARGET_VALUES = [
  "operations",
  "finance",
  "verification",
  "disputes",
] as const;
export type TicketEscalationTarget = (typeof TICKET_ESCALATION_TARGET_VALUES)[number];
export const ticketEscalationTargetSchema = z.enum(TICKET_ESCALATION_TARGET_VALUES);

/** components/schemas/EscalationRule */
export const escalationRuleSchema = z.strictObject({
  id: uuidSchema,
  name: z.string().max(120),
  trigger: z.enum(ESCALATION_RULE_TRIGGER_VALUES),
  thresholdPercent: z.number().int().min(1).max(99).nullable().optional(),
  openForHours: z.number().int().min(1).max(720).nullable().optional(),
  priorities: z.array(z.enum(TICKET_PRIORITY_VALUES)),
  category: z.enum(TICKET_CATEGORIES).nullable().optional(),
  action: z.enum(ESCALATION_RULE_ACTION_VALUES),
  notifyRoles: z.array(z.enum(["super_admin", "support"])),
  targetTeam: z.enum(TICKET_ESCALATION_TARGET_VALUES).nullable().optional(),
  raisePriority: z.boolean(),
  enabled: z.boolean(),
  position: z.number().int().min(0),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
  updatedBy: actorRefSchema.nullable().optional(),
});
export type EscalationRule = z.infer<typeof escalationRuleSchema>;

/** components/schemas/EscalationRuleCreate */
export const escalationRuleCreateSchema = z.strictObject({
  name: z.string().trim().min(3).max(120),
  trigger: z.enum(ESCALATION_RULE_TRIGGER_VALUES),
  thresholdPercent: z.number().int().min(1).max(99).optional(),
  openForHours: z.number().int().min(1).max(720).optional(),
  priorities: z
    .array(z.enum(TICKET_PRIORITY_VALUES))
    .refine(unique, "Values must be unique")
    .optional(),
  category: z.enum(TICKET_CATEGORIES).nullable().optional(),
  action: z.enum(ESCALATION_RULE_ACTION_VALUES),
  notifyRoles: z
    .array(z.enum(["super_admin", "support"]))
    .refine(unique, "Values must be unique")
    .optional(),
  targetTeam: z.enum(TICKET_ESCALATION_TARGET_VALUES).optional(),
  raisePriority: z.boolean().optional(),
  enabled: z.boolean().optional(),
  position: z.number().int().min(0).optional(),
});
export type EscalationRuleCreateInput = z.input<typeof escalationRuleCreateSchema>;

/** components/schemas/EscalationRuleList */
export const escalationRuleListSchema = z.strictObject({
  items: z.array(escalationRuleSchema),
});
export type EscalationRuleList = z.infer<typeof escalationRuleListSchema>;

/** components/schemas/EscalationRuleUpdate */
export const escalationRuleUpdateSchema = z.strictObject({
  name: z.string().trim().min(3).max(120).optional(),
  thresholdPercent: z.number().int().min(1).max(99).nullable().optional(),
  openForHours: z.number().int().min(1).max(720).nullable().optional(),
  priorities: z
    .array(z.enum(TICKET_PRIORITY_VALUES))
    .refine(unique, "Values must be unique")
    .optional(),
  category: z.enum(TICKET_CATEGORIES).nullable().optional(),
  action: z.enum(ESCALATION_RULE_ACTION_VALUES).optional(),
  notifyRoles: z
    .array(z.enum(["super_admin", "support"]))
    .refine(unique, "Values must be unique")
    .optional(),
  targetTeam: z.enum(TICKET_ESCALATION_TARGET_VALUES).nullable().optional(),
  raisePriority: z.boolean().optional(),
  enabled: z.boolean().optional(),
  position: z.number().int().min(0).optional(),
});
export type EscalationRuleUpdateInput = z.input<typeof escalationRuleUpdateSchema>;

/** components/schemas/KbArticleSummary */
export const kbArticleSummarySchema = z.strictObject({
  id: uuidSchema,
  publicId: z
    .string()
    .regex(/^KB-[0-9]{4,8}$/)
    .nullable()
    .optional(),
  slug: z.string(),
  title: z.string(),
  category: z.string(),
  tags: z.array(z.string()),
  status: z.enum(["draft", "published", "archived"]),
  author: actorRefSchema.nullable().optional(),
  publishedAt: isoDateTime.nullable().optional(),
  helpfulYes: z.number().int().min(0).optional(),
  helpfulNo: z.number().int().min(0).optional(),
  updatedAt: isoDateTime,
});
export type KbArticleSummary = z.infer<typeof kbArticleSummarySchema>;

/** components/schemas/KbArticle */
export const kbArticleSchema = kbArticleSummarySchema.extend({
  body: z.string(),
  helpCenterPath: z.string().nullable(),
});
export type KbArticle = z.infer<typeof kbArticleSchema>;

/** components/schemas/KbArticleCreate */
export const kbArticleCreateSchema = z.strictObject({
  title: z.string().trim().min(3).max(160),
  slug: z
    .string()
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
    .max(120)
    .optional(),
  body: z.string().trim().min(10).max(50000),
  category: z.string().trim().min(2).max(60),
  tags: z
    .array(z.string().trim().max(40))
    .max(20)
    .refine(unique, "Values must be unique")
    .optional(),
});
export type KbArticleCreateInput = z.input<typeof kbArticleCreateSchema>;

/** components/schemas/KbArticlePage */
export const kbArticlePageSchema = z.strictObject({
  items: z.array(kbArticleSummarySchema),
  nextCursor: z.string().nullable(),
});
export type KbArticlePage = z.infer<typeof kbArticlePageSchema>;

/** components/schemas/KbArticleUpdate */
export const kbArticleUpdateSchema = z.strictObject({
  title: z.string().trim().min(3).max(160).optional(),
  slug: z
    .string()
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
    .max(120)
    .optional(),
  body: z.string().trim().min(10).max(50000).optional(),
  category: z.string().trim().min(2).max(60).optional(),
  tags: z
    .array(z.string().trim().max(40))
    .max(20)
    .refine(unique, "Values must be unique")
    .optional(),
});
export type KbArticleUpdateInput = z.input<typeof kbArticleUpdateSchema>;

/** components/schemas/KbSuggestionList */
export const kbSuggestionListSchema = z.strictObject({
  items: z.array(kbArticleSummarySchema).max(5),
});
export type KbSuggestionList = z.infer<typeof kbSuggestionListSchema>;

/** components/schemas/LookupType */
export const LOOKUP_TYPE_VALUES = [
  "buyer",
  "supplier",
  "user",
  "order",
  "rfq",
  "inquiry",
  "shipment",
  "ticket",
] as const;
export type LookupType = (typeof LOOKUP_TYPE_VALUES)[number];
export const lookupTypeSchema = z.enum(LOOKUP_TYPE_VALUES);

/** components/schemas/LookupResult */
export const lookupResultSchema = z.strictObject({
  groups: z.array(
    z.strictObject({
      type: z.enum(LOOKUP_TYPE_VALUES),
      items: z.array(
        z.strictObject({
          id: z.string(),
          label: z.string(),
          sublabel: z.string().nullable().optional(),
          status: z.string().nullable().optional(),
          link: z.string(),
        }),
      ),
    }),
  ),
});
export type LookupResult = z.infer<typeof lookupResultSchema>;

/** components/schemas/TicketRequesterRef */
export const ticketRequesterRefSchema = z.strictObject({
  name: z.string(),
  kind: z.enum(["buyer", "supplier", "staff", "user"]),
  companyName: z.string().nullable().optional(),
});
export type TicketRequesterRef = z.infer<typeof ticketRequesterRefSchema>;

/** components/schemas/TicketChannel: BR-TKT-12 (+ `internal`, CTO D8); `web` = self-service RTKT-02 (BR-TKT-17) */
export const TICKET_CHANNEL_VALUES = ["web", "email", "chat", "phone", "internal"] as const;
export type TicketChannel = (typeof TICKET_CHANNEL_VALUES)[number];
export const ticketChannelSchema = z.enum(TICKET_CHANNEL_VALUES);

/** components/schemas/TicketSla */
export const ticketSlaSchema = z.strictObject({
  indicator: z.enum(SLA_INDICATORS),
  firstResponseDue: isoDateTime.nullable(),
  resolutionDue: isoDateTime.nullable(),
  firstRespondedAt: isoDateTime.nullable(),
  firstResponseBreached: z.boolean(),
  pausedSince: isoDateTime.nullable().optional(),
  remainingSeconds: z.number().int().nullable().optional(),
});
export type TicketSla = z.infer<typeof ticketSlaSchema>;

/** components/schemas/TicketRelatedType */
export const TICKET_RELATED_TYPE_VALUES = ["order", "shipment", "rfq", "inquiry"] as const;
export type TicketRelatedType = (typeof TICKET_RELATED_TYPE_VALUES)[number];
export const ticketRelatedTypeSchema = z.enum(TICKET_RELATED_TYPE_VALUES);

/** components/schemas/TicketRelated */
export const ticketRelatedSchema = z.strictObject({
  type: z.enum(TICKET_RELATED_TYPE_VALUES),
  id: z.string(),
  label: z.string(),
  status: z.string().nullable().optional(),
  amount: moneyResponseSchema.nullable().optional(),
});
export type TicketRelated = z.infer<typeof ticketRelatedSchema>;

/** components/schemas/SupportTicketSummary */
export const supportTicketSummarySchema = z.strictObject({
  id: ticketIdSchema,
  subject: z.string(),
  requester: ticketRequesterRefSchema,
  category: z.enum(TICKET_CATEGORIES),
  priority: z.enum(TICKET_PRIORITY_VALUES),
  status: z.enum(TICKET_STATUSES),
  channel: z.enum(TICKET_CHANNEL_VALUES),
  assignee: actorRefSchema.nullable(),
  sla: ticketSlaSchema,
  related: ticketRelatedSchema.nullable(),
  openEscalations: z.number().int().min(0),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
});
export type SupportTicketSummary = z.infer<typeof supportTicketSummarySchema>;

/** components/schemas/SlaDashboard */
export const slaDashboardSchema = z.strictObject({
  days: z.number().int(),
  firstResponseMetPct: z.number().nullable(),
  resolutionMetPct: z.number().nullable(),
  atRisk: z.number().int().min(0),
  breached: z.number().int().min(0),
  byPriority: z.array(
    z.strictObject({
      priority: z.enum(TICKET_PRIORITY_VALUES),
      open: z.number().int().min(0),
      atRisk: z.number().int().min(0),
      breached: z.number().int().min(0),
      avgFirstResponseMinutes: z.number().nullable().optional(),
    }),
  ),
  recentBreaches: z.array(supportTicketSummarySchema).max(10),
});
export type SlaDashboard = z.infer<typeof slaDashboardSchema>;

/** components/schemas/SlaPolicy */
export const slaPolicySchema = z.strictObject({
  priority: z.enum(TICKET_PRIORITY_VALUES),
  firstResponseMinutes: z.number().int().min(1),
  resolutionMinutes: z.number().int().nullable(),
  resolutionBusinessDays: z.number().int().nullable(),
  editable: z.boolean(),
});
export type SlaPolicy = z.infer<typeof slaPolicySchema>;

/** components/schemas/SlaPolicyList */
export const slaPolicyListSchema = z.strictObject({
  items: z.array(slaPolicySchema),
  calendar: z.strictObject({
    timezone: z.string(),
    days: z.array(z.enum(["sun", "mon", "tue", "wed", "thu", "fri", "sat"])),
    start: z.string().regex(/^[0-9]{2}:[0-9]{2}$/),
    end: z.string().regex(/^[0-9]{2}:[0-9]{2}$/),
    source: z.string(),
  }),
});
export type SlaPolicyList = z.infer<typeof slaPolicyListSchema>;

/** components/schemas/SlaPolicyUpdate */
export const slaPolicyUpdateSchema = z.strictObject({
  firstResponseMinutes: z.number().int().min(1).max(10080),
  resolutionMinutes: z.number().int().min(1).max(43200).optional(),
  resolutionBusinessDays: z.number().int().min(1).max(30).optional(),
});
export type SlaPolicyUpdateInput = z.input<typeof slaPolicyUpdateSchema>;

/** components/schemas/SupportAgent */
export const supportAgentSchema = z.strictObject({
  user: z.strictObject({
    id: uuidSchema,
    name: z.string(),
    email: emailSchema,
  }),
  roles: z.array(z.enum(STAFF_ROLES)),
  queues: z.array(z.enum(TICKET_CATEGORIES)),
  maxLoad: z.number().int().min(1).max(500).nullable(),
  available: z.boolean(),
  openTickets: z.number().int().min(0),
});
export type SupportAgent = z.infer<typeof supportAgentSchema>;

/** components/schemas/SupportAgentUpdate */
export const supportAgentUpdateSchema = z.strictObject({
  queues: z.array(z.enum(TICKET_CATEGORIES)).refine(unique, "Values must be unique").optional(),
  maxLoad: z.number().int().min(1).max(500).nullable().optional(),
  available: z.boolean().optional(),
});
export type SupportAgentUpdateInput = z.input<typeof supportAgentUpdateSchema>;

/** components/schemas/TicketEscalation — Linked case of a ticket escalation (BR-TKT-07, `ticket_escalations`, CTO D8) */
export const ticketEscalationSchema = z.strictObject({
  id: uuidSchema,
  ticket: z.strictObject({
    id: ticketIdSchema,
    subject: z.string(),
    status: z.enum(TICKET_STATUSES),
    priority: z.enum(TICKET_PRIORITY_VALUES),
    category: z.enum(TICKET_CATEGORIES),
  }),
  targetTeam: z.enum(TICKET_ESCALATION_TARGET_VALUES),
  reason: z.string(),
  status: z.enum(["open", "closed"]),
  createdBy: actorRefSchema.nullable().optional(),
  createdAt: isoDateTime,
  closedAt: isoDateTime.nullable().optional(),
  closedBy: actorRefSchema.nullable().optional(),
  closeNote: z.string().nullable().optional(),
  /** May the caller close this escalation now (TKT-16: open, target team or Super Admin)? */
  canClose: z.boolean(),
});
export type TicketEscalation = z.infer<typeof ticketEscalationSchema>;

/** components/schemas/SupportDashboard */
export const supportDashboardSchema = z.strictObject({
  kpis: z.strictObject({
    open: z.number().int().min(0),
    unassigned: z.number().int().min(0),
    slaAtRisk: z.number().int().min(0),
    slaBreached: z.number().int().min(0),
    resolvedToday: z.number().int().min(0),
    avgFirstResponseMinutes: z.number().nullable(),
    csat: z.null(),
  }),
  myQueue: z.array(supportTicketSummarySchema).max(10),
  byCategory: z.array(
    z.strictObject({
      category: z.enum(TICKET_CATEGORIES),
      open: z.number().int().min(0),
    }),
  ),
  trend: z.array(
    z.strictObject({
      date: isoDate,
      created: z.number().int().min(0),
      resolved: z.number().int().min(0),
    }),
  ),
  escalationsAwaitingMe: z.array(ticketEscalationSchema).max(10),
});
export type SupportDashboard = z.infer<typeof supportDashboardSchema>;

/** components/schemas/SupportSettings */
export const supportSettingsSchema = z.strictObject({
  hours: z.strictObject({
    timezone: z.string(),
    days: z.array(z.string()),
    start: z.string(),
    end: z.string(),
    editable: z.boolean(),
  }),
  autoReply: z.strictObject({
    enabled: z.boolean(),
    subject: z.string().max(160).nullable(),
    body: z.string().max(5000).nullable(),
  }),
  routing: z.strictObject({
    mode: z.enum(["manual", "auto"]),
  }),
});
export type SupportSettings = z.infer<typeof supportSettingsSchema>;

/** components/schemas/SupportSettingsUpdate */
export const supportSettingsUpdateSchema = z.strictObject({
  autoReply: z
    .strictObject({
      enabled: z.boolean(),
      subject: z.string().trim().max(160).nullable().optional(),
      body: z.string().trim().max(5000).nullable().optional(),
    })
    .optional(),
  routing: z
    .strictObject({
      mode: z.enum(["manual", "auto"]),
    })
    .optional(),
});
export type SupportSettingsUpdateInput = z.input<typeof supportSettingsUpdateSchema>;

/** components/schemas/SupportTeam */
export const supportTeamSchema = z.strictObject({
  items: z.array(supportAgentSchema),
});
export type SupportTeam = z.infer<typeof supportTeamSchema>;

/** components/schemas/TicketRequester */
export const ticketRequesterSchema = z.strictObject({
  userId: uuidSchema,
  name: z.string(),
  email: emailSchema,
  kind: z.enum(["buyer", "supplier", "staff", "user"]),
  accountStatus: z.enum(USER_STATUSES),
  company: z
    .strictObject({
      id: z.string().regex(/^(BUY|SUP)-[0-9]{4,8}$/),
      name: z.string(),
      country: countryCodeSchema.nullable().optional(),
      verificationLevel: z.enum(VERIFICATION_LEVELS).nullable().optional(),
      status: z.string().nullable().optional(),
    })
    .nullable()
    .optional(),
});
export type TicketRequester = z.infer<typeof ticketRequesterSchema>;

/** components/schemas/TicketResolutionType: BR-TKT-04 */
export const TICKET_RESOLUTION_TYPE_VALUES = [
  "answered",
  "fixed",
  "escalated_resolved",
  "duplicate",
  "wont_fix",
] as const;
export type TicketResolutionType = (typeof TICKET_RESOLUTION_TYPE_VALUES)[number];
export const ticketResolutionTypeSchema = z.enum(TICKET_RESOLUTION_TYPE_VALUES);

/** components/schemas/TicketEventKind: `ticket_events.kind` (CTO D9). `internal_note`, `escalated`, `escalation_closed` are staff-only */
export const TICKET_EVENT_KIND_VALUES = [
  "status_changed",
  "assigned",
  "priority_changed",
  "replied",
  "merged",
  "linked",
  "sla_at_risk",
  "sla_breached",
  "first_response_breached",
  "internal_note",
  "escalated",
  "escalation_closed",
] as const;
export type TicketEventKind = (typeof TICKET_EVENT_KIND_VALUES)[number];
export const ticketEventKindSchema = z.enum(TICKET_EVENT_KIND_VALUES);

/** components/schemas/TicketEvent */
export const ticketEventSchema = z.strictObject({
  id: uuidSchema,
  kind: z.enum(TICKET_EVENT_KIND_VALUES),
  fromStatus: z.enum(TICKET_STATUSES).nullable().optional(),
  toStatus: z.enum(TICKET_STATUSES).nullable().optional(),
  actor: actorRefSchema,
  note: z.string().nullable().optional(),
  metadata: z.record(z.string(), z.unknown()).nullable().optional(),
  visibility: z.enum(["parties", "staff"]),
  occurredAt: isoDateTime,
});
export type TicketEvent = z.infer<typeof ticketEventSchema>;

/** components/schemas/SupportTicketActions */
export const supportTicketActionsSchema = z.strictObject({
  assign: z.boolean(),
  /** TKT-17 (B-30): Assigned → Open, back to the queue (support.tickets.manage). */
  unassign: z.boolean(),
  setPending: z.boolean(),
  resume: z.boolean(),
  resolve: z.boolean(),
  close: z.boolean(),
  reopen: z.boolean(),
  merge: z.boolean(),
  escalate: z.boolean(),
  reply: z.boolean(),
  changePriority: z.boolean(),
  /** TKT-05: category needs `support.tickets.work` (scope §3 D14); priority stays manage-only. */
  changeCategory: z.boolean(),
});
export type SupportTicketActions = z.infer<typeof supportTicketActionsSchema>;

/** components/schemas/SupportTicket */
export const supportTicketSchema = supportTicketSummarySchema.extend({
  description: z.string().nullable(),
  requesterDetail: ticketRequesterSchema,
  resolution: z
    .strictObject({
      type: z.enum(TICKET_RESOLUTION_TYPE_VALUES),
      summary: z.string(),
      at: isoDateTime,
    })
    .nullable(),
  mergedInto: ticketIdSchema.nullable(),
  mergedTicketIds: z.array(ticketIdSchema),
  linkedTicket: ticketIdSchema.nullable(),
  previousTickets: z
    .array(
      z.strictObject({
        id: ticketIdSchema,
        subject: z.string(),
        status: z.enum(TICKET_STATUSES),
        createdAt: isoDateTime,
      }),
    )
    .max(10),
  escalations: z.array(ticketEscalationSchema),
  timeline: z.array(ticketEventSchema),
  actions: supportTicketActionsSchema,
  version: z.number().int().min(1),
});
export type SupportTicket = z.infer<typeof supportTicketSchema>;

/** components/schemas/SupportTicketCreate */
export const supportTicketCreateSchema = z.strictObject({
  requesterUserId: uuidSchema,
  workspace: z.enum(COMPANY_KINDS).nullable().optional(),
  channel: z.enum(["email", "phone", "chat", "internal"]),
  category: z.enum(TICKET_CATEGORIES),
  priority: z.enum(TICKET_PRIORITY_VALUES).optional(),
  subject: z.string().trim().min(3).max(160),
  description: z.string().trim().min(10).max(5000),
  related: z
    .strictObject({
      type: z.enum(TICKET_RELATED_TYPE_VALUES),
      id: z.string().trim().max(20),
    })
    .optional(),
  assigneeId: uuidSchema.optional(),
  attachmentUploadIds: z
    .array(uuidSchema)
    .max(5)
    .refine(unique, "Values must be unique")
    .optional(),
});
export type SupportTicketCreateInput = z.input<typeof supportTicketCreateSchema>;

/** components/schemas/TicketAttachment */
export const ticketAttachmentSchema = z.strictObject({
  uploadId: uuidSchema,
  fileName: z.string(),
  sizeBytes: z.number().int().nullable().optional(),
  contentUrl: z.string(),
});
export type TicketAttachment = z.infer<typeof ticketAttachmentSchema>;

/** components/schemas/SupportTicketMessage */
export const supportTicketMessageSchema = z.strictObject({
  id: uuidSchema,
  body: z.string(),
  author: z.strictObject({
    kind: z.enum(["requester", "agent", "system"]),
    name: z.string(),
    userId: uuidSchema.nullable().optional(),
  }),
  internal: z.boolean(),
  attachments: z.array(ticketAttachmentSchema),
  /** TKT-08 (scope §5 M9): the merged ticket this message came from; null for the ticket's own messages. */
  sourceTicketId: ticketIdSchema.nullable(),
  createdAt: isoDateTime,
});
export type SupportTicketMessage = z.infer<typeof supportTicketMessageSchema>;

/** components/schemas/SupportTicketMessageCreate */
export const supportTicketMessageCreateSchema = z.strictObject({
  body: z.string().trim().min(1).max(5000),
  internal: z.boolean().optional(),
  attachmentUploadIds: z
    .array(uuidSchema)
    .max(5)
    .refine(unique, "Values must be unique")
    .optional(),
});
export type SupportTicketMessageCreateInput = z.input<typeof supportTicketMessageCreateSchema>;

/** components/schemas/SupportTicketMessagePage */
export const supportTicketMessagePageSchema = z.strictObject({
  items: z.array(supportTicketMessageSchema),
  nextCursor: z.string().nullable(),
});
export type SupportTicketMessagePage = z.infer<typeof supportTicketMessagePageSchema>;

/** components/schemas/SupportTicketPage */
export const supportTicketPageSchema = z.strictObject({
  items: z.array(supportTicketSummarySchema),
  nextCursor: z.string().nullable(),
  viewCounts: z.record(z.string(), z.number().int().min(0)),
  queue: z
    .strictObject({
      byCategory: z.array(
        z.strictObject({
          category: z.enum(TICKET_CATEGORIES),
          unassigned: z.number().int().min(0),
        }),
      ),
      agentLoad: z.array(
        z.strictObject({
          agent: actorRefSchema,
          open: z.number().int().min(0),
        }),
      ),
    })
    .nullable()
    .optional(),
});
export type SupportTicketPage = z.infer<typeof supportTicketPageSchema>;

/** components/schemas/SupportTicketUpdate */
export const supportTicketUpdateSchema = z.strictObject({
  priority: z.enum(TICKET_PRIORITY_VALUES).optional(),
  category: z.enum(TICKET_CATEGORIES).optional(),
  related: z
    .strictObject({
      type: z.enum(TICKET_RELATED_TYPE_VALUES),
      id: z.string().trim().max(20),
    })
    .nullable()
    .optional(),
  version: z.number().int().min(1),
});
export type SupportTicketUpdateInput = z.input<typeof supportTicketUpdateSchema>;

/** components/schemas/TicketAssignRequest */
export const ticketAssignRequestSchema = z.strictObject({
  assigneeId: uuidSchema,
});
export type TicketAssignRequestInput = z.input<typeof ticketAssignRequestSchema>;
/** TKT-17 body (B-30): Assigned → Open, back to the queue; an optional note goes on the staff timeline. */
export const ticketUnassignRequestSchema = z.strictObject({
  note: z.string().trim().min(1).max(500).optional(),
});
export type TicketUnassignRequestInput = z.input<typeof ticketUnassignRequestSchema>;

/** components/schemas/TicketBulkRequest */
export const ticketBulkRequestSchema = z.strictObject({
  ticketIds: z.array(ticketIdSchema).min(1).max(100).refine(unique, "Values must be unique"),
  action: z.enum(["assign", "set_priority", "merge", "close"]),
  assigneeId: uuidSchema.optional(),
  priority: z.enum(TICKET_PRIORITY_VALUES).optional(),
  targetTicketId: ticketIdSchema.optional(),
  note: z.string().trim().max(2000).optional(),
});
export type TicketBulkRequestInput = z.input<typeof ticketBulkRequestSchema>;

/** components/schemas/TicketBulkResult */
export const ticketBulkResultSchema = z.strictObject({
  results: z.array(
    z.strictObject({
      ticketId: ticketIdSchema,
      ok: z.boolean(),
      error: z
        .strictObject({
          code: z.enum(ERROR_CODE_VALUES),
          reason: z.string().nullable().optional(),
        })
        .nullable()
        .optional(),
    }),
  ),
});
export type TicketBulkResult = z.infer<typeof ticketBulkResultSchema>;

/** components/schemas/TicketEscalateRequest */
export const ticketEscalateRequestSchema = z.strictObject({
  targetTeam: z.enum(TICKET_ESCALATION_TARGET_VALUES),
  reason: z.string().trim().min(3).max(1000),
});
export type TicketEscalateRequestInput = z.input<typeof ticketEscalateRequestSchema>;

/** components/schemas/TicketEscalationClose */
export const ticketEscalationCloseSchema = z.strictObject({
  note: z.string().trim().min(3).max(2000),
});
export type TicketEscalationCloseInput = z.input<typeof ticketEscalationCloseSchema>;

/** components/schemas/TicketEscalationPage */
export const ticketEscalationPageSchema = z.strictObject({
  items: z.array(ticketEscalationSchema),
  nextCursor: z.string().nullable(),
});
export type TicketEscalationPage = z.infer<typeof ticketEscalationPageSchema>;

/** components/schemas/TicketEscalationStatus */
export const TICKET_ESCALATION_STATUS_VALUES = ["open", "closed"] as const;
export type TicketEscalationStatus = (typeof TICKET_ESCALATION_STATUS_VALUES)[number];
export const ticketEscalationStatusSchema = z.enum(TICKET_ESCALATION_STATUS_VALUES);

/** components/schemas/TicketMergeRequest */
export const ticketMergeRequestSchema = z.strictObject({
  targetTicketId: ticketIdSchema,
  note: z.string().trim().max(2000).optional(),
});
export type TicketMergeRequestInput = z.input<typeof ticketMergeRequestSchema>;

/** components/schemas/TicketReopenRequest */
export const ticketReopenRequestSchema = z.strictObject({
  reason: z.string().trim().max(2000).optional(),
});
export type TicketReopenRequestInput = z.input<typeof ticketReopenRequestSchema>;

/** components/schemas/TicketStatusChange */
export const ticketStatusChangeSchema = z.strictObject({
  to: z.enum(["pending", "assigned", "resolved", "closed"]),
  resolutionType: z.enum(TICKET_RESOLUTION_TYPE_VALUES).optional(),
  resolutionSummary: z.string().trim().min(3).max(5000).optional(),
  note: z.string().trim().max(2000).optional(),
});
export type TicketStatusChangeInput = z.input<typeof ticketStatusChangeSchema>;

/** components/schemas/TicketView: 07 saved views; `queue` = WF-080 (unassigned, grouped by category with agent load) */
export const TICKET_VIEW_VALUES = [
  "my_open",
  "unassigned",
  "urgent",
  "sla_at_risk",
  "pending_customer",
  "resolved_7d",
  "all",
  "queue",
] as const;
export type TicketView = (typeof TICKET_VIEW_VALUES)[number];
export const ticketViewSchema = z.enum(TICKET_VIEW_VALUES);

// ---- Path and query parameters ---------------------------------------------------------------------------------
/** TKT-01 GET /api/v1/support/dashboard query. */
export const supportGetDashboardQuerySchema = z.object({
  days: queryInt(7, 90).default(30),
});
/** TKT-02 GET /api/v1/support/tickets query. */
export const supportListTicketsQuerySchema = z.object({
  view: z.enum(TICKET_VIEW_VALUES).optional(),
  status: queryArray(z.enum(TICKET_STATUSES), 5).optional(),
  priority: queryArray(z.enum(TICKET_PRIORITY_VALUES), 4).optional(),
  category: queryArray(z.enum(TICKET_CATEGORIES), 12).optional(),
  assigneeId: uuidSchema.optional(),
  channel: z.enum(TICKET_CHANNEL_VALUES).optional(),
  sort: z.enum(["sla_asc", "updated_desc", "created_desc", "priority_desc"]).optional(),
  q: q.optional(),
  cursor: cursorSchema.optional(),
  limit: limitSchema,
});
/** Path parameters: ticketId. */
export const ticketParamsSchema = z.object({ ticketId: ticketIdSchema });
/** TKT-08 GET /api/v1/support/tickets/{ticketId}/messages query. */
export const supportListTicketMessagesQuerySchema = z.object({
  cursor: cursorSchema.optional(),
  limit: limitSchema,
});
/** TKT-14 GET /api/v1/support/lookup query. */
export const supportLookupQuerySchema = z.object({
  q: z.string().trim().min(2).max(100),
  types: queryArray(z.enum(LOOKUP_TYPE_VALUES), 8).optional(),
});
/** TKT-15 GET /api/v1/support/escalations query. */
export const supportListEscalationsQuerySchema = z.object({
  status: z.enum(TICKET_ESCALATION_STATUS_VALUES).optional(),
  targetTeam: z.enum(TICKET_ESCALATION_TARGET_VALUES).optional(),
  ticketId: ticketIdSchema.optional(),
  cursor: cursorSchema.optional(),
  limit: limitSchema,
});
/** Path parameters: escalationId. */
export const escalationParamsSchema = z.object({ escalationId: uuidSchema });
/** SLA-01 GET /api/v1/support/sla/dashboard query. */
export const supportGetSlaDashboardQuerySchema = z.object({
  days: queryInt(7, 90).default(30),
});
/** Path parameters: priority. */
export const priorityParamsSchema = z.object({ priority: z.enum(TICKET_PRIORITY_VALUES) });
/** Path parameters: ruleId. */
export const ruleParamsSchema = z.object({ ruleId: uuidSchema });
/** KB-01 GET /api/v1/support/kb/articles query. */
export const supportListKbArticlesQuerySchema = z.object({
  status: queryArray(z.enum(["draft", "published", "archived"]), 3).optional(),
  category: z.string().trim().max(60).optional(),
  q: q.optional(),
  cursor: cursorSchema.optional(),
  limit: limitSchema,
});
/** Path parameters: articleId. */
export const articleParamsSchema = z.object({ articleId: uuidSchema });
/** KB-07 GET /api/v1/support/kb/suggestions query. */
export const supportSuggestKbArticlesQuerySchema = z.object({
  ticketId: ticketIdSchema,
  q: q.optional(),
});
/** KB-08 GET /api/v1/support/canned-responses query. */
export const supportListCannedResponsesQuerySchema = z.object({
  status: queryArray(z.enum(["draft", "published", "archived"]), 3).optional(),
  category: z.enum(TICKET_CATEGORIES).optional(),
  q: q.optional(),
});
/** Path parameters: responseId. */
export const responseParamsSchema = z.object({ responseId: uuidSchema });
/** Path parameters: userId. */
export const userParamsSchema = z.object({ userId: uuidSchema });

// ---- Audit actions (x-audit-event of this package's operations; ADR-011 items 1 and 12, scope §5 M10) -----------------
/** Every audit action an operation of this package lists in `x-audit-event` (m5.test.ts keeps it equal to the contract). */
export const SUPPORT_AUDIT_EVENTS = [
  "canned_response.created",
  "canned_response.deleted",
  "canned_response.updated",
  "escalation_rule.applied",
  "escalation_rule.created",
  "escalation_rule.deleted",
  "escalation_rule.updated",
  "kb_article.archived",
  "kb_article.created",
  "kb_article.published",
  "kb_article.updated",
  "sla_policy.updated",
  "support_agent.updated",
  "support_settings.updated",
  "ticket.assigned",
  "ticket.auto_closed",
  "ticket.closed",
  "ticket.created",
  "ticket.escalated",
  "ticket.escalation_closed",
  "ticket.first_response_breached",
  "ticket.merged",
  "ticket.pending",
  "ticket.reopened",
  "ticket.resolved",
  "ticket.resumed",
  "ticket.sla_at_risk",
  "ticket.sla_breached",
  "ticket.unassigned",
  "ticket.updated",
  "ticket_message.created",
] as const;
export type SupportAuditEvent = (typeof SUPPORT_AUDIT_EVENTS)[number];
