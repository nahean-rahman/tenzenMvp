// Backend package A (T5-09): path parameters of the finance routes. A malformed id can't name a record: 404 like an
// unknown one (http/params.ts rule).
import { invoiceIdSchema, settlementIdSchema } from "@tenzen/shared";
import { notFound } from "../../http/errors";
import { uuidParam } from "../../http/params";

export const paymentParam = (v: string | undefined) => uuidParam(v, "Payment");

export function settlementParam(v: string | undefined): string {
  if (!v || !settlementIdSchema.safeParse(v).success) throw notFound("Settlement");
  return v;
}

export function invoiceParam(v: string | undefined): string {
  if (!v || !invoiceIdSchema.safeParse(v).success) throw notFound("Invoice");
  return v;
}
