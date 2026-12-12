// Zod schemas for the M2 Discovery API bodies, queries and path parameters (docs/api/openapi.yaml, x-milestone M2,
// commit 4c02d34). Shared by the server (validation at the API boundary, BR-GEN-11) and the frontend (forms, URL
// state). Each schema names the operation or component it mirrors. Business preconditions (visibility BR-DISC-05,
// flag-dependent values such as `exporter` or `response_rate_desc`, ownership) are enforced by the services.
//
// Query strings: repeated keys (`?verification=verified&verification=audited`, OpenAPI style form + explode) arrive as
// arrays and single keys as strings (`searchParamsObject` in the route wrapper), so array filters accept both.
// Zod is configured (jitless in the browser) before this module creates a schema; see zod-config.ts.
import "../zod-config";
import { z } from "zod";
import { CURRENCIES } from "../money";
import { publicIdSchema } from "../ids";
import { BUYER_ROLES } from "../permissions";
import { TICKET_STATUSES } from "../status-machines";
import { exportMarketSchema, EXPORT_MARKETS } from "../export-markets";
import {
  ANNUAL_VOLUME_RANGES,
  BUYER_BUSINESS_TYPES,
  BUYER_COMPANY_SIZES,
  countryCodeSchema,
  cursorSchema,
  emailSchema,
  limitSchema,
  phoneSchema,
  urlSchema,
  uuidSchema,
} from "./m0";
import {
  EMPLOYEE_RANGES,
  INCOTERMS,
  productIdSchema,
  supplierIdSchema,
  versionQuerySchema,
  versionSchema,
} from "./m1";

// ---- Query helpers -------------------------------------------------------------------------------------------------
export const queryBool = z.enum(["true", "false"]).transform((v) => v === "true");

/** A form-exploded array parameter: one value arrives as a string, several as an array. Duplicates are 422. */
export function queryArray<T extends z.ZodType>(item: T, max: number) {
  return z.preprocess(
    (v) => (v === undefined ? undefined : Array.isArray(v) ? v : [v]),
    z
      .array(item)
      .min(1)
      .max(max)
      .refine((a) => new Set(a).size === a.length, "Values must be unique"),
  );
}
/** Integer query value (digits only; no signs, decimals or exponents). */
export const queryInt = (min: number, max: number) =>
  z
    .string()
    .regex(/^\d{1,10}$/, "Enter a whole number")
    .transform(Number)
    .pipe(z.number().int().min(min).max(max));
/** int64 minor-unit amount in a query (non-negative), as bigint. */
const queryMinor = z
  .string()
  .regex(/^\d{1,18}$/, "Enter an amount in minor units")
  .transform((v) => BigInt(v));

const slugParam = z
  .string()
  .max(160)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);

// ---- Enums (mirror components/schemas) -----------------------------------------------------------------------------
export const PUBLIC_VERIFICATION_LEVELS = ["verified", "verified_exporter", "audited"] as const;
/** components/schemas/SupplierTypeFilterValue; `exporter` only while FF_SUPPLIER_TYPE_BUCKETS is on (service 422). */
export const SUPPLIER_TYPE_FILTER_VALUES = [
  "manufacturer",
  "trader",
  "manufacturer_exporter",
  "buying_house",
  "exporter",
] as const;
export const STOCK_TYPES = ["in_stock", "made_to_order"] as const;
export const LEAD_TIME_MAX_VALUES = [15, 30, 60] as const;
export const YEARS_IN_BUSINESS_BUCKETS = ["1-3", "3-5", "5-10", "10+"] as const;
export const PRODUCT_SORTS = [
  "relevance",
  "newest",
  "price_asc",
  "price_desc",
  "moq_asc",
  "response_rate_desc",
] as const;
export const SUPPLIER_SORTS = [
  "best_match",
  "years_desc",
  "newest_verified",
  "response_rate_desc",
] as const;
export const SUPPLIER_CATALOG_SORTS = ["newest", "price_asc", "price_desc", "moq_asc"] as const;
export const SUGGEST_SCOPES = ["all", "products", "suppliers", "categories"] as const;
export const SAVED_ITEM_TYPES = ["product", "supplier"] as const;
/** SAVE-01 `sort` (WF-012 "Recently Saved" / "Price: Low to High"); `price_asc` only for `itemType=product`. */
export const SAVED_ITEM_SORTS = ["recent", "price_asc"] as const;
export const SAVED_SEARCH_KINDS = ["search", "filter_set"] as const;
export const ADDRESS_TYPES = ["ship_to", "bill_to"] as const;
export const UNIT_SYSTEMS = ["metric", "imperial"] as const;
export const BUYER_INVITE_ROLES = ["manager", "viewer"] as const;
export const COMPANY_KINDS = ["buyer", "supplier"] as const;
/** components/schemas/NotificationEventKey (BR-NOT-17 matrix rows). */
export const NOTIFICATION_EVENT_KEYS = [
  "inquiry.received",
  "inquiry.replied",
  "rfq.matching",
  "quotation.received",
  "quotation.decision",
  "order.status",
  "order.rejected",
  "order.delivery_confirmed",
  "shipment.status",
  "shipment.delay",
  "payment.status",
  "verification.status",
  "product.moderation",
  "dispute.status",
  "ticket.status",
  "saved_search.alert",
  "system.alert",
] as const;
/** components/schemas/TicketCategory */
export const TICKET_CATEGORIES = [
  "account_login",
  "verification",
  "product_listing",
  "inquiry_rfq",
  "quotation",
  "order",
  "shipment",
  "payment_settlement",
  "dispute_related",
  "technical_issue",
  "feedback",
  "other",
] as const;

export const currencyCodeSchema = z.enum(CURRENCIES);
export const ticketIdSchema = publicIdSchema("TKT");
export const orderIdSchema = publicIdSchema("ORD");
/** SAVE-01 / SAVE-02 item ids: PRD- or SUP- public ids. */
export const savedItemPublicIdSchema = z
  .string()
  .regex(/^(PRD|SUP)-[0-9]{4,8}$/, "Use a PRD- or SUP- id");
export const pageSchema = queryInt(1, 100).default(1);
export const pageSizeSchema = queryInt(1, 48).default(24);

// ---- Shared catalog parameters (components/parameters) ---------------------------------------------------------------
const catalogQ = z.string().min(1).max(100);
const categoryFilter = z.string().min(1).max(120);
const verificationFilter = queryArray(z.enum(PUBLIC_VERIFICATION_LEVELS), 3);
const supplierTypeFilter = queryArray(z.enum(SUPPLIER_TYPE_FILTER_VALUES), 4);
const divisionFilter = queryArray(z.string().min(1).max(60), 20);
const districtFilter = queryArray(z.string().min(1).max(60), 20);
const areaFilter = queryArray(z.string().min(1).max(120), 20);
const exportMarketsFilter = queryArray(exportMarketSchema, EXPORT_MARKETS.length);
const certificationsFilter = queryArray(z.string().min(1).max(80), 20);
const facetsParam = queryBool.default(true);

/** DisplayCurrency (CATL-01/03/04/08, SAVE-01, RECV-01). */
export const displayCurrencyQuerySchema = z.object({ currency: currencyCodeSchema.optional() });

/** CATL-02 GET /api/v1/catalog/products */
export const catalogProductsQuerySchema = z.object({
  q: catalogQ.optional(),
  category: categoryFilter.optional(),
  verification: verificationFilter.optional(),
  supplierType: supplierTypeFilter.optional(),
  division: divisionFilter.optional(),
  district: districtFilter.optional(),
  area: areaFilter.optional(),
  supplierCountry: queryArray(countryCodeSchema, 10).optional(),
  moqMin: queryInt(1, 100_000_000).optional(),
  moqMax: queryInt(1, 100_000_000).optional(),
  priceMin: queryMinor.optional(),
  priceMax: queryMinor.optional(),
  currency: currencyCodeSchema.optional(),
  availability: queryArray(z.enum(STOCK_TYPES), 2).optional(),
  exportMarkets: exportMarketsFilter.optional(),
  certifications: certificationsFilter.optional(),
  leadTimeMax: z.enum(["15", "30", "60"]).transform(Number).optional(),
  incoterms: queryArray(z.enum(INCOTERMS), INCOTERMS.length).optional(),
  featured: queryBool.optional(),
  sort: z.enum(PRODUCT_SORTS).optional(),
  page: pageSchema,
  pageSize: pageSizeSchema,
  facets: facetsParam,
});
export type CatalogProductsQuery = z.infer<typeof catalogProductsQuerySchema>;

/** CATL-05 GET /api/v1/catalog/suppliers */
export const catalogSuppliersQuerySchema = z.object({
  q: catalogQ.optional(),
  category: categoryFilter.optional(),
  verification: verificationFilter.optional(),
  supplierType: supplierTypeFilter.optional(),
  division: divisionFilter.optional(),
  district: districtFilter.optional(),
  area: areaFilter.optional(),
  exportMarkets: exportMarketsFilter.optional(),
  certifications: certificationsFilter.optional(),
  yearsInBusiness: queryArray(z.enum(YEARS_IN_BUSINESS_BUCKETS), 4).optional(),
  employeeRange: queryArray(z.enum(EMPLOYEE_RANGES), EMPLOYEE_RANGES.length).optional(),
  /** Only while FF_SUPPLIER_METRICS is on (service 422 otherwise, B-23). */
  responseRateMin: z.literal("90").transform(Number).optional(),
  sort: z.enum(SUPPLIER_SORTS).optional(),
  page: pageSchema,
  pageSize: pageSizeSchema,
  facets: facetsParam,
});
export type CatalogSuppliersQuery = z.infer<typeof catalogSuppliersQuerySchema>;

/** CATL-03 / CATL-04 path */
export const catalogProductParamsSchema = z.object({ productId: productIdSchema });
/** CATL-06 / CATL-07 path */
export const catalogSupplierParamsSchema = z.object({ supplierId: supplierIdSchema });

/** CATL-07 GET /api/v1/catalog/suppliers/{supplierId}/products */
export const supplierCatalogQuerySchema = z.object({
  q: catalogQ.optional(),
  category: categoryFilter.optional(),
  currency: currencyCodeSchema.optional(),
  sort: z.enum(SUPPLIER_CATALOG_SORTS).optional(),
  page: pageSchema,
  pageSize: pageSizeSchema,
  facets: facetsParam,
});

/** CATL-08 path + query */
export const collectionParamsSchema = z.object({ slug: slugParam });
export const collectionQuerySchema = z.object({
  currency: currencyCodeSchema.optional(),
  page: pageSchema,
  pageSize: pageSizeSchema,
});

/** CATL-09 GET /api/v1/catalog/featured-suppliers */
export const featuredSuppliersQuerySchema = z.object({
  category: categoryFilter.optional(),
  limit: queryInt(1, 24).default(12),
});

/** SRCH-01 GET /api/v1/search/suggest */
export const searchSuggestQuerySchema = z.object({
  q: z.string().min(1).max(100),
  scope: z.enum(SUGGEST_SCOPES).default("all"),
  limit: queryInt(1, 10).default(5),
});

// ---- Saved items, saved searches, recently viewed (SAVE-01..07, RECV-01/02) ------------------------------------------
/** SAVE-01 GET /api/v1/me/saved-items */
export const savedItemsQuerySchema = z.object({
  itemType: z.enum(SAVED_ITEM_TYPES),
  itemIds: queryArray(savedItemPublicIdSchema, 100).optional(),
  sort: z.enum(SAVED_ITEM_SORTS).default("recent"),
  currency: currencyCodeSchema.optional(),
  cursor: cursorSchema.optional(),
  limit: limitSchema,
});
/** components/schemas/SavedItemCreate (SAVE-02) */
export const savedItemCreateSchema = z.strictObject({
  itemType: z.enum(SAVED_ITEM_TYPES),
  itemId: savedItemPublicIdSchema,
});
export type SavedItemCreateInput = z.infer<typeof savedItemCreateSchema>;

/** components/schemas/SearchQuery (stored with a saved search; replayed as CATL-02 / CATL-05 parameters). */
export const searchQuerySchema = z.strictObject({
  type: z.enum(["products", "suppliers"]),
  q: z.string().min(1).max(100).optional(),
  category: z.string().max(120).optional(),
  verification: z.array(z.enum(PUBLIC_VERIFICATION_LEVELS)).max(3).optional(),
  supplierType: z.array(z.enum(SUPPLIER_TYPE_FILTER_VALUES)).max(4).optional(),
  division: z.array(z.string().max(60)).max(20).optional(),
  district: z.array(z.string().max(60)).max(20).optional(),
  area: z.array(z.string().max(120)).max(20).optional(),
  supplierCountry: z.array(countryCodeSchema).max(10).optional(),
  moqMin: z.number().int().min(1).optional(),
  moqMax: z.number().int().min(1).optional(),
  priceMin: z.number().int().min(0).optional(),
  priceMax: z.number().int().min(0).optional(),
  currency: currencyCodeSchema.optional(),
  availability: z.array(z.enum(STOCK_TYPES)).max(2).optional(),
  exportMarkets: z.array(exportMarketSchema).max(EXPORT_MARKETS.length).optional(),
  certifications: z.array(z.string().max(80)).max(20).optional(),
  leadTimeMax: z.union([z.literal(15), z.literal(30), z.literal(60)]).optional(),
  incoterms: z.array(z.enum(INCOTERMS)).max(10).optional(),
  yearsInBusiness: z.array(z.enum(YEARS_IN_BUSINESS_BUCKETS)).max(4).optional(),
  employeeRange: z.array(z.string()).max(6).optional(),
  responseRateMin: z.literal(90).optional(),
  sort: z.string().max(40).optional(),
});
export type SearchQueryInput = z.infer<typeof searchQuerySchema>;

/** SAVE-04 GET /api/v1/me/saved-searches */
export const savedSearchesQuerySchema = z.object({
  kind: z.enum(SAVED_SEARCH_KINDS).optional(),
  cursor: cursorSchema.optional(),
  limit: limitSchema,
});
/** components/schemas/SavedSearchCreate (SAVE-05) */
export const savedSearchCreateSchema = z.strictObject({
  name: z.string().trim().min(1).max(80),
  kind: z.enum(SAVED_SEARCH_KINDS),
  query: searchQuerySchema,
  alertsEnabled: z.boolean().default(false),
});
export type SavedSearchCreateInput = z.infer<typeof savedSearchCreateSchema>;
/** components/schemas/SavedSearchUpdate (SAVE-06) */
export const savedSearchUpdateSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(80).optional(),
    query: searchQuerySchema.optional(),
    alertsEnabled: z.boolean().optional(),
    markSeen: z.literal(true).optional(),
  })
  .refine((v) => Object.keys(v).length >= 1, "Change at least one field");
export type SavedSearchUpdateInput = z.infer<typeof savedSearchUpdateSchema>;

/** RECV-01 GET /api/v1/me/recently-viewed */
export const recentlyViewedQuerySchema = z.object({
  currency: currencyCodeSchema.optional(),
  cursor: cursorSchema.optional(),
  limit: limitSchema,
});
/** components/schemas/RecentViewCreate (RECV-02): one product, or a batch of up to 10 (guest history merge). */
export const recentViewCreateSchema = z.union([
  z.strictObject({ productId: productIdSchema }),
  z.strictObject({
    items: z
      .array(
        z.strictObject({ productId: productIdSchema, viewedAt: z.iso.datetime({ offset: true }) }),
      )
      .min(1)
      .max(10),
  }),
]);
export type RecentViewCreateInput = z.infer<typeof recentViewCreateSchema>;

/** Most product ids a guest's browser keeps (BR-DISC-19, B-63: "up to 10 recently viewed product IDs"). */
export const GUEST_RECENT_MAX = 10;
/** CATL-12 GET /api/v1/catalog/product-cards (FF_GUEST_RECENTLY_VIEWED): public cards for up to 10 PRD- ids. */
export const catalogProductCardsQuerySchema = z.object({
  ids: queryArray(productIdSchema, GUEST_RECENT_MAX),
  currency: currencyCodeSchema.optional(),
});
export type CatalogProductCardsQuery = z.infer<typeof catalogProductCardsQuerySchema>;

/** Uuid path parameters (SAVE-03, SAVE-06/07, BUY-05/06, BTEAM-03..06). */
export const uuidParamsSchema = <K extends string>(key: K) =>
  z.object({ [key]: uuidSchema } as Record<K, typeof uuidSchema>);

// ---- Account (AUTH-12..15, ME-03, NPREF-01/02) -----------------------------------------------------------------------
/** components/schemas/ChangePasswordRequest (AUTH-12); the server applies the active password policy (B-24). */
export const changePasswordSchema = z.strictObject({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(8).max(128),
  revokeOtherSessions: z.boolean().default(false),
});
/** components/schemas/RevokeSessionRequest (AUTH-14) */
export const revokeSessionSchema = z.strictObject({ sessionId: z.string().min(1).max(64) });
/** components/schemas/TwoFactorDisableRequest (AUTH-15) */
export const twoFactorDisableSchema = z.strictObject({ password: z.string().min(1).max(128) });

/** components/schemas/MeUpdate (ME-03); `units` only while FF_UNIT_PREFERENCE is on (service 422 otherwise). */
export const meUpdateSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(120).optional(),
    phone: phoneSchema.nullable().optional(),
    locale: z.literal("en").optional(),
    currency: currencyCodeSchema.optional(),
    timezone: z.string().min(1).max(64).optional(),
    units: z.enum(UNIT_SYSTEMS).optional(),
  })
  .refine((v) => Object.keys(v).length >= 1, "Change at least one field");
export type MeUpdateInput = z.infer<typeof meUpdateSchema>;

/** components/schemas/NotificationPreferencesUpdate (NPREF-02) */
export const notificationPreferencesUpdateSchema = z.strictObject({
  items: z
    .array(
      z.strictObject({
        event: z.enum(NOTIFICATION_EVENT_KEYS),
        inApp: z.boolean(),
        email: z.boolean(),
      }),
    )
    .min(1)
    .max(40)
    .refine((a) => new Set(a.map((i) => i.event)).size === a.length, "Each event at most once"),
});
export type NotificationPreferencesUpdateInput = z.infer<
  typeof notificationPreferencesUpdateSchema
>;

// ---- Buyer company, addresses, team (BUY-01..06, BTEAM-01..06) -------------------------------------------------------
/** components/schemas/BuyerCompanyUpdate (BUY-02, ADR-005 version) */
export const buyerCompanyUpdateSchema = z
  .strictObject({
    version: versionSchema,
    name: z.string().trim().min(2).max(160).optional(),
    businessType: z.enum(BUYER_BUSINESS_TYPES).optional(),
    industry: z.string().trim().max(120).nullable().optional(),
    website: urlSchema.nullable().optional(),
    size: z.enum(BUYER_COMPANY_SIZES).nullable().optional(),
    country: countryCodeSchema.optional(),
    region: z.string().trim().max(120).nullable().optional(),
    city: z.string().trim().min(1).max(120).optional(),
    address: z.string().trim().max(300).nullable().optional(),
    contactName: z.string().trim().min(1).max(120).optional(),
    contactJobTitle: z.string().trim().max(120).nullable().optional(),
    contactPhone: phoneSchema.optional(),
    contactEmail: emailSchema.optional(),
    annualVolumeRange: z.enum(ANNUAL_VOLUME_RANGES).nullable().optional(),
    sourcingCategoryIds: z.array(uuidSchema).max(20).optional(),
    targetMarkets: z.array(countryCodeSchema).max(30).optional(),
  })
  .refine((v) => Object.keys(v).length >= 2, "Change at least one field");
export type BuyerCompanyUpdateInput = z.infer<typeof buyerCompanyUpdateSchema>;

/** BUY-03 GET /api/v1/buyer/addresses */
export const addressesQuerySchema = z.object({
  type: z.enum(ADDRESS_TYPES).optional(),
  cursor: cursorSchema.optional(),
  limit: limitSchema,
});
const addressFields = {
  type: z.enum(ADDRESS_TYPES),
  label: z.string().trim().min(1).max(60),
  contactName: z.string().trim().max(120).nullable().optional(),
  contactPhone: phoneSchema.nullable().optional(),
  line1: z.string().trim().min(1).max(200),
  line2: z.string().trim().max(200).nullable().optional(),
  city: z.string().trim().min(1).max(120),
  region: z.string().trim().max(120).nullable().optional(),
  postcode: z.string().trim().max(20).nullable().optional(),
  country: countryCodeSchema,
  isDefault: z.boolean().optional(),
};
/** components/schemas/AddressCreate (BUY-04) */
export const addressCreateSchema = z.strictObject(addressFields);
export type AddressCreateInput = z.infer<typeof addressCreateSchema>;
/** components/schemas/AddressUpdate (BUY-05, ADR-005 version) */
export const addressUpdateSchema = z
  .strictObject({
    version: versionSchema,
    type: addressFields.type.optional(),
    label: addressFields.label.optional(),
    contactName: addressFields.contactName,
    contactPhone: addressFields.contactPhone,
    line1: addressFields.line1.optional(),
    line2: addressFields.line2,
    city: addressFields.city.optional(),
    region: addressFields.region,
    postcode: addressFields.postcode,
    country: addressFields.country.optional(),
    isDefault: addressFields.isDefault,
  })
  .refine((v) => Object.keys(v).length >= 2, "Change at least one field");
export type AddressUpdateInput = z.infer<typeof addressUpdateSchema>;
/** BUY-06 DELETE query */
export const addressDeleteQuerySchema = z.object({ version: versionQuerySchema });

/** components/schemas/BuyerInvitationCreate (BTEAM-02) */
export const buyerInvitationCreateSchema = z.strictObject({
  email: emailSchema,
  role: z.enum(BUYER_INVITE_ROLES),
});
/** components/schemas/BuyerMemberUpdate (BTEAM-03) */
export const buyerMemberUpdateSchema = z.strictObject({ role: z.enum(BUYER_ROLES) });

// ---- Help, contact, inquiries, requester tickets (HELP-01/02, CONT-01, INQ-01, RTKT-01..04) --------------------------
/** HELP-01 GET /api/v1/help/articles */
export const helpArticlesQuerySchema = z.object({
  q: z.string().min(1).max(200).optional(),
  category: z.string().min(1).max(80).optional(),
  tag: z
    .string()
    .max(40)
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
    .optional(),
  cursor: cursorSchema.optional(),
  limit: limitSchema,
});
/** HELP-02 path */
export const helpArticleParamsSchema = z.object({ slug: slugParam });

/** components/schemas/ContactRequestCreate (CONT-01, FF_CONTACT_FORM_TICKETS); `website` is the honeypot. */
export const contactRequestCreateSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  email: emailSchema,
  subject: z.string().trim().max(160).optional(),
  message: z.string().trim().min(10).max(5000),
  website: z.string().max(200).optional(),
});
export type ContactRequestCreateInput = z.infer<typeof contactRequestCreateSchema>;

const attachmentUploadIds = z
  .array(uuidSchema)
  .max(5)
  .refine((a) => new Set(a).size === a.length, "Attach each file once");

/** components/schemas/InquiryCreate (INQ-01, D1) */
export const inquiryCreateSchema = z.strictObject({
  supplierId: supplierIdSchema,
  productId: productIdSchema.optional(),
  quantity: z.number().int().min(1).max(100_000_000).optional(),
  unit: z.string().trim().min(1).max(20).optional(),
  message: z.string().trim().min(10).max(5000),
  attachmentUploadIds: attachmentUploadIds.optional(),
  shareBusinessCard: z.boolean().default(false),
  /** BR-INQ-16 marker; stored only while FF_PDP_REQUEST_QUOTE is on (B-04). */
  quoteRequested: z.boolean().default(false),
});
export type InquiryCreateInput = z.infer<typeof inquiryCreateSchema>;

/** RTKT-01 GET /api/v1/me/tickets */
export const myTicketsQuerySchema = z.object({
  workspace: z.enum(COMPANY_KINDS).optional(),
  status: queryArray(z.enum(TICKET_STATUSES), TICKET_STATUSES.length).optional(),
  cursor: cursorSchema.optional(),
  limit: limitSchema,
});
/** RTKT-03 / RTKT-04 path */
export const myTicketParamsSchema = z.object({ ticketId: ticketIdSchema });
/** components/schemas/MyTicketCreate (RTKT-02) */
export const myTicketCreateSchema = z.strictObject({
  category: z.enum(TICKET_CATEGORIES),
  subject: z.string().trim().min(3).max(160),
  description: z.string().trim().min(10).max(5000),
  relatedOrderId: orderIdSchema.optional(),
  attachmentUploadIds: attachmentUploadIds.optional(),
});
export type MyTicketCreateInput = z.infer<typeof myTicketCreateSchema>;
/** components/schemas/MyTicketReply (RTKT-04) */
export const myTicketReplySchema = z.strictObject({
  body: z.string().trim().min(1).max(5000),
  attachmentUploadIds: attachmentUploadIds.optional(),
});
export type MyTicketReplyInput = z.infer<typeof myTicketReplySchema>;
