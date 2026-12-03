// Zod is configured (jitless in the browser) before this module creates a schema; see zod-config.ts.
import "./zod-config";
import { z } from "zod";
import { ID_PREFIXES, parsePublicId, type IdPrefix } from "./ids-core";

export * from "./ids-core";

export const idPrefixSchema = z.enum(ID_PREFIXES);

/** Zod schema for a public ID, optionally limited to one prefix. */
export function publicIdSchema(prefix?: IdPrefix) {
  return z.string().refine(
    (s) => {
      const p = parsePublicId(s);
      return p !== null && (prefix === undefined || p.prefix === prefix);
    },
    { message: prefix ? `Expected an ID like ${prefix}-12345` : "Invalid public ID" },
  );
}
