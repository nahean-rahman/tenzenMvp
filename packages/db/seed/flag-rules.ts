// Seeded flagging rules (WF-090, FLAG-01..06) in the shape the API and the rules editor use:
// `flag_rules.conditions = { matchType, config }` (apps/web/src/server/services/flag-rules.ts definitionOf(),
// packages/shared FlagRuleConfig). UX review M1 UX-26: earlier seeds stored `{any|all: [{field, op, …}]}`, which the
// editor rendered as "Text contains" with no terms.
//
// Public IDs: FR- is a counter prefix (next_public_id('FR')). The API test run database is migrated but seeded only
// by the tests that need it, so a test may already have created FR-0001..; the seed then keeps its deterministic row
// id and lets the database issue a free FR- number instead of failing (flake: "FR-0004..0006 already belong to other
// rows"). The FR counter is raised before the insert so rules created while the seed runs never take a seed number.
import type { Prisma } from "../src/generated/client";
import { log, raiseCounterAbove, uid, type Db } from "./helpers";
import { userId } from "./identity";

type MatchType = "keyword_any" | "field_missing" | "numeric_range" | "document_expired";
interface RuleConfig {
  keywords?: string[];
  fields?: string[];
  field?: string;
  min?: number;
  max?: number;
}
interface SeedRule {
  publicId: string;
  name: string;
  description: string;
  target: "product" | "supplier" | "message";
  matchType: MatchType;
  config: RuleConfig;
  action: "flag" | "hold" | "warn";
  severity: "low" | "medium" | "high";
  enabled: boolean;
  createdBy: string;
  /** The conditions JSON earlier seed versions wrote, for the guarded repair of existing databases. */
  legacy: { conditions: Prisma.InputJsonValue; name: string; description: string | null };
}

const TANVIR = "tanvir.hasan@example.test";
const FARHANA = "farhana.akter@example.test";

export const SEED_FLAG_RULES: SeedRule[] = [
  {
    publicId: "FR-0001",
    name: "Supplier profile missing key details",
    description: "The company profile has no website or no certifications listed. Ask the supplier to complete it.",
    target: "supplier",
    matchType: "field_missing",
    config: { fields: ["website", "certifications"] },
    action: "flag",
    severity: "low",
    enabled: true,
    createdBy: FARHANA,
    legacy: {
      name: "Unverified supplier older than 14 days",
      description: null,
      conditions: {
        all: [
          { field: "verificationLevel", op: "eq", value: "unverified" },
          { field: "daysSinceCreated", op: "gt", value: 14 },
        ],
      },
    },
  },
  {
    publicId: "FR-0002",
    name: "Expired verification document",
    description: "The supplier holds a verification document past its expiry date.",
    target: "supplier",
    matchType: "document_expired",
    config: {},
    action: "flag",
    severity: "medium",
    enabled: true,
    createdBy: FARHANA,
    legacy: {
      name: "Response rate below 80%",
      description: null,
      conditions: { all: [{ field: "responseRate", op: "lt", value: 80 }] },
    },
  },
  {
    publicId: "FR-0003",
    name: "Unusually low unit price",
    description: "Lowest unit price is US$0.40 or less. Check for a pricing error or a misdescribed product.",
    target: "product",
    matchType: "numeric_range",
    config: { field: "priceMin", min: 0, max: 0.4 },
    action: "flag",
    severity: "high",
    enabled: true,
    createdBy: TANVIR,
    legacy: {
      name: "Product price far below category median",
      description: null,
      conditions: { all: [{ field: "priceVsCategoryMedianPct", op: "lt", value: 50 }] },
    },
  },
  {
    publicId: "FR-0004",
    name: "Prohibited words",
    description: "Title, description or keywords contain a term for goods Tenzen does not list.",
    target: "product",
    matchType: "keyword_any",
    config: { keywords: ["ivory", "tortoiseshell", "tiger skin", "counterfeit", "replica", "narcotic"] },
    action: "hold",
    severity: "high",
    enabled: true,
    createdBy: TANVIR,
    legacy: {
      name: "Prohibited words",
      description: "Title or description contains a blocked term.",
      conditions: { any: [{ field: "title|description", op: "contains_any", list: "prohibited_terms" }] },
    },
  },
  {
    publicId: "FR-0005",
    name: "Brand or logo keywords",
    description: "Mentions branded or licensed artwork. Check the images for third-party logos before approving.",
    target: "product",
    matchType: "keyword_any",
    config: { keywords: ["brand print", "logo print", "club crest", "official merchandise", "licensed design"] },
    action: "flag",
    severity: "medium",
    enabled: true,
    createdBy: TANVIR,
    legacy: {
      name: "Brand keywords",
      description: "Matches the protected brand list.",
      conditions: { any: [{ field: "title|description|image_text", op: "matches_list", list: "brands" }] },
    },
  },
  {
    publicId: "FR-0006",
    name: "Off-platform contact",
    description: "A first message asks to continue on a messaging app or by e-mail. Warns the sender.",
    target: "message",
    matchType: "keyword_any",
    config: { keywords: ["whatsapp", "wechat", "telegram", "skype", "email me", "call me"] },
    action: "warn",
    severity: "low",
    enabled: false,
    createdBy: FARHANA,
    legacy: {
      name: "Off-platform contact",
      description: "Phone number or e-mail in a first message. Warn sender needs FF_FLAG_RULE_EXTRAS.",
      conditions: { any: [{ field: "body", op: "contains_contact" }] },
    },
  },
];

const definitionOf = (r: SeedRule) => ({ matchType: r.matchType, config: r.config }) as unknown as Prisma.InputJsonValue;

/**
 * Seed self-check (UX-26): the condition the WF-090 editor renders must be non-empty for every rule, i.e. the config
 * satisfies the API's assertRuleDefinition() for its match type. Also checks rules already in the database that carry
 * a seed id, so a staging row the repair could not converge is reported instead of shown blank.
 */
export function ruleConditionIssue(conditions: unknown): string | null {
  const c = (conditions ?? {}) as { matchType?: string; config?: RuleConfig };
  const cfg = c.config ?? {};
  switch (c.matchType) {
    case "keyword_any":
      return cfg.keywords?.some((k) => k.trim()) ? null : "keyword_any without keywords";
    case "field_missing":
      return cfg.fields?.length ? null : "field_missing without fields";
    case "numeric_range":
      if (!cfg.field) return "numeric_range without a field";
      if (cfg.min === undefined && cfg.max === undefined) return "numeric_range without bounds";
      if (cfg.min !== undefined && cfg.max !== undefined && cfg.min > cfg.max) return "numeric_range min > max";
      return null;
    case "document_expired":
      return null;
    default:
      return `unknown matchType ${String(c.matchType)}`;
  }
}

export async function seedFlagRules(db: Db): Promise<void> {
  for (const r of SEED_FLAG_RULES) {
    const issue = ruleConditionIssue(definitionOf(r));
    if (issue) throw new Error(`seed: flag rule ${r.publicId} has no renderable condition (${issue})`);
  }
  const top = Math.max(...SEED_FLAG_RULES.map((r) => Number(r.publicId.slice(3))));
  await db.$executeRawUnsafe(
    `INSERT INTO id_counter (prefix, value) VALUES ('FR', $1) ON CONFLICT (prefix) DO UPDATE SET value = GREATEST(id_counter.value, EXCLUDED.value)`,
    top,
  );

  let inserted = 0;
  let renumbered = 0;
  let repaired = 0;
  // A renumbered rule must not take an FR- number a later seed rule still needs.
  await raiseCounterAbove(db, "FR", SEED_FLAG_RULES.map((r) => r.publicId));
  for (const r of SEED_FLAG_RULES) {
    const id = uid(r.publicId);
    const existing = await db.flagRule.findUnique({ where: { id }, select: { id: true } });
    if (!existing) {
      const taken = await db.flagRule.findUnique({ where: { publicId: r.publicId }, select: { id: true } });
      await db.flagRule.create({
        data: {
          id,
          ...(taken ? {} : { publicId: r.publicId }), // taken by a rule created through the API: DB issues a free FR-
          name: r.name,
          description: r.description,
          target: r.target,
          conditions: definitionOf(r),
          action: r.action,
          severity: r.severity,
          enabled: r.enabled,
          createdById: userId(r.createdBy),
        },
      });
      inserted += 1;
      if (taken) renumbered += 1;
      continue;
    }
    // Existing database (staging): converge a rule that still holds the exact old seed conditions (UX-26). The name
    // and description are repaired only in that same update (review M1 NF-9): a rule whose conditions staff already
    // changed keeps its name and description, and a null description is never a repair trigger.
    repaired += await repairLegacyRule(db, id, r);
  }

  const seeded = await db.flagRule.findMany({
    where: { id: { in: SEED_FLAG_RULES.map((r) => uid(r.publicId)) } },
    select: { publicId: true, conditions: true },
  });
  const blank = seeded.flatMap((s) => {
    const issue = ruleConditionIssue(s.conditions);
    return issue ? [`${s.publicId}: ${issue}`] : [];
  });
  if (blank.length) throw new Error(`seed: flag rules without a renderable condition: ${blank.join("; ")}`);
  log("flag rules", inserted);
  if (renumbered) log("flag rules renumbered (FR- id taken)", renumbered);
  if (repaired) log("flag rules repaired (conditions)", repaired);
}

/**
 * Repairs one existing seed rule that still holds the old seed conditions: new conditions, plus the new name and
 * description where those still equal the old seed text. Returns 1 when repaired.
 */
export async function repairLegacyRule(db: Db, id: string, r: SeedRule): Promise<number> {
  const row = await db.flagRule.findFirst({
    where: { id, conditions: { equals: r.legacy.conditions } },
    select: { name: true, description: true },
  });
  if (!row) return 0;
  const data: Prisma.FlagRuleUpdateManyMutationInput = { conditions: definitionOf(r) };
  const nameIsLegacy = row.name === r.legacy.name;
  if (nameIsLegacy) data.name = r.name;
  // An old non-null description is repaired when it is still the old text. An old null description is filled only
  // on a row that is still the untouched old seed rule (old conditions and old name): null alone is no trigger.
  const descriptionIsLegacy =
    r.legacy.description === null ? row.description === null && nameIsLegacy : row.description === r.legacy.description;
  if (descriptionIsLegacy) data.description = r.description;
  // Guarded on the old conditions again, so a concurrent edit through the API is never overwritten.
  return (await db.flagRule.updateMany({ where: { id, conditions: { equals: r.legacy.conditions } }, data })).count;
}
