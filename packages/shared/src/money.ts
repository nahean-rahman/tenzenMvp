// Zod is configured (jitless in the browser) before this module creates a schema; see zod-config.ts.
import "./zod-config";
import { z } from "zod";
import { CURRENCIES, DEFAULT_CURRENCY } from "./money-core";

export * from "./money-core";

export const currencySchema = z.enum(CURRENCIES);

export const moneySchema = z.object({
  amountMinor: z
    .bigint()
    .or(z.number().int().safe())
    .transform((v) => BigInt(v)),
  currency: currencySchema.default(DEFAULT_CURRENCY),
});
