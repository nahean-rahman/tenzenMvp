// T6-07 (C6-4; KNOWN_ISSUES M5 "Unescaped % / _ in search"): `%`, `_` and `\` in a list's substring search `q`
// match themselves, not as LIKE wildcards, on the admin (AUSR-01, Prisma `contains`), support (TKT-02, raw-SQL
// ILIKE) and finance (PAY-01, Prisma `contains` through relations) lists. Each test pairs a row that contains the
// literal character with a decoy that only a wildcard reading would match.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as listUsers } from "../../apps/web/src/app/api/v1/admin/users/route";
import { GET as listPayments } from "../../apps/web/src/app/api/v1/admin/finance/payments/route";
import { GET as listTickets } from "../../apps/web/src/app/api/v1/support/tickets/route";
import { makeBuyerCompany } from "./_buyer";
import { makeOrder, makePayment, supplierCo, type World } from "./_finance";
import { type Json, call, createUser, db, json, uniqueEmail } from "./_helpers";
import { staffWith2fa } from "./_staff";
import { makeTicket } from "./_support";

afterAll(async () => db.$disconnect());

type Staff = Awaited<ReturnType<typeof staffWith2fa>>;
let admin: Staff;
let support: Staff;
let finance: Staff;
beforeAll(async () => {
  admin = await staffWith2fa(["super_admin"], "t607-admin");
  support = await staffWith2fa(["support"], "t607-support");
  finance = await staffWith2fa(["finance"], "t607-finance");
});

const tagOf = () => `t607${randomUUID().slice(0, 6)}`;
const ids = (body: Json) => (body.items as { id: string }[]).map((i) => i.id).sort();

describe("AUSR-01 admin users q (Prisma contains)", () => {
  it("matches %, _ and \\ literally", async () => {
    const tag = tagOf();
    const mk = (name: string) => createUser({ email: uniqueEmail(`t607-${tag}`), name: `${tag} ${name}` });
    const pct = await mk("100% cotton");
    await mk("1000 cotton");
    const und = await mk("a_b");
    await mk("axb");
    const bs = await mk("c\\d");
    await mk("cd");
    const q = async (text: string | null) => {
      const r = await call(listUsers, `/api/v1/admin/users?q=${encodeURIComponent(text === null ? tag.toUpperCase() : `${tag} ${text}`)}`, { jar: admin.jar });
      expect(r.status).toBe(200);
      return ids(await json(r));
    };
    expect(await q("100%")).toEqual([pct.id]);
    expect(await q("a_b")).toEqual([und.id]);
    expect(await q("c\\d")).toEqual([bs.id]);
    // An ordinary term (the tag, upper-cased) still matches every row as a case-insensitive substring.
    expect(await q(null)).toHaveLength(6);
  });
});

describe("TKT-02 support tickets q (raw-SQL ILIKE)", () => {
  it("matches %, _ and \\ literally in the subject", async () => {
    const tag = tagOf();
    const requester = await createUser({ email: uniqueEmail(`t607-req-${tag}`) });
    const mk = (subject: string) => makeTicket({ requesterId: requester.id, subject: `${tag} ${subject}` });
    const pct = await mk("refund 50% short");
    await mk("refund 500 short");
    const und = await mk("lot_7 damaged");
    await mk("lotx7 damaged");
    const bs = await mk("path c\\d");
    await mk("path cd");
    const q = async (text: string | null) => {
      const r = await call(listTickets, `/api/v1/support/tickets?q=${encodeURIComponent(text === null ? tag.toUpperCase() : `${tag} ${text}`)}`, { jar: support.jar });
      expect(r.status).toBe(200);
      return ids(await json(r));
    };
    expect(await q("refund 50%")).toEqual([pct.publicId]);
    expect(await q("lot_7")).toEqual([und.publicId]);
    expect(await q("path c\\d")).toEqual([bs.publicId]);
    expect(await q(null)).toHaveLength(6);
  });
});

describe("PAY-01 finance payments q (Prisma contains through relations)", () => {
  it("matches %, _ and \\ literally in the buyer name", async () => {
    const tag = tagOf();
    const owner = await createUser({ email: uniqueEmail(`t607-own-${tag}`) });
    const supplier = await supplierCo(tag);
    const paymentFor = async (buyerName: string) => {
      const buyer = await makeBuyerCompany(`${tag}${randomUUID().slice(0, 4)}`);
      await db.buyerCompany.update({ where: { id: buyer.id }, data: { name: `${tag} ${buyerName}` } });
      const w = { buyerA: { id: buyer.id }, s1: { id: supplier.id }, aOwner: { id: owner.id } } as unknown as World;
      const order = await makeOrder(w, "delivered");
      return makePayment(order.id, "pending_clearance");
    };
    const pct = await paymentFor("50% Traders");
    await paymentFor("500 Traders");
    const und = await paymentFor("Nord_Import");
    await paymentFor("NordXImport");
    const bs = await paymentFor("Ost\\West");
    await paymentFor("OstWest");
    const q = async (text: string | null) => {
      const r = await call(listPayments, `/api/v1/admin/finance/payments?q=${encodeURIComponent(text === null ? tag.toUpperCase() : `${tag} ${text}`)}`, {
        jar: finance.jar,
      });
      expect(r.status).toBe(200);
      return ids(await json(r));
    };
    expect(await q("50%")).toEqual([pct.id]);
    expect(await q("Nord_Import")).toEqual([und.id]);
    expect(await q("Ost\\West")).toEqual([bs.id]);
    expect(await q(null)).toHaveLength(6);
  });
});
