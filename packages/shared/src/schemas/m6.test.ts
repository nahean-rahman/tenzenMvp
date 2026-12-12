// T6-03: the M6 shared schemas (m6.ts, the m1.ts TSUP-03 extension) mirror the contract (docs/api/openapi.yaml,
// x-milestone M6 and the TSUP-03/04 components). Same structural comparer as m4/m5 (contract-compare.ts). The TSUP-07
// allow-list constant must be exactly what the TSUP-07 description enumerates (ADR-012 item 6).
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { COMPONENTS, compare, opsOf, paramsOf, type Node } from "./contract-compare";
import * as m1 from "./m1";
import * as m4 from "./m4";
import * as m6 from "./m6";

const M6_OPS = opsOf("M6");
const op = (id: string) => M6_OPS.find((o) => o.id === id)!;
const enumOf = (name: string) => (COMPONENTS[name] as Node).enum as string[];

describe("M6 contract operations", () => {
  it("lists exactly TSUP-07, TSUP-08, CRON-10 and (D-31) CRON-11; the TSUP ones are non-production and internal", () => {
    expect(M6_OPS.map((o) => o.id).sort()).toEqual(["CRON-10", "CRON-11", "TSUP-07", "TSUP-08"]);
    // D-31 (B-23, BR-ADM-08): CRON-11 supplier-metrics is cron-secret and flag-gated (404 while FF_SUPPLIER_METRICS is off).
    expect(op("CRON-11").op.security).toEqual([{ cronSecret: [] }]);
    expect(op("CRON-11").path).toBe("/api/cron/supplier-metrics");
    expect([op("CRON-11").op["x-scope"], op("CRON-11").op["x-feature-flag"]]).toEqual(["proposed", "FF_SUPPLIER_METRICS"]);
    expect(Object.keys(op("CRON-11").op.responses as Node)).toContain("404");
    for (const id of ["TSUP-07", "TSUP-08"]) {
      const o = op(id).op;
      expect([o["x-non-production"], o["x-internal"], o["x-scope"]], id).toEqual([true, true, "test-only"]);
      expect(o.security, id).toEqual([{ testSupportSecret: [] }]);
      expect(Object.keys(o.responses as Node), id).toContain("404");
    }
    expect(op("CRON-10").op.security).toEqual([{ cronSecret: [] }]);
    expect(op("CRON-10").path).toBe("/api/cron/rate-limits-purge");
  });

  it("request, response and query schemas match", () => {
    const body = (id: string) =>
      ((op(id).op.requestBody as Node).content as Record<string, { schema: Node }>)["application/json"]!.schema;
    const ok = (id: string) =>
      ((op(id).op.responses as Record<string, Node>)["200"]!.content as Record<string, { schema: Node }>)[
        "application/json"
      ]!.schema;
    expect(compare(m6.testSupportAgeResultSchema, ok("TSUP-07"), "TSUP-07 200")).toEqual([]);
    expect(compare(m6.testSupportFactsSchema, ok("TSUP-08"), "TSUP-08 200")).toEqual([]);
    expect(compare(m4.cronResultSchema, ok("CRON-10"), "CRON-10 200")).toEqual([]);
    expect(compare(m4.cronResultSchema, ok("CRON-11"), "CRON-11 200")).toEqual([]);
    // TSUP-07 body: keys, required and bounds (the target union is checked by the behaviour test below).
    const ageBody = COMPONENTS.TestSupportAgeRequest as Node;
    expect(body("TSUP-07")).toEqual({ $ref: "#/components/schemas/TestSupportAgeRequest" });
    const shape = (m6.testSupportAgeRequestSchema as unknown as { shape: Record<string, unknown> }).shape;
    expect(Object.keys(shape).sort()).toEqual(Object.keys(ageBody.properties as Node).sort());
    expect((ageBody.required as string[]).sort()).toEqual(["hours", "namespace", "target"]);
    const hours = (ageBody.properties as Record<string, Node>).hours!;
    expect([hours.minimum, hours.maximum]).toEqual([1, m6.TEST_SUPPORT_AGE_MAX_HOURS]);
    // Query parameters.
    expect(paramsOf(op("TSUP-08")).map((p) => p.name).sort()).toEqual(
      Object.keys(m6.testSupportFactsQuerySchema.shape).sort(),
    );
    expect(paramsOf(op("CRON-10")).map((p) => p.name)).toEqual(Object.keys(m1.cronQuerySchema.shape));
  });

  it("the TSUP-07 entity enum and the allow-list are what the contract enumerates", () => {
    expect([...enumOf("TestSupportAgeEntity")].sort()).toEqual([...m6.TEST_SUPPORT_AGE_ENTITIES].sort());
    const text = op("TSUP-07").op.description as string;
    const listed: Record<string, string[]> = {};
    const children: string[] = [];
    for (const line of text.split("\n")) {
      const m = /^- `([a-z_]+)`: (.*)$/.exec(line);
      if (!m) continue;
      let rest = m[2]!;
      // drop parenthesised remarks (innermost first, e.g. `floor(hours / 24)` inside "(a date: …)")
      for (let prev = ""; prev !== rest; ) [prev, rest] = [rest, rest.replace(/\([^()]*\)/g, "")];
      const cols = [...rest.matchAll(/`([a-z_.]+)`/g)].map((x) => x[1]!);
      listed[m[1]!] = cols.filter((c) => !c.includes("."));
      children.push(...cols.filter((c) => c.includes(".")).map((c) => `${m[1]}>${c}`));
    }
    expect(listed).toEqual(
      Object.fromEntries(Object.entries(m6.TEST_SUPPORT_AGE_COLUMNS).map(([k, v]) => [k, [...v]])),
    );
    expect(children).toEqual(
      Object.entries(m6.TEST_SUPPORT_AGE_CHILD_COLUMNS).flatMap(([parent, tables]) =>
        Object.entries(tables).flatMap(([t, cols]) => cols.map((c) => `${parent}>${t}.${c}`)),
      ),
    );
    for (const [entity, cols] of Object.entries(m6.TEST_SUPPORT_AGE_DATE_COLUMNS))
      for (const c of cols)
        expect(m6.TEST_SUPPORT_AGE_COLUMNS[entity as m6.TestSupportAgeEntity] as readonly string[]).toContain(c);
  });
});

describe("TSUP-07 body", () => {
  const base = { namespace: "ns-run-123", hours: 24 };
  const ok = (v: Record<string, unknown>) => m6.testSupportAgeRequestSchema.safeParse({ ...base, ...v }).success;

  it("takes one record by its public id (payments by the order, documents by uuid) or all rows of listed entities", () => {
    expect(ok({ target: { entity: "orders", ref: "ORD-24018" } })).toBe(true);
    expect(ok({ target: { entity: "payments", ref: "ORD-24018" } })).toBe(true);
    expect(ok({ target: { entity: "rfqs", ref: "RFQ-8821" } })).toBe(true);
    expect(ok({ target: { entity: "quotations", ref: "QT-1042" } })).toBe(true);
    expect(ok({ target: { entity: "disputes", ref: "DSP-1001" } })).toBe(true);
    expect(ok({ target: { entity: "tickets", ref: "TKT-1001" } })).toBe(true);
    expect(ok({ target: { entity: "documents", ref: "0193a6f2-6c1e-7cc3-9a51-1f2b3c4d5e6f" } })).toBe(true);
    expect(ok({ target: "all", entities: ["orders", "payments"] })).toBe(true);
  });

  it("refuses other tables, mismatched ids, out-of-range hours, unknown keys and reserved-namespace violations", () => {
    expect(ok({ target: { entity: "audit_logs", ref: "ORD-24018" } })).toBe(false);
    expect(ok({ target: { entity: "order_events", ref: "ORD-24018" } })).toBe(false);
    expect(ok({ target: { entity: "orders", ref: "RFQ-8821" } })).toBe(false);
    expect(ok({ target: { entity: "payments", ref: "0193a6f2-6c1e-7cc3-9a51-1f2b3c4d5e6f" } })).toBe(false);
    expect(ok({ target: { entity: "orders", ref: "ORD-24018", column: "status" } })).toBe(false);
    expect(ok({ target: { entity: "orders", ref: "ORD-24018" }, columns: ["status"] })).toBe(false);
    for (const hours of [0, -1, 2161, 1.5])
      expect(ok({ target: { entity: "orders", ref: "ORD-24018" }, hours }), String(hours)).toBe(false);
    expect(ok({ target: { entity: "orders", ref: "ORD-24018" }, hours: 2160 })).toBe(true);
    expect(ok({ target: "all" })).toBe(false);
    expect(ok({ target: "all", entities: [] })).toBe(false);
    expect(ok({ target: "all", entities: ["orders", "orders"] })).toBe(false);
    expect(ok({ target: { entity: "orders", ref: "ORD-24018" }, entities: ["orders"] })).toBe(false);
    for (const namespace of ["run-123", "admin", "NS-abc"])
      expect(ok({ namespace, target: "all", entities: ["orders"] }), namespace).toBe(false);
  });
});

describe("TSUP-03 M6 extension", () => {
  const req = COMPONENTS.TestSupportFixtureRequest as Node;
  const props = req.properties as Record<string, Node>;

  it("TEST_FIXTURE_KINDS is the contract's fixture enum; the request keys match", () => {
    expect([...(props.fixture!.enum as string[])].sort()).toEqual([...m1.TEST_FIXTURE_KINDS].sort());
    const shape = (m1.testSupportFixtureSchema as unknown as { shape: Record<string, z.ZodType> }).shape;
    const full = z.strictObject({ ...shape, fixture: z.enum(m1.TEST_FIXTURE_KINDS) });
    expect(compare(full, req, "TestSupportFixtureRequest")).toEqual([]);
    expect(props.label!.pattern).toBe(m1.TEST_FIXTURE_LABEL_RE.source);
  });

  it("label is lower-case letters or digits; withProduct and bankAccount only on the trade supplier kinds", () => {
    const base = { namespace: "ns-run-123", password: "fixture-pass-1" };
    const ok = (v: Record<string, unknown>) => m1.testSupportFixtureSchema.safeParse({ ...base, ...v }).success;
    expect(ok({ fixture: "staff", staffRoles: ["finance"], label: "two" })).toBe(true);
    expect(ok({ fixture: "buyer_team", label: "a1" })).toBe(true);
    for (const label of ["", "Two", "a-b", "abcdefghijklm"])
      expect(ok({ fixture: "buyer_team", label }), label).toBe(false);
    expect(ok({ fixture: "supplier_catalog", withProduct: true })).toBe(false);
    expect(ok({ fixture: "supplier_verified", bankAccount: false })).toBe(false);
    expect(m1.TEST_TRADE_BANK_LAST4).toMatch(/^[0-9]{4}$/);
  });
});
