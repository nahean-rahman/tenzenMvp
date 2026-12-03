// Zod schemas for the M5 admin platform API (docs/api/openapi.yaml, x-milestone M5; T5-02 commit f3cdbc5): admin
// dashboard (ADASH-01), audit search and export (AUD-01…03), platform settings (SET-01/02), notification templates
// (NTPL-01/02), custom roles (ROLE-01…04) and the buyer order facets (ORD-15). Owned by backend package D (T5-12) after
// T5-07; shared with the frontend. `m5.test.ts` compares every schema with the contract.
// Zod is configured (jitless in the browser) before this module creates a schema; see zod-config.ts.
import "../zod-config";
import { z } from "zod";
import { STAFF_ROLES } from "../permissions";
import { ORDER_STATUSES } from "../status-machines";
import { countryCodeSchema, cursorSchema, limitSchema, uuidSchema } from "./m0";
import { supplierIdSchema } from "./m1";
import { NOTIFICATION_EVENT_KEYS, queryArray } from "./m2";
import { actorRefSchema, moneyResponseSchema, orderStatusCountsSchema } from "./m4";
import { auditEventSchema } from "./m5-finance";

const isoDateTime = z.iso.datetime({ offset: true });
const isoDate = z.iso.date();
const q = z.string().min(1).max(200);
const unique = (a: readonly unknown[]) => new Set(a).size === a.length;

/** components/schemas/AdminDashboard */
export const adminDashboardSchema = z.strictObject({
  range: z.strictObject({
    from: isoDateTime,
    to: isoDateTime,
  }),
  masked: z.boolean(),
  marketplace: z.strictObject({
    totalBuyers: z.number().int().min(0),
    totalSuppliers: z.number().int().min(0),
    verifiedSuppliers: z.number().int().min(0),
    approvedProducts: z.number().int().min(0),
    openRfqs: z.number().int().min(0),
    activeOrders: z.number().int().min(0),
  }),
  attention: z.strictObject({
    pendingVerification: z.number().int().min(0),
    productsAwaitingModeration: z.number().int().min(0),
    shipmentsInTransit: z.number().int().min(0),
    shipmentsDelayed: z.number().int().min(0),
    openTickets: z.number().int().min(0),
    ticketsSlaAtRisk: z.number().int().min(0),
    openDisputes: z.number().int().min(0),
    paymentsPendingClearance: z.number().int().min(0),
  }),
  charts: z.strictObject({
    grossTradeValue: z.array(
      z.strictObject({
        month: z.string().regex(/^[0-9]{4}-[0-9]{2}$/),
        amountUsd: moneyResponseSchema.nullable(),
      }),
    ),
    ordersByStatus: orderStatusCountsSchema,
    newCompanies: z.array(
      z.strictObject({
        month: z.string().regex(/^[0-9]{4}-[0-9]{2}$/),
        buyers: z.number().int().min(0),
        suppliers: z.number().int().min(0),
      }),
    ),
    topCategoriesByRfqs: z
      .array(
        z.strictObject({
          categoryId: uuidSchema,
          name: z.string(),
          rfqs: z.number().int().min(0),
        }),
      )
      .max(10),
    buyerCountries: z
      .array(
        z.strictObject({
          country: countryCodeSchema,
          buyers: z.number().int().min(0),
        }),
      )
      .max(20),
  }),
  clearance: z.strictObject({
    pendingUsd: moneyResponseSchema.nullable(),
    clearedUsd: moneyResponseSchema.nullable(),
    exceptionsUsd: moneyResponseSchema.nullable(),
  }),
  recentActivity: z.array(auditEventSchema).max(10),
  alerts: z.array(
    z.strictObject({
      kind: z.enum(["settlement_failed", "document_expiring", "unusual_activity", "job_failed"]),
      count: z.number().int().min(0),
      latestAt: isoDateTime.nullable().optional(),
      link: z.string(),
    }),
  ),
});
export type AdminDashboard = z.infer<typeof adminDashboardSchema>;

/** components/schemas/AuditLogEntry */
export const auditLogEntrySchema = z.strictObject({
  id: uuidSchema,
  at: isoDateTime,
  actor: actorRefSchema,
  impersonator: actorRefSchema.nullable().optional(),
  action: z.string(),
  entityType: z.string(),
  entityId: z.string().nullable(),
  entityPublicId: z.string().nullable().optional(),
  ip: z.string().nullable().optional(),
  userAgent: z.string().nullable().optional(),
  reason: z.string().nullable().optional(),
  hasDiff: z.boolean(),
});
export type AuditLogEntry = z.infer<typeof auditLogEntrySchema>;

/** components/schemas/AuditLogDetail */
export const auditLogDetailSchema = auditLogEntrySchema.extend({
  before: z.record(z.string(), z.unknown()).nullable(),
  after: z.record(z.string(), z.unknown()).nullable(),
  metadata: z.record(z.string(), z.unknown()).nullable(),
  masked: z.boolean(),
  maskedFields: z.array(z.string()),
});
export type AuditLogDetail = z.infer<typeof auditLogDetailSchema>;

/** components/schemas/AuditLogPage */
export const auditLogPageSchema = z.strictObject({
  items: z.array(auditLogEntrySchema),
  nextCursor: z.string().nullable(),
});
export type AuditLogPage = z.infer<typeof auditLogPageSchema>;

/** components/schemas/BuyerOrderFacets */
export const buyerOrderFacetsSchema = z.strictObject({
  suppliers: z.array(
    z.strictObject({
      id: supplierIdSchema,
      name: z.string(),
      orders: z.number().int().min(1),
    }),
  ),
});
export type BuyerOrderFacets = z.infer<typeof buyerOrderFacetsSchema>;

/** components/schemas/CustomRole */
export const customRoleSchema = z.strictObject({
  id: uuidSchema,
  name: z.string().max(60),
  description: z.string().max(500).nullable(),
  permissions: z.array(z.string()),
  assignedUserIds: z.array(uuidSchema),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
  updatedBy: actorRefSchema.nullable().optional(),
  version: z.number().int().min(1),
});
export type CustomRole = z.infer<typeof customRoleSchema>;

/** components/schemas/CustomRoleCreate */
export const customRoleCreateSchema = z.strictObject({
  name: z.string().trim().min(2).max(60),
  description: z.string().trim().max(500).optional(),
  permissions: z
    .array(z.string().trim().max(80))
    .min(1)
    .max(200)
    .refine(unique, "Values must be unique"),
  assignedUserIds: z.array(uuidSchema).max(200).refine(unique, "Values must be unique").optional(),
});
export type CustomRoleCreateInput = z.input<typeof customRoleCreateSchema>;

/** components/schemas/CustomRoleUpdate */
export const customRoleUpdateSchema = z.strictObject({
  name: z.string().trim().min(2).max(60).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  permissions: z
    .array(z.string().trim().max(80))
    .min(1)
    .max(200)
    .refine(unique, "Values must be unique")
    .optional(),
  assignedUserIds: z.array(uuidSchema).max(200).refine(unique, "Values must be unique").optional(),
  version: z.number().int().min(1),
});
export type CustomRoleUpdateInput = z.input<typeof customRoleUpdateSchema>;

/** components/schemas/DashboardRange */
export const DASHBOARD_RANGE_VALUES = ["7d", "30d", "90d", "custom"] as const;
export type DashboardRange = (typeof DASHBOARD_RANGE_VALUES)[number];
export const dashboardRangeSchema = z.enum(DASHBOARD_RANGE_VALUES);

/** components/schemas/NotificationTemplateChannel */
export const NOTIFICATION_TEMPLATE_CHANNEL_VALUES = ["in_app", "email"] as const;
export type NotificationTemplateChannel = (typeof NOTIFICATION_TEMPLATE_CHANNEL_VALUES)[number];
export const notificationTemplateChannelSchema = z.enum(NOTIFICATION_TEMPLATE_CHANNEL_VALUES);

/** components/schemas/NotificationTemplate */
export const notificationTemplateSchema = z.strictObject({
  id: uuidSchema,
  key: z.string(),
  eventKey: z.enum(NOTIFICATION_EVENT_KEYS),
  channel: z.enum(NOTIFICATION_TEMPLATE_CHANNEL_VALUES),
  subject: z.string().max(160).nullable(),
  body: z.string().max(5000),
  placeholders: z.array(z.string().regex(/^[a-zA-Z][a-zA-Z0-9]*$/)),
  isDefault: z.boolean(),
  updatedAt: isoDateTime,
  updatedBy: actorRefSchema.nullable().optional(),
});
export type NotificationTemplate = z.infer<typeof notificationTemplateSchema>;

/** components/schemas/NotificationTemplateList */
export const notificationTemplateListSchema = z.strictObject({
  items: z.array(notificationTemplateSchema),
});
export type NotificationTemplateList = z.infer<typeof notificationTemplateListSchema>;

/** components/schemas/NotificationTemplateUpdate */
export const notificationTemplateUpdateSchema = z.strictObject({
  subject: z.string().trim().min(1).max(160).nullable().optional(),
  body: z.string().trim().min(1).max(5000).optional(),
  resetToDefault: z.boolean().optional(),
});
export type NotificationTemplateUpdateInput = z.input<typeof notificationTemplateUpdateSchema>;

/** components/schemas/PermissionKeyInfo */
export const permissionKeyInfoSchema = z.strictObject({
  key: z.string(),
  area: z.string(),
  assignable: z.boolean(),
});
export type PermissionKeyInfo = z.infer<typeof permissionKeyInfoSchema>;

/** components/schemas/SystemRoleInfo */
export const systemRoleInfoSchema = z.strictObject({
  role: z.enum(STAFF_ROLES),
  permissions: z.array(z.string()),
  editable: z.boolean(),
});
export type SystemRoleInfo = z.infer<typeof systemRoleInfoSchema>;

/** components/schemas/RoleMatrix */
export const roleMatrixSchema = z.strictObject({
  systemRoles: z.array(systemRoleInfoSchema),
  customRoles: z.array(customRoleSchema),
  permissionKeys: z.array(permissionKeyInfoSchema),
});
export type RoleMatrix = z.infer<typeof roleMatrixSchema>;

/** components/schemas/SettingValue */
export const settingValueSchema = z.strictObject({
  key: z.string(),
  value: z.json(),
  editable: z.boolean(),
  source: z.string(),
  flag: z.string().nullable().optional(),
  updatedAt: isoDateTime.nullable().optional(),
  updatedBy: actorRefSchema.nullable().optional(),
});
export type SettingValue = z.infer<typeof settingValueSchema>;

/** components/schemas/SettingsSection: 06 §14 sections served by SET-01/02 (scope §7, ROLES_AND_PERMISSIONS "Settings ownership"). Roles & permissions = ROLE-01…04, Notifications = NTPL-01/02, FX rates = FX-02/03, Staff accounts = AUSR (M1 */
export const SETTINGS_SECTION_VALUES = [
  "system",
  "security",
  "marketplace",
  "fees",
  "orders",
] as const;
export type SettingsSection = (typeof SETTINGS_SECTION_VALUES)[number];
export const settingsSectionSchema = z.enum(SETTINGS_SECTION_VALUES);

/** components/schemas/SettingsSectionView */
export const settingsSectionViewSchema = z.strictObject({
  section: z.enum(SETTINGS_SECTION_VALUES),
  values: z.array(settingValueSchema),
});
export type SettingsSectionView = z.infer<typeof settingsSectionViewSchema>;

/** components/schemas/SettingsUpdate */
export const settingsUpdateSchema = z.strictObject({
  values: z
    .array(
      z.strictObject({
        key: z.string().trim().max(120),
        value: z.json(),
      }),
    )
    .min(1)
    .max(20),
});
export type SettingsUpdateInput = z.input<typeof settingsUpdateSchema>;

// ---- Path and query parameters ---------------------------------------------------------------------------------
/** ORD-15 GET /api/v1/buyer/orders/facets query. */
export const getBuyerOrderFacetsQuerySchema = z.object({
  status: queryArray(z.enum(ORDER_STATUSES), 13).optional(),
});
/** NTPL-01 GET /api/v1/admin/settings/notification-templates query. */
export const adminListNotificationTemplatesQuerySchema = z.object({
  eventKey: z.enum(NOTIFICATION_EVENT_KEYS).optional(),
  channel: z.enum(NOTIFICATION_TEMPLATE_CHANNEL_VALUES).optional(),
  q: q.optional(),
});
/** Path parameters: templateId. */
export const templateParamsSchema = z.object({ templateId: uuidSchema });
/** ADASH-01 GET /api/v1/admin/dashboard query. */
export const adminGetDashboardQuerySchema = z.object({
  range: z.enum(DASHBOARD_RANGE_VALUES).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
});
/** AUD-01 GET /api/v1/admin/audit-logs query. */
export const adminListAuditLogsQuerySchema = z.object({
  actorId: uuidSchema.optional(),
  action: z.string().trim().max(80).optional(),
  entityType: z.string().trim().max(60).optional(),
  entityId: z.string().trim().max(60).optional(),
  from: isoDateTime.optional(),
  to: isoDateTime.optional(),
  cursor: cursorSchema.optional(),
  limit: limitSchema,
});
/** Path parameters: auditLogId. */
export const auditLogParamsSchema = z.object({ auditLogId: uuidSchema });
/** AUD-03 GET /api/v1/admin/audit-logs/export query. */
export const adminExportAuditLogsQuerySchema = z.object({
  actorId: uuidSchema.optional(),
  action: z.string().trim().max(80).optional(),
  entityType: z.string().trim().max(60).optional(),
  entityId: z.string().trim().max(60).optional(),
  from: isoDateTime,
  to: isoDateTime,
});
/** Path parameters: roleId. */
export const roleParamsSchema = z.object({ roleId: uuidSchema });
/** Path parameters: section. */
export const sectionParamsSchema = z.object({ section: z.enum(SETTINGS_SECTION_VALUES) });

// ---- Audit actions (x-audit-event of this package's operations; ADR-011 items 1 and 12, scope §5 M10) -----------------
/** Every audit action an operation of this package lists in `x-audit-event` (m5.test.ts keeps it equal to the contract). */
export const ADMIN_PLATFORM_AUDIT_EVENTS = [
  "audit_log.exported",
  "custom_role.created",
  "custom_role.deleted",
  "custom_role.updated",
  "notification_template.updated",
  "system_setting.updated",
] as const;
export type AdminPlatformAuditEvent = (typeof ADMIN_PLATFORM_AUDIT_EVENTS)[number];
