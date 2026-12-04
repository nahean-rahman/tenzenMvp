// Zod schemas for the M6 contract (docs/api/openapi.yaml, x-milestone M6; T6-03, ADR-012): the remote test harness
// TSUP-07 (age a namespace's own rows) and TSUP-08 (facts no product API exposes), and the CRON-10 rate_limits purge.
// The TSUP-03/04 extensions (trade fixture kinds, `label`, trade reset) live with TSUP-01..05 in ./m1.ts. Shared by the
// server routes (T6-04, T6-06) and the e2e helpers (T6-16).
import { z } from "zod";
import { publicIdSchema } from "../ids";
import { uuidSchema } from "./m0";
import { testFixtureNamespaceSchema } from "./m1";
import { orderIdSchema } from "./m2";

const isoDateTime = z.iso.datetime({ offset: true });

// ---- TSUP-07 age rows (ADR-012 item 6) -------------------------------------------------------------------------------

export const TEST_SUPPORT_AGE_ENTITIES = [
  "orders",
  "payments",
  "rfqs",
  "quotations",
  "disputes",
  "tickets",
  "documents",
] as const;
export type TestSupportAgeEntity = (typeof TEST_SUPPORT_AGE_ENTITIES)[number];

/**
 * The allow-list: the only columns TSUP-07 moves (non-null values only), by table. The contract enumerates exactly
 * these (m6.test.ts checks the TSUP-07 description against this constant). Date columns move by whole days.
 * `ticket_messages.created_at` moves with its ticket (never targeted on its own): CRON-07 refuses to auto-close a
 * ticket whose requester wrote after `resolved_at` (server/services/support/jobs.ts), so moving `resolved_at` alone
 * would turn earlier messages into later ones.
 */
export const TEST_SUPPORT_AGE_COLUMNS = {
  orders: [
    "acceptance_deadline",
    "submitted_at",
    "accepted_at",
    "delivered_at",
    "auto_confirm_due_at",
    "delivery_confirmed_at",
    "clearance_eligible_at",
    "status_changed_at",
  ],
  payments: ["clearance_eligible_at", "received_at"],
  rfqs: ["deadline", "published_at"],
  quotations: ["valid_until", "submitted_at"],
  // created_at / investigation_started_at: the dispute SLA and age reads judge them (reviewer N-2, T6-22).
  disputes: ["first_response_due", "resolved_at", "created_at", "investigation_started_at"],
  tickets: ["first_response_due", "resolution_due", "resolved_at", "sla_paused_at", "created_at"],
  documents: ["expires_at"],
} as const satisfies Record<TestSupportAgeEntity, readonly string[]>;
/** Child rows moved together with their parent record. */
export const TEST_SUPPORT_AGE_CHILD_COLUMNS = { tickets: { ticket_messages: ["created_at"] } } as const;
/** `date` columns: moved by `floor(hours / 24)` days, unchanged below 24 h. */
export const TEST_SUPPORT_AGE_DATE_COLUMNS = { quotations: ["valid_until"], documents: ["expires_at"] } as const;
/** At most 90 days per call (ADR-012 item 6). */
export const TEST_SUPPORT_AGE_MAX_HOURS = 2160;

const ageRefSchema = z.discriminatedUnion("entity", [
  z.strictObject({ entity: z.literal("orders"), ref: orderIdSchema }),
  z.strictObject({ entity: z.literal("payments"), ref: orderIdSchema }),
  z.strictObject({ entity: z.literal("rfqs"), ref: publicIdSchema("RFQ") }),
  z.strictObject({ entity: z.literal("quotations"), ref: publicIdSchema("QT") }),
  z.strictObject({ entity: z.literal("disputes"), ref: publicIdSchema("DSP") }),
  z.strictObject({ entity: z.literal("tickets"), ref: publicIdSchema("TKT") }),
  z.strictObject({ entity: z.literal("documents"), ref: uuidSchema }),
]);

/** TSUP-07 body: one N-owned record, or "all" N-owned rows of `entities`, moved `hours` into the past. */
export const testSupportAgeRequestSchema = z
  .strictObject({
    namespace: testFixtureNamespaceSchema,
    target: z.union([ageRefSchema, z.literal("all")]),
    entities: z.array(z.enum(TEST_SUPPORT_AGE_ENTITIES)).min(1).optional(),
    hours: z.number().int().min(1).max(TEST_SUPPORT_AGE_MAX_HOURS),
  })
  .refine((v) => (v.target === "all") === (v.entities !== undefined), {
    message: 'entities is required with target "all" and not allowed with one record',
    path: ["entities"],
  })
  .refine((v) => v.entities === undefined || new Set(v.entities).size === v.entities.length, {
    message: "List each entity once",
    path: ["entities"],
  });
export type TestSupportAgeRequest = z.infer<typeof testSupportAgeRequestSchema>;

export const testSupportAgeResultSchema = z.strictObject({
  namespace: z.string(),
  hours: z.number().int(),
  rows: z.record(z.string(), z.number().int()),
  records: z
    .array(
      z.strictObject({
        entity: z.enum(TEST_SUPPORT_AGE_ENTITIES),
        ref: z.string(),
        columns: z.array(z.string()),
      }),
    )
    .max(500),
});

// ---- TSUP-08 facts (ADR-012 item 7) ----------------------------------------------------------------------------------

export const testSupportFactsQuerySchema = z.object({
  namespace: testFixtureNamespaceSchema,
  order: orderIdSchema,
});

export const testSupportFactsSchema = z.strictObject({
  namespace: z.string(),
  order: z.strictObject({
    id: z.string(),
    clearanceEligibleAt: isoDateTime.nullable(),
    shipments: z.array(
      z.strictObject({ id: z.string(), deliveryEvidenceCount: z.number().int().min(0) }),
    ),
  }),
});

// ---- CRON-10 rate_limits purge (C6-8) ----------------------------------------------------------------------------

/**
 * Rows untouched for longer than this are purged: longer than the longest counter window (24 h, `tz:lock-mail`) and
 * the longest session a key can be bound to (7 days with remember-me, `tz:2fa-session:<session id>`).
 */
export const RATE_LIMIT_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
export const RATE_LIMIT_PURGE_BATCH = 5000;
export const RATE_LIMIT_PURGE_MAX_BATCHES = 40;
export const RATE_LIMIT_PURGE_JOB = "rate-limits-purge";
