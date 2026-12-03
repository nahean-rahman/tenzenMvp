// Export markets (CTO decision D10, M2 scope): spec 04 §2 lists them as regions, not countries. One shared list of
// region codes used by the supplier and product forms, the CSV import, the catalog filters and the seed
// (OpenAPI components/schemas/ExportMarket). Stored as these codes in `supplier_companies.export_markets` and
// `products.export_markets`; migration 20261130120000_m2_export_market_codes repaired older ISO / label values.
// Zod is configured (jitless in the browser) before this module creates a schema; see zod-config.ts.
import "./zod-config";
import { z } from "zod";
import { EXPORT_MARKET_CODES } from "./export-markets-core";

export * from "./export-markets-core";

/** components/schemas/ExportMarket */
export const exportMarketSchema = z.enum(EXPORT_MARKET_CODES);
