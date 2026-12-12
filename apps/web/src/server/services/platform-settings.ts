// SET-01 / SET-02 (T5-12; WF-075 `/admin/settings/system` and the 03 §E settings sections; CTO D12, BR-ADM-01).
// - Section → key: system `admin.settings.system`, security `admin.settings.security`, marketplace
//   `admin.settings.marketplace` (Super Admin); fees `admin.settings.fees` (Super Admin, Finance); orders
//   `admin.settings.orders` (Super Admin, Operations). Without the section key → 403.
// - Writable only where approved: `system.maintenance` (BR-ADM-01; CFG-01 reads the same `system_settings` row on the
//   next request). `orders.*` only with FF_EDITABLE_ORDER_RULES (BR-ORD-31 proposed, B-16); the admin IP allowlist and
//   supported countries only with FF_EDITABLE_PLATFORM_SETTINGS (BR-ADM-18 proposed, B-101). Every other key is a
//   fixed business-rule value shown read-only with its source (422 `read_only`); an unknown key → 422.
// - Fixed values come from the code constants the engines enforce (never from an editable row), so the screen cannot
//   drift from what the server does.
// - Audit `system_setting.updated` (before / after) per changed key, in the same transaction as the write.
import type { Prisma } from "@tenzen/db";
import {
  CURRENCIES,
  DEFAULT_CURRENCY,
  ORDER_ACCEPTANCE_DAYS,
  ORDER_AUTO_CONFIRM_DAYS,
  ORDER_CLEARANCE_DAYS,
  SETTLEMENT_SECOND_APPROVAL_THRESHOLD_USD_MINOR,
  STAFF_IDLE_TIMEOUT_SECONDS,
  can,
  countryCodeSchema,
  uploadLimits,
  type FlagKey,
  type PermissionKey,
  type SettingsSection,
} from "@tenzen/shared";
import { z } from "zod";
import { actorOf, audit, type RequestMeta } from "../audit";
import { getAuthPolicy } from "../auth";
import { db } from "../db";
import { getFlags } from "../flags";
import { ApiError, forbidden, validationFailed, zodIssues, type ValidationIssue } from "../http/errors";
import { RATE_CLASSES } from "../http/rate-limit";
import { assertWriteAllowed } from "../http/write-gate";
import type { SessionContext } from "../session";

type Flags = Record<FlagKey, boolean>;

export const SECTION_PERMISSION: Record<SettingsSection, PermissionKey> = {
  system: "admin.settings.system",
  security: "admin.settings.security",
  marketplace: "admin.settings.marketplace",
  fees: "admin.settings.fees",
  orders: "admin.settings.orders",
};

const maintenanceSchema = z.strictObject({
  enabled: z.boolean(),
  message: z.string().trim().max(500).nullable().optional(),
  until: z.iso.datetime({ offset: true }).nullable().optional(),
});
const ipOrCidr = z.union([z.ipv4(), z.ipv6(), z.cidrv4(), z.cidrv6()]);
const uniqueArray = <T extends z.ZodType>(item: T, max: number) =>
  z.array(item).max(max).refine((a) => new Set(a as unknown[]).size === a.length, "Values must be unique");
const days = z.number().int().min(1).max(60);
/** A percentage from 0 to 100 with at most two decimals (basis points are whole numbers). */
const platformFeePercentSchema = z
  .number()
  .min(0)
  .max(100)
  .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-9, "Use at most two decimals.");

interface SettingDef {
  key: string;
  section: SettingsSection;
  /** The rule or ruling that fixes the value (SettingValue.source). */
  source: string;
  /** Proposed flag that makes it editable. */
  flag?: FlagKey;
  /** Approved as editable without a flag (BR-ADM-01). */
  editable?: true;
  /** Value check for SET-02 (editable keys only). */
  schema?: z.ZodType;
  /** The value shown: stored row (editable keys) or the fixed constant. */
  fixed: (flags: Flags) => Promise<unknown> | unknown;
}

/** Normalises a validated value before it is stored (maintenance fields default to null). */
function normalise(key: string, value: unknown): Prisma.InputJsonValue {
  if (key === "system.maintenance") {
    const v = value as z.infer<typeof maintenanceSchema>;
    return { enabled: v.enabled, message: v.message ?? null, until: v.until ?? null };
  }
  return value as Prisma.InputJsonValue;
}

export const SETTING_DEFS: readonly SettingDef[] = [
  {
    key: "system.maintenance",
    section: "system",
    source: "BR-ADM-01",
    editable: true,
    schema: maintenanceSchema,
    fixed: () => ({ enabled: false, message: null, until: null }),
  },
  {
    key: "system.localization",
    section: "system",
    source: "D-04, BR-GEN-16",
    fixed: () => ({ language: "en", languages: ["en"], languageLocked: true, dateFormat: "D MMM YYYY" }),
  },
  { key: "system.upload_limits", section: "system", source: "D-25 J5", fixed: (flags) => uploadLimits(flags) },
  { key: "system.rate_limits", section: "system", source: "API_REFERENCE Rate limits", fixed: () => RATE_CLASSES },
  { key: "security.staff_2fa_required", section: "security", source: "BR-AUTH-01, BR-ADM-03", fixed: () => true },
  {
    key: "security.staff_idle_timeout_minutes",
    section: "security",
    source: "BR-AUTH-02",
    fixed: () => STAFF_IDLE_TIMEOUT_SECONDS / 60,
  },
  {
    key: "security.password_policy",
    section: "security",
    source: "AUTH policy (B-24)",
    fixed: async () => {
      const p = await getAuthPolicy();
      return { minLength: p.passwordMinLength, otpExpiryMinutes: Math.round(p.otpExpiresInSeconds / 60) };
    },
  },
  {
    key: "security.admin_ip_allowlist",
    section: "security",
    source: "B-101",
    flag: "FF_EDITABLE_PLATFORM_SETTINGS",
    schema: uniqueArray(ipOrCidr, 100),
    // B-101 default: empty = every IP (no allowlist enforced).
    fixed: () => [],
  },
  { key: "marketplace.currencies", section: "marketplace", source: "D-07, BR-FIN-15", fixed: () => [...CURRENCIES] },
  { key: "marketplace.default_currency", section: "marketplace", source: "D-07", fixed: () => DEFAULT_CURRENCY },
  {
    key: "marketplace.supported_countries",
    section: "marketplace",
    source: "B-101",
    flag: "FF_EDITABLE_PLATFORM_SETTINGS",
    schema: uniqueArray(countryCodeSchema, 250),
    // B-101 default: empty = every ISO 3166 country (no restriction).
    fixed: () => [],
  },
  {
    // BR-FIN-07 (approved D-31, B-17): 0 % in V1, editable by Super Admin and Finance (`admin.settings.fees`) while
    // FF_PLATFORM_FEE is on. STL-02 and PAY-09 compute the fee from this value (`platformFeePercent`).
    key: "fees.platform_fee_percent",
    section: "fees",
    source: "B-17, BR-FIN-07",
    flag: "FF_PLATFORM_FEE",
    schema: platformFeePercentSchema,
    fixed: () => 0,
  },
  {
    key: "finance.second_approval_threshold_usd",
    section: "fees",
    source: "BR-FIN-04",
    fixed: () => Number(SETTLEMENT_SECOND_APPROVAL_THRESHOLD_USD_MINOR / 100n),
  },
  {
    key: "orders.auto_cancel_days",
    section: "orders",
    source: "BR-ORD-31, B-16",
    flag: "FF_EDITABLE_ORDER_RULES",
    schema: days,
    fixed: () => ORDER_ACCEPTANCE_DAYS,
  },
  {
    key: "orders.auto_confirm_days",
    section: "orders",
    source: "BR-ORD-31, B-16",
    flag: "FF_EDITABLE_ORDER_RULES",
    schema: days,
    fixed: () => ORDER_AUTO_CONFIRM_DAYS,
  },
  {
    key: "orders.clearance_days",
    section: "orders",
    source: "BR-ORD-31, B-16",
    flag: "FF_EDITABLE_ORDER_RULES",
    schema: days,
    fixed: () => ORDER_CLEARANCE_DAYS,
  },
];

const DEF_BY_KEY = new Map(SETTING_DEFS.map((d) => [d.key, d]));

/** Whether SET-02 accepts the key now (approved editable, or its proposed flag is on). */
export function isEditable(def: SettingDef, flags: Flags): boolean {
  return def.editable === true || (def.flag !== undefined && flags[def.flag] === true);
}

/** Stored rows are read for editable-capable keys only; fixed values never come from a row. */
const storable = (def: SettingDef) => def.editable === true || def.flag !== undefined;

function assertSection(ctx: SessionContext, section: SettingsSection): void {
  if (!can(ctx.principal, SECTION_PERMISSION[section])) throw forbidden("missing_permission");
}

async function sectionView(section: SettingsSection, flags: Flags) {
  const defs = SETTING_DEFS.filter((d) => d.section === section);
  const rows = await db().systemSetting.findMany({
    where: { key: { in: defs.filter(storable).map((d) => d.key) } },
    select: { key: true, value: true, updatedAt: true, updatedBy: { select: { id: true, name: true } } },
  });
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const values = await Promise.all(
    defs.map(async (d) => {
      const editable = isEditable(d, flags);
      // A stored value counts while the key is editable; with its flag off the fixed value is the one enforced.
      const row = editable ? byKey.get(d.key) : undefined;
      return {
        key: d.key,
        value: (row?.value ?? (await d.fixed(flags))) as Prisma.JsonValue,
        editable,
        source: d.source,
        flag: d.flag ?? null,
        updatedAt: row ? row.updatedAt.toISOString() : null,
        updatedBy: row?.updatedBy ? { id: row.updatedBy.id, name: row.updatedBy.name, kind: "staff" as const, role: null } : null,
      };
    }),
  );
  return { section, values };
}

/** SET-01: one section with every value, its source and whether the caller may change it now. */
export async function getSettingsSection(ctx: SessionContext, section: SettingsSection) {
  assertSection(ctx, section);
  return sectionView(section, await getFlags());
}

/** SET-02: validates every key first (nothing is written on any error), then writes and audits per changed key. */
export async function updateSettingsSection(
  ctx: SessionContext,
  section: SettingsSection,
  input: { values: { key: string; value: unknown }[] },
  meta: RequestMeta,
) {
  assertWriteAllowed(ctx);
  assertSection(ctx, section);
  const flags = await getFlags();
  const issues: ValidationIssue[] = [];
  const readOnly: string[] = [];
  const seen = new Set<string>();
  const parsed: { def: SettingDef; value: Prisma.InputJsonValue }[] = [];
  input.values.forEach((item, i) => {
    const def = DEF_BY_KEY.get(item.key);
    if (!def || def.section !== section) {
      issues.push({ path: `values.${i}.key`, code: "unknown_setting", message: "This setting does not exist in this section." });
      return;
    }
    if (seen.has(item.key)) {
      issues.push({ path: `values.${i}.key`, code: "duplicate", message: "Each setting at most once." });
      return;
    }
    seen.add(item.key);
    if (!isEditable(def, flags) || !def.schema) {
      readOnly.push(item.key);
      issues.push({ path: `values.${i}.key`, code: "read_only", message: `${item.key} is fixed (${def.source}).` });
      return;
    }
    const r = def.schema.safeParse(item.value);
    if (!r.success) {
      for (const iss of zodIssues(r.error)) issues.push({ ...iss, path: `values.${i}.value${iss.path ? `.${iss.path}` : ""}` });
      return;
    }
    parsed.push({ def, value: normalise(def.key, r.data) });
  });
  if (readOnly.length) {
    throw new ApiError("VALIDATION_FAILED", "Some of these settings are fixed and can't be changed.", {
      reason: "read_only",
      fields: readOnly,
      issues,
    });
  }
  if (issues.length) throw validationFailed(issues);

  await db().$transaction(async (tx) => {
    for (const { def, value } of parsed) {
      const existing = await tx.systemSetting.findUnique({ where: { key: def.key }, select: { id: true, value: true } });
      const before = existing?.value ?? ((await def.fixed(flags)) as Prisma.JsonValue);
      if (JSON.stringify(before) === JSON.stringify(value)) continue;
      const row = await tx.systemSetting.upsert({
        where: { key: def.key },
        create: { key: def.key, value, description: `${def.key} (${def.source})`, updatedById: ctx.user.id },
        update: { value, updatedById: ctx.user.id },
        select: { id: true },
      });
      await audit(tx, {
        actor: actorOf(ctx),
        action: "system_setting.updated",
        entityType: "SystemSetting",
        entityId: row.id,
        before: { key: def.key, value: before },
        after: { key: def.key, value },
        metadata: { section },
        meta,
      });
    }
  });
  return sectionView(section, flags);
}

/**
 * BR-FIN-07 (approved D-31, B-17): the platform fee in basis points (1 % = 100) the finance engines apply. 0 while
 * FF_PLATFORM_FEE is off or nothing is stored (0 % in V1); with the flag on, the stored SET-02 value.
 */
export async function platformFeeBps(flags: Partial<Flags>, client: Pick<ReturnType<typeof db>, "systemSetting"> = db()): Promise<bigint> {
  if (flags.FF_PLATFORM_FEE !== true) return 0n;
  const row = await client.systemSetting.findUnique({ where: { key: "fees.platform_fee_percent" }, select: { value: true } });
  const parsed = platformFeePercentSchema.safeParse(row?.value ?? 0);
  return parsed.success ? BigInt(Math.round(parsed.data * 100)) : 0n;
}

/** The fee on `grossMinor` at `bps` basis points, half up (amounts are non-negative). */
export function platformFeeMinor(grossMinor: bigint, bps: bigint): bigint {
  if (bps <= 0n || grossMinor <= 0n) return 0n;
  return (grossMinor * bps * 2n + 10_000n) / 20_000n;
}

/** "0", "2.5" … the percentage text of `bps`. */
export const platformFeePercentText = (bps: bigint): string => String(Number(bps) / 100);
