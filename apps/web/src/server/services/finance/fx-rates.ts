// Backend package A (T5-09): WF-103 `/admin/settings/currency` (D-07, BR-FIN-15, BR-PAY-10). FX-02 lists the USD/BDT
// rate in force, its last 20 rows and the BR-PAY-10 payment methods (read-only); FX-03 records a new rate as a NEW row
// (history kept: settlements freeze the rate they used, ADR-011 item 5), audited `fx_rate.updated`. BDT→USD is the exact
// inverse (`FxTable`). Stored prices and existing settlements are never rewritten.
import { RFQ_PAYMENT_PREFERENCES, fxPairParamsSchema, type FxPair } from "@tenzen/shared";
import { Prisma } from "@tenzen/db";
import { audit, actorOf, type RequestMeta } from "../../audit";
import { resetFxCache } from "../../catalog/fx";
import { now } from "../../clock";
import { db } from "../../db";
import { getFlags } from "../../flags";
import { notFound, validationFailed } from "../../http/errors";
import { assertWriteAllowed } from "../../http/write-gate";
import { staffRef, type Ctx } from "./common";

const PAIRS: Record<FxPair, { base: string; quote: string }> = { "USD-BDT": { base: "USD", quote: "BDT" } };
const HISTORY = 20;
/** B-102 / BR-FIN-25 (proposed, FF_FX_RATE_SANITY_BAND): the accepted band around the rate in force. */
const FX_SANITY_BAND_LOW = new Prisma.Decimal("0.5");
const FX_SANITY_BAND_HIGH = new Prisma.Decimal("1.5");

/** Path `{pair}`: only USD-BDT exists (D-07); anything else is 404. */
export function fxPairParam(raw: string | undefined): FxPair {
  const r = fxPairParamsSchema.safeParse({ pair: raw });
  if (!r.success) throw notFound("Exchange rate");
  return r.data.pair;
}

export async function listAdminFxRates(_ctx: Ctx) {
  const at = now();
  const { base, quote } = PAIRS["USD-BDT"];
  const rows = await db().fxRate.findMany({
    where: { base, quote },
    orderBy: [{ effectiveAt: "desc" }, { createdAt: "desc" }, { id: "desc" }],
    take: HISTORY + 5,
    select: { rate: true, effectiveAt: true, source: true, createdBy: { select: { id: true, name: true } } },
  });
  const dto = (r: (typeof rows)[number]) => ({
    pair: "USD-BDT" as const,
    base,
    quote,
    rate: r.rate.toFixed(8),
    effectiveAt: r.effectiveAt.toISOString(),
    source: r.source,
    setBy: staffRef(r.createdBy),
  });
  const current = rows.find((r) => r.effectiveAt.getTime() <= at.getTime());
  return {
    items: current ? [dto(current)] : [],
    history: rows.slice(0, HISTORY).map(dto),
    paymentMethods: [...RFQ_PAYMENT_PREFERENCES],
  };
}

export async function setAdminFxRate(ctx: Ctx, pair: FxPair, input: { rate: string }, meta: RequestMeta) {
  assertWriteAllowed(ctx);
  const rate = new Prisma.Decimal(input.rate);
  if (rate.lte(0)) throw validationFailed([{ path: "rate", code: "not_positive", message: "The rate must be greater than 0." }]);
  const { base, quote } = PAIRS[pair];
  const at = now();
  const flags = await getFlags();
  await db().$transaction(async (tx) => {
    const before = await tx.fxRate.findFirst({
      where: { base, quote, effectiveAt: { lte: at } },
      orderBy: [{ effectiveAt: "desc" }, { createdAt: "desc" }],
      select: { rate: true },
    });
    // B-102 (proposed BR-FIN-25, T5-28 security S1 hardening): a new rate more than ±50% away from the rate in force is
    // refused. Off: any positive rate (the settlement bar no longer depends on it, it uses each order's frozen rate).
    if (flags.FF_FX_RATE_SANITY_BAND === true && before) {
      const low = before.rate.mul(FX_SANITY_BAND_LOW);
      const high = before.rate.mul(FX_SANITY_BAND_HIGH);
      if (rate.lt(low) || rate.gt(high))
        throw validationFailed([
          {
            path: "rate",
            code: "rate_out_of_band",
            message: `The new rate must be within 50% of the current rate (${low.toFixed(8)} to ${high.toFixed(8)}).`,
          },
        ]);
    }
    const row = await tx.fxRate.create({
      data: { base, quote, rate, source: "manual", effectiveAt: at, createdById: ctx.user.id },
      select: { id: true },
    });
    await audit(tx, {
      actor: actorOf(ctx),
      action: "fx_rate.updated",
      entityType: "FxRate",
      entityId: row.id,
      entityPublicId: pair,
      before: { rate: before ? before.rate.toFixed(8) : null },
      after: { rate: rate.toFixed(8) },
      metadata: { pair },
      meta,
    });
  });
  resetFxCache();
  return listAdminFxRates(ctx);
}
