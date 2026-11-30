// The API test run reseeds one shared database in file order (search-typo-tolerance, seeded-verification,
// db/constraints call runSeed()), so the seed must succeed on a database where the app or other tests created rows
// first. Regression for the M2 verify failure: an app-issued KB-/FR- number that the seed also uses made the seed
// renumber that row with a database-issued id, and that id could be a seed number still to be inserted
// (kb_articles_public_id_key). Fixed by raising the counter above the seed numbers before inserting.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@tenzen/db";
import { KB_ARTICLES } from "../../../packages/db/seed/data/help";
import { SEED_FLAG_RULES } from "../../../packages/db/seed/flag-rules";
import { uid } from "../../../packages/db/seed/helpers";
import { isolatedDatabase, runSeed } from "./_helpers";

let db: PrismaClient;
let url: string;
let drop: () => Promise<void>;
const num = (publicId: string) => Number(/([0-9]+)$/.exec(publicId)![1]);

beforeAll(async () => {
  ({ db, url, drop } = await isolatedDatabase("seedshared"));
}, 180_000);

afterAll(async () => {
  await drop();
});

describe("seed on a database the app already wrote to", () => {
  it("keeps every seed public id unique when an app row holds a seed KB-/FR- number and the counter sits just below the next one", async () => {
    const [kb0, kb1] = KB_ARTICLES;
    const [fr0, fr1] = SEED_FLAG_RULES;
    // Rows the app issued before the seed ran: they hold the first seed numbers.
    const appKb = await db.kbArticle.create({
      data: { publicId: kb0!.id, slug: `app-article-${randomUUID().slice(0, 8)}`, title: "App article (fictional)", body: "x", category: "Orders", status: "draft" },
    });
    const appFr = await db.flagRule.create({
      data: { publicId: fr0!.publicId, name: "App rule (fictional)", target: "product", conditions: { matchType: "keyword_any", config: { keywords: ["x"] } } },
    });
    // The next number the database would issue is the second seed number.
    for (const [prefix, n] of [["KB", num(kb1!.id) - 1], ["FR", num(fr1!.publicId) - 1]] as const) {
      await db.$executeRaw`INSERT INTO id_counter (prefix, value) VALUES (${prefix}, ${BigInt(n)})
        ON CONFLICT (prefix) DO UPDATE SET value = EXCLUDED.value`;
    }

    expect(() => runSeed(url)).not.toThrow();

    // The app rows keep their numbers; the displaced seed rows got free ones; every other seed row keeps its own.
    expect((await db.kbArticle.findUniqueOrThrow({ where: { id: appKb.id } })).publicId).toBe(kb0!.id);
    expect((await db.flagRule.findUniqueOrThrow({ where: { id: appFr.id } })).publicId).toBe(fr0!.publicId);
    const kbRows = await db.kbArticle.findMany({ where: { id: { in: KB_ARTICLES.map((k) => uid(k.id)) } } });
    expect(kbRows).toHaveLength(KB_ARTICLES.length);
    for (const k of KB_ARTICLES.slice(1)) expect(kbRows.find((r) => r.id === uid(k.id))!.publicId).toBe(k.id);
    expect(kbRows.find((r) => r.id === uid(kb0!.id))!.publicId).not.toBe(kb0!.id);
    const frRows = await db.flagRule.findMany({ where: { id: { in: SEED_FLAG_RULES.map((r) => uid(r.publicId)) } } });
    expect(frRows).toHaveLength(SEED_FLAG_RULES.length);
    for (const r of SEED_FLAG_RULES.slice(1)) expect(frRows.find((x) => x.id === uid(r.publicId))!.publicId).toBe(r.publicId);

    // And a second run changes nothing.
    expect(() => runSeed(url)).not.toThrow();
    expect(await db.kbArticle.count({ where: { id: { in: KB_ARTICLES.map((k) => uid(k.id)) } } })).toBe(KB_ARTICLES.length);
  }, 300_000);
});
