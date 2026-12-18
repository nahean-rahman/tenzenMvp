// Zod schemas for the M1 API bodies and queries (docs/api/openapi.yaml, x-milestone M1). Shared by the server
// (validation at the API boundary, BR-GEN-11) and the frontend forms. Keep in sync with the OpenAPI components:
// each schema names the component it mirrors. Business preconditions (status machines, BR-VER-04, flags) are
// enforced by the services, not here.
// Zod is configured (jitless in the browser) before this module creates a schema; see zod-config.ts.
import "../zod-config";
import { z } from "zod";
import { moneySchema, currencySchema, CURRENCIES } from "../money";
import { publicIdSchema } from "../ids";
import { STAFF_ROLES, SUPPLIER_ROLES } from "../permissions";
import { PRODUCT_STATUSES, SUPPLIER_STATUSES, USER_STATUSES } from "../status-machines";
import { EXPORT_MARKETS, exportMarketSchema } from "../export-markets";
import {
  countryCodeSchema,
  cursorSchema,
  emailSchema,
  limitSchema,
  passwordSchema,
  phoneSchema,
  urlSchema,
  uuidSchema,
} from "./m0";

const queryBool = z.enum(["true", "false"]).transform((v) => v === "true");
const isoDate = z.iso.date();
const isoDateTime = z.iso.datetime();

// ---- Shared ------------------------------------------------------------------------------------------------
/** ADR-005 optimistic-concurrency token (components/schemas/Version). */
export const versionSchema = z.number().int().min(1).max(2147483647);
export const versionQuerySchema = z.coerce.number().int().min(1).max(2147483647);
export const supplierIdSchema = publicIdSchema("SUP");
export const productIdSchema = publicIdSchema("PRD");
export const reasonText = z.string().trim().min(3).max(1000);
/** components/schemas/ReasonRequest */
export const reasonRequestSchema = z.strictObject({ reason: reasonText });
/** components/schemas/NoteCreate */
export const noteCreateSchema = z.strictObject({ body: z.string().trim().min(1).max(5000) });
const slugSchema = z
  .string()
  .max(80)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Use lowercase letters, digits and hyphens");
export const hsCodeSchema = z
  .string()
  .regex(/^[0-9]{4}(\.?[0-9]{2}){0,3}$/, "Use an HS code like 6109.10");
/** CTO decision D10: export markets are the spec 04 §2 region codes (components/schemas/ExportMarket), not ISO codes. */
export const exportMarketsSchema = z.array(exportMarketSchema).max(EXPORT_MARKETS.length);
/** Invitation tokens (TEAM-06, TEAM-08, TEAM-09). */
export const invitationTokenSchema = z.string().min(20).max(200);

// ---- Enums (mirror components/schemas) -----------------------------------------------------------------------
export const VERIFICATION_LEVELS = [
  "unverified",
  "verified",
  "verified_exporter",
  "audited",
] as const;
export const REQUESTABLE_LEVELS = ["verified", "verified_exporter", "audited"] as const;
export const SUPPLIER_COMPANY_TYPES = [
  "manufacturer",
  "trader",
  "manufacturer_exporter",
  "buying_house",
] as const;
export const EMPLOYEE_RANGES = [
  "1-50",
  "51-200",
  "201-500",
  "501-1000",
  "1001-5000",
  "5000+",
] as const;
export const ANNUAL_EXPORT_RANGES = [
  "<100k",
  "100k-500k",
  "500k-1m",
  "1m-5m",
  "5m-20m",
  ">20m",
] as const;
export const CONTACT_VISIBILITIES = ["public", "buyers_only", "hidden"] as const;
export const DOCUMENT_KINDS = [
  "trade_license",
  "tin_bin",
  "ownership",
  "factory_evidence",
  "erc",
  "irc",
  "certification",
  "audit_report",
  "pi",
  "ci",
  "packing_list",
  "bl",
  "awb",
  "coo",
  "inspection",
  "other",
] as const;
export const DOCUMENT_REJECT_REASONS = [
  "illegible",
  "expired",
  "name_mismatch",
  "wrong_document",
  "suspected_tampering",
  "other",
] as const;
export const MODERATION_REASONS = [
  "prohibited_item",
  "misleading_claims",
  "insufficient_images",
  "wrong_category",
  "missing_specs",
  "price_unrealistic",
  "duplicate",
  "ip_concern",
] as const;
export const PRICE_TYPES = ["fixed", "range", "tiered"] as const;
export const INCOTERMS = [
  "EXW",
  "FCA",
  "FOB",
  "CFR",
  "CIF",
  "CPT",
  "CIP",
  "DAP",
  "DPU",
  "DDP",
] as const;
export const ATTRIBUTE_TYPES = ["text", "number", "select", "multiselect", "unit"] as const;
export const CATEGORY_VISIBILITIES = ["visible", "hidden"] as const;
export const CATEGORY_STATUSES = ["active", "archived"] as const;
export const FLAG_TARGETS = ["product", "supplier", "buyer", "inquiry", "rfq", "message"] as const;
export const FLAG_MATCH_TYPES = [
  "keyword_any",
  "field_missing",
  "numeric_range",
  "document_expired",
] as const;
export const FLAG_SEVERITIES = ["low", "medium", "high"] as const;
/** components/schemas/FlagRuleAction; `warn` only while FF_FLAG_RULE_EXTRAS is on (BR-PRD-22). */
export const FLAG_RULE_ACTIONS = ["flag", "hold", "warn"] as const;
/**
 * Targets for which `hold` is refused (CTO D3, ADR-008 item 8; reviewer M2 R-4): trade content. While FF_TRADE_HOLD is
 * off, FLAG-02/03 answer 422 `not_available` for these targets and evaluators treat a stored `hold` rule as `flag`.
 * `quotation` is listed for completeness (rules have no quotation target; manual quotation flags never hold).
 */
export const FLAG_RULE_HOLD_UNAVAILABLE_TARGETS = ["inquiry", "rfq", "quotation", "message"] as const;
/** With FF_TRADE_HOLD on (BR-ADM-16 proposed, B-70) hold applies to inquiry, RFQ and message only; never quotation. */
export const FLAG_RULE_HOLD_NEVER_TARGETS = ["quotation"] as const;

/** True when `hold` is refused for `target` (CTO D3): trade targets while FF_TRADE_HOLD is off; quotation always. */
export function isHoldUnavailable(target: string, opts: { tradeHold?: boolean } = {}): boolean {
  if ((FLAG_RULE_HOLD_NEVER_TARGETS as readonly string[]).includes(target)) return true;
  return !opts.tradeHold && (FLAG_RULE_HOLD_UNAVAILABLE_TARGETS as readonly string[]).includes(target);
}

/**
 * The FlagRuleAction values the WF-090 editor may offer for a target (`warn` only while FF_FLAG_RULE_EXTRAS is on;
 * `hold` per isHoldUnavailable, so FF_TRADE_HOLD off by default hides it for inquiry, rfq and message).
 */
export function flagRuleActionsFor(
  target: (typeof FLAG_TARGETS)[number],
  opts: { extras: boolean; tradeHold?: boolean },
): (typeof FLAG_RULE_ACTIONS)[number][] {
  const holdOff = isHoldUnavailable(target, { tradeHold: opts.tradeHold });
  return FLAG_RULE_ACTIONS.filter((a) => (a === "hold" ? !holdOff : a === "warn" ? opts.extras : true));
}
export const INVITATION_STATUSES = ["pending", "accepted", "revoked", "expired"] as const;
export const VERIFICATION_AUDIT_ACTIONS = [
  "verification_case.created",
  "verification_case.submitted",
  "verification_case.resubmitted",
  "verification_case.assigned",
  "verification_case.info_requested",
  "verification_case.escalated",
  "verification_case.approved",
  "verification_case.rejected",
  "verification_case.reopened",
  "verification_case.data_match_updated",
  "verification_document.uploaded",
  "verification_document.replaced",
  "verification_document.deleted",
  "verification_document.approved",
  "verification_document.rejected",
  "verification_document.info_requested",
  "verification_document.expiring",
  "verification_document.expired",
  "supplier_company.level_changed",
  "supplier_company.suspended",
  "supplier_company.reactivated",
  "supplier_company.legal_updated",
  "internal_note.created",
] as const;

const levelSchema = z.enum(VERIFICATION_LEVELS);
const requestableLevelSchema = z.enum(REQUESTABLE_LEVELS);
const documentKindSchema = z.enum(DOCUMENT_KINDS);
const staffRoleSchema = z.enum(STAFF_ROLES);
const staffRolesSchema = z
  .array(staffRoleSchema)
  .min(1)
  .refine((a) => new Set(a).size === a.length, "Roles must be unique");
const uniqueArray = <T extends z.ZodType>(item: T, max: number, min = 0) =>
  z
    .array(item)
    .min(min)
    .max(max)
    .refine((a) => new Set(a as unknown[]).size === a.length, "Items must be unique");

// ---- Supplier onboarding and company (SONB-01..04, SUP-02, SUP-04) --------------------------------------------
/** components/schemas/SupplierAddress */
export const supplierAddressSchema = z.strictObject({
  division: z.string().trim().min(1).max(60),
  district: z.string().trim().min(1).max(60),
  area: z.string().trim().max(120).optional(),
  addressLine: z.string().trim().max(300).optional(),
  postcode: z
    .string()
    .regex(/^[0-9]{4}$/, "Use a 4-digit postcode")
    .optional(),
});
/** components/schemas/ContactPerson */
export const contactPersonSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  designation: z.string().trim().max(120).optional(),
  phone: phoneSchema,
  whatsapp: phoneSchema.optional(),
  email: emailSchema,
});
const capacitySchema = z.strictObject({
  quantity: z.number().int().min(0),
  unit: z.string().trim().min(1).max(20),
});
const licenseInfoSchema = z.strictObject({
  number: z.string().trim().min(1).max(60),
  issuingAuthority: z.string().trim().max(160).optional(),
  expiresAt: isoDate.optional(),
});
/** components/schemas/Certification */
export const certificationSchema = z.strictObject({
  name: z.string().trim().min(1).max(80),
  issuer: z.string().trim().max(160).optional(),
  number: z.string().trim().max(80).optional(),
  expiresAt: isoDate.optional(),
  uploadId: uuidSchema.optional(),
});
const companyPhotoSchema = z.strictObject({
  uploadId: uuidSchema,
  url: urlSchema.optional(),
  caption: z.string().trim().max(160).optional(),
  kind: z.enum(["factory", "office", "production", "other"]).optional(),
});
/** components/schemas/SupplierLegal (legal fields: supplier.company.legal.manage) */
export const supplierLegalSchema = z.strictObject({
  registrationNumber: z.string().trim().max(60).optional(),
  tradeLicense: licenseInfoSchema.optional(),
  erc: licenseInfoSchema.optional(),
  irc: licenseInfoSchema.optional(),
  tinBin: z.string().trim().max(30).optional(),
});
/** components/schemas/SupplierFactory */
export const supplierFactorySchema = z.strictObject({
  factoryAreaSqft: z.number().int().min(0).optional(),
  productionLines: z.number().int().min(0).optional(),
  machinery: z.string().max(2000).optional(),
  qcProcess: z.string().max(2000).optional(),
  monthlyCapacity: capacitySchema.optional(),
  employeeRange: z.enum(EMPLOYEE_RANGES).optional(),
});
/** components/schemas/SupplierCompanyBasics (SONB-01; step `company` of SONB-03) */
export const supplierCompanyBasicsSchema = z.strictObject({
  companyType: z.enum(SUPPLIER_COMPANY_TYPES),
  legalName: z.string().trim().min(2).max(200),
  brandName: z.string().trim().max(200).optional(),
  establishedYear: z.number().int().min(1900).max(2100).optional(),
  employeeRange: z.enum(EMPLOYEE_RANGES).optional(),
  website: urlSchema.optional(),
  address: supplierAddressSchema,
  contactPerson: contactPersonSchema,
  mainCategoryIds: z.array(uuidSchema).min(1).max(5),
  mainProducts: z.array(z.string().trim().max(60)).max(20).optional(),
  exportMarkets: exportMarketsSchema.optional(),
  annualExportRange: z.enum(ANNUAL_EXPORT_RANGES).optional(),
});
export type SupplierCompanyBasicsInput = z.infer<typeof supplierCompanyBasicsSchema>;

/** components/schemas/BankAccountInput (SUP-04; step `legal_bank`). Stored encrypted (D-25 J4). */
export const bankAccountInputSchema = z.strictObject({
  accountName: z.string().trim().min(2).max(160),
  accountNumber: z
    .string()
    .regex(/^[0-9A-Z-]{6,34}$/, "Use 6–34 digits, capital letters or hyphens"),
  bankName: z.string().trim().min(1).max(160),
  branchName: z.string().trim().min(1).max(160),
  routingNumber: z
    .string()
    .regex(/^[0-9]{9}$/, "Use the 9-digit routing number")
    .optional(),
  swiftCode: z
    .string()
    .regex(/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/, "Use an 8- or 11-character SWIFT code")
    .optional(),
});

/**
 * components/schemas/BankAccountUpdate (SUP-04): the payout details plus the caller's current password. Changing an
 * existing payout account is a step-up action (security review S-04, 18 Dec 2026); the first entry during
 * registration (SONB-03 `legal_bank`) keeps bankAccountInputSchema.
 */
export const bankAccountUpdateSchema = bankAccountInputSchema.extend({
  currentPassword: z.string().min(1).max(128),
});
export type BankAccountUpdateInput = z.infer<typeof bankAccountUpdateSchema>;

/** components/schemas/SupplierOnboardingStepUpdate (SONB-03), discriminated by `step`. */
export const supplierOnboardingStepSchema = z.discriminatedUnion("step", [
  z.strictObject({
    step: z.literal("company"),
    version: versionSchema,
    data: supplierCompanyBasicsSchema,
  }),
  z.strictObject({
    step: z.literal("legal_bank"),
    version: versionSchema,
    data: z.strictObject({
      legal: supplierLegalSchema,
      bankAccount: bankAccountInputSchema.optional(),
    }),
  }),
  z.strictObject({
    step: z.literal("factory_team"),
    version: versionSchema,
    data: z.strictObject({
      factory: supplierFactorySchema,
      certifications: z.array(certificationSchema).max(50).optional(),
    }),
  }),
]);
export type SupplierOnboardingStepInput = z.infer<typeof supplierOnboardingStepSchema>;

/** components/schemas/SupplierOnboardingComplete (SONB-04) */
export const supplierOnboardingCompleteSchema = z.strictObject({
  acceptSupplierAgreement: z.literal(true, { error: "Accept the supplier agreement" }),
  acceptProhibitedItemsPolicy: z.literal(true, { error: "Accept the prohibited items policy" }),
  acceptDataProcessing: z.literal(true, { error: "Accept the data processing terms" }),
});

/** Fields of SupplierCompanyUpdate that need supplier.company.legal.manage (Owner) — SUP-02. */
export const SUPPLIER_LEGAL_FIELDS = ["legalName", "legal"] as const;

/** components/schemas/SupplierCompanyUpdate (SUP-02): partial update + required ADR-005 version. */
export const supplierCompanyUpdateSchema = z
  .strictObject({
    version: versionSchema,
    brandName: z.string().trim().max(200).nullable().optional(),
    legalName: z.string().trim().min(2).max(200).optional(),
    companyType: z.enum(SUPPLIER_COMPANY_TYPES).optional(),
    establishedYear: z.number().int().min(1900).max(2100).optional(),
    website: urlSchema.nullable().optional(),
    address: supplierAddressSchema.optional(),
    contactPerson: contactPersonSchema.optional(),
    legal: supplierLegalSchema.optional(),
    factory: supplierFactorySchema.optional(),
    mainCategoryIds: z.array(uuidSchema).min(1).max(5).optional(),
    mainProducts: z.array(z.string().trim().max(60)).max(20).optional(),
    exportMarkets: exportMarketsSchema.optional(),
    annualExportRange: z.enum(ANNUAL_EXPORT_RANGES).optional(),
    about: z.string().max(5000).nullable().optional(),
    logoUploadId: uuidSchema.nullable().optional(),
    coverUploadId: uuidSchema.nullable().optional(),
    photos: z.array(companyPhotoSchema).max(30).optional(),
    certifications: z.array(certificationSchema).max(50).optional(),
    catalogs: z
      .array(z.strictObject({ uploadId: uuidSchema, title: z.string().trim().min(1).max(120) }))
      .max(10)
      .optional(),
    contactVisibility: z.enum(CONTACT_VISIBILITIES).optional(),
  })
  .refine((v) => Object.keys(v).length >= 2, "Change at least one field");
export type SupplierCompanyUpdateInput = z.infer<typeof supplierCompanyUpdateSchema>;

// ---- Team and invitations (TEAM-02..09, AUSR-09, AUSR-11) ----------------------------------------------------
/** components/schemas/SupplierInvitationCreate (TEAM-02): the owner role cannot be invited. */
export const supplierInvitationCreateSchema = z.strictObject({
  email: emailSchema,
  role: z.enum(
    SUPPLIER_ROLES.filter((r) => r !== "owner") as [
      "manager",
      "sales",
      "logistics",
      "finance",
      "viewer",
    ],
  ),
});
/** components/schemas/SupplierMemberUpdate (TEAM-03) */
export const supplierMemberUpdateSchema = z.strictObject({ role: z.enum(SUPPLIER_ROLES) });
/** components/schemas/InvitationAccept (TEAM-06, TEAM-08) */
export const invitationTokenBodySchema = z.strictObject({ token: invitationTokenSchema });
/** components/schemas/InvitationRegister (TEAM-09) */
export const invitationRegisterSchema = z.strictObject({
  token: invitationTokenSchema,
  name: z.string().trim().min(1).max(120),
  password: passwordSchema,
  phone: phoneSchema.optional(),
  acceptTerms: z.literal(true, { error: "You must accept the terms" }),
});
export type InvitationRegisterInput = z.infer<typeof invitationRegisterSchema>;
/** components/schemas/StaffInvitationCreate (AUSR-09) */
export const staffInvitationCreateSchema = z.strictObject({
  email: emailSchema,
  name: z.string().trim().min(1).max(120),
  roles: staffRolesSchema,
});
/** AUSR-11 query */
export const listStaffInvitationsQuerySchema = z.object({
  status: z.enum(INVITATION_STATUSES).default("pending"),
  q: z.string().min(1).max(200).optional(),
  cursor: cursorSchema.optional(),
  limit: limitSchema,
});

// ---- Supplier verification (VER-02, VER-03, VER-05) ----------------------------------------------------------
/** components/schemas/VerificationDocumentCreate (VER-02) */
export const verificationDocumentCreateSchema = z.strictObject({
  kind: documentKindSchema,
  uploadId: uuidSchema,
  number: z.string().trim().max(80).optional(),
  issuer: z.string().trim().max(160).optional(),
  issuedAt: isoDate.optional(),
  expiresAt: isoDate.optional(),
  note: z.string().max(1000).optional(),
});
/** components/schemas/VerificationDocumentReplace (VER-03) */
export const verificationDocumentReplaceSchema = verificationDocumentCreateSchema.omit({
  kind: true,
});
/** components/schemas/VerificationSubmitRequest (VER-05) */
export const verificationSubmitSchema = z.strictObject({
  levelRequested: requestableLevelSchema,
  note: z.string().max(1000).optional(),
});

// ---- Products (PRD-01, 02, 04, 11, 12, 16) -------------------------------------------------------------------
const productDocumentSchema = z.strictObject({
  uploadId: uuidSchema,
  title: z.string().trim().min(1).max(120),
  kind: z.enum(["spec_sheet", "test_report", "certificate", "other"]),
});
const attributeValueSchema = z.union([
  z.string().max(500),
  z.number(),
  z.boolean(),
  z.array(z.union([z.string().max(200), z.number()])).max(100),
]);
/** components/schemas/ProductFields: drafts accept partial data; PRD-05 enforces the submit rules. */
export const productFieldsShape = {
  name: z.string().trim().min(3).max(160).optional(),
  categoryId: uuidSchema.optional(),
  description: z.string().max(20000).optional(),
  keywords: z.array(z.string().trim().max(40)).max(20).optional(),
  hsCode: hsCodeSchema.optional(),
  images: z
    .array(z.strictObject({ uploadId: uuidSchema, alt: z.string().max(160).optional() }))
    .max(10)
    .optional(),
  videoUrl: urlSchema.optional(),
  documents: z.array(productDocumentSchema).max(10).optional(),
  attributes: z.record(z.string(), attributeValueSchema).optional(),
  customSpecs: z
    .array(
      z.strictObject({
        name: z.string().trim().min(1).max(60),
        value: z.string().trim().min(1).max(200),
      }),
    )
    .max(30)
    .optional(),
  materials: z.string().max(500).optional(),
  certifications: z.array(z.string().trim().max(80)).max(20).optional(),
  currency: currencySchema.optional(),
  priceType: z.enum(PRICE_TYPES).optional(),
  priceMin: moneySchema.optional(),
  priceMax: moneySchema.optional(),
  priceTiers: z
    .array(z.strictObject({ minQty: z.number().int().min(1), unitPrice: moneySchema }))
    .max(10)
    .optional(),
  moq: z.number().int().min(1).optional(),
  unit: z.string().trim().min(1).max(20).optional(),
  availableQty: z.number().int().min(0).optional(),
  monthlyCapacity: z.number().int().min(0).optional(),
  leadTimeDays: z.number().int().min(1).max(365).optional(),
  leadTimeTiers: z
    .array(
      z.strictObject({ minQty: z.number().int().min(1), days: z.number().int().min(1).max(365) }),
    )
    .max(10)
    .optional(),
  packaging: z.string().max(2000).optional(),
  exportMarkets: exportMarketsSchema.optional(),
  portOfLoading: z.string().trim().max(80).optional(),
  incoterms: uniqueArray(z.enum(INCOTERMS), INCOTERMS.length).optional(),
  samplePolicy: z.string().max(1000).optional(),
};
/** components/schemas/ProductInput (PRD-02): a draft needs at least name and categoryId. */
export const productInputSchema = z
  .strictObject(productFieldsShape)
  .refine(
    (v) => v.name !== undefined && v.categoryId !== undefined,
    "Name and category are required",
  );
export type ProductInput = z.infer<typeof productInputSchema>;
/** components/schemas/ProductUpdate (PRD-04): partial fields + required ADR-005 version. */
export const productUpdateSchema = z.strictObject({
  ...productFieldsShape,
  version: versionSchema,
});
export type ProductUpdateInput = z.infer<typeof productUpdateSchema>;
/** Currency consistency used by PRD-05 and the forms (BR-PRD-05). */
export const PRODUCT_CURRENCIES = CURRENCIES;

/** PRD-01 query */
export const listSupplierProductsQuerySchema = z.object({
  status: z.enum(PRODUCT_STATUSES).optional(),
  categoryId: uuidSchema.optional(),
  certification: z.string().max(80).optional(),
  q: z.string().min(1).max(200).optional(),
  sort: z.enum(["updated_desc", "created_desc", "name_asc"]).default("updated_desc"),
  cursor: cursorSchema.optional(),
  limit: limitSchema,
});
/** components/schemas/ProductBulkRequest (PRD-11) */
export const productBulkSchema = z.strictObject({
  action: z.enum(["archive", "submit"]),
  productIds: uniqueArray(productIdSchema, 100, 1),
});
/** components/schemas/ProductImportCreate (PRD-12, FF_PRODUCT_CSV_IMPORT) */
export const productImportCreateSchema = z.strictObject({
  uploadId: uuidSchema,
  categoryId: uuidSchema,
});
/** One row of a ProductImport report (PRD-12/13): row 0 is the whole file; `product` is the row's name, if any. */
export const productImportIssueSchema = z.object({
  row: z.number().int().min(0),
  product: z.string().nullable().optional(),
  field: z.string().optional(),
  message: z.string(),
});
/** components/schemas/ProductImport (PRD-12..14 response; BR-PRD-18: committed rows are submitted to Pending Review). */
export const productImportSchema = z.object({
  id: uuidSchema,
  status: z.enum(["validating", "ready", "committed", "failed"]),
  rowsTotal: z.number().int(),
  rowsValid: z.number().int(),
  rowsInvalid: z.number().int(),
  errors: z.array(productImportIssueSchema).max(1000),
  warnings: z.array(productImportIssueSchema).max(1000).optional(),
  createdProductIds: z.array(productIdSchema).optional(),
  createdAt: z.string(),
});
export type ProductImportDto = z.infer<typeof productImportSchema>;
/** components/schemas/AppealCreate (PRD-16, FF_MODERATION_APPEALS) */
export const appealCreateSchema = z.strictObject({
  message: z.string().trim().min(10).max(4000),
  uploadIds: z.array(uuidSchema).max(5).optional(),
});

// ---- HS codes (HS-02, HS-03, HS-05, HS-07; FF_HS_CODE_MAPPING) ------------------------------------------------
/** components/schemas/HsDutyNotes */
export const hsDutyNotesSchema = z.strictObject({
  eu: z.string().max(1000).nullable().optional(),
  us: z.string().max(1000).nullable().optional(),
});
export const hsCodeCreateSchema = z.strictObject({
  code: hsCodeSchema,
  description: z.string().trim().min(2).max(500),
  notes: z.string().max(2000).optional(),
  dutyNotes: hsDutyNotesSchema.optional(),
  categoryIds: z.array(uuidSchema).max(50).optional(),
});
export const hsCodeUpdateSchema = z
  .strictObject({
    description: z.string().trim().min(2).max(500).optional(),
    notes: z.string().max(2000).nullable().optional(),
    dutyNotes: hsDutyNotesSchema.optional(),
    categoryIds: z.array(uuidSchema).max(50).optional(),
  })
  .refine((v) => Object.keys(v).length >= 1, "Change at least one field");
export const categoryHsCodesSchema = z.strictObject({ hsCodeIds: uniqueArray(uuidSchema, 200) });
/** components/schemas/HsCodeImportRow / HsCodeImportRequest (HS-07) */
export const hsCodeImportRowSchema = z.strictObject({
  code: hsCodeSchema,
  description: z.string().trim().min(2).max(500),
  notes: z.string().max(2000).optional(),
  dutyNotes: hsDutyNotesSchema.optional(),
  categorySlugs: z.array(slugSchema).max(50).optional(),
});
export const hsCodeImportSchema = z.strictObject({
  rows: z.array(hsCodeImportRowSchema).min(1).max(2000),
  mode: z.enum(["skip_existing", "upsert"]).default("skip_existing"),
  dryRun: z.boolean().default(false),
});

// ---- Admin users (AUSR-03..10) --------------------------------------------------------------------------------
/** components/schemas/ResetAccessRequest (AUSR-05): reason + at least one action. */
export const resetAccessSchema = z
  .strictObject({
    sendResetLink: z.boolean().optional(),
    revokeSessions: z.boolean().optional(),
    resetTwoFactor: z.boolean().optional(),
    reason: reasonText,
  })
  .refine((v) => Object.keys(v).length >= 2, "Choose at least one action");
/** components/schemas/StaffRolesRequest (AUSR-06) */
export const staffRolesRequestSchema = z.strictObject({
  roles: staffRolesSchema,
  reason: reasonText,
});
/** components/schemas/BulkSuspendRequest (AUSR-08) */
export const bulkSuspendSchema = z.strictObject({
  userIds: uniqueArray(uuidSchema, 100, 1),
  reason: reasonText,
});
/** AUSR-01 query */
export const adminUsersQuerySchema = z.object({
  type: z.enum(["buyer", "supplier", "staff"]).optional(),
  status: z.enum(USER_STATUSES).optional(),
  country: countryCodeSchema.optional(),
  role: z.string().max(40).optional(),
  verificationLevel: levelSchema.optional(),
  joinedFrom: isoDate.optional(),
  joinedTo: isoDate.optional(),
  q: z.string().min(1).max(200).optional(),
  sort: z.enum(["joined_desc", "joined_asc", "last_active_desc", "name_asc"]).optional(),
  cursor: cursorSchema.optional(),
  limit: limitSchema,
});
/** AUSR-07 query (Super Admin only) */
export const adminUsersExportQuerySchema = z.object({
  type: z.enum(["buyer", "supplier", "staff"]).optional(),
  status: z.enum(USER_STATUSES).optional(),
  country: countryCodeSchema.optional(),
  q: z.string().min(1).max(200).optional(),
});

// ---- Admin suppliers (ASUP-01, 05, 07, 09) ---------------------------------------------------------------------
export const adminSuppliersQuerySchema = z.object({
  verificationLevel: levelSchema.optional(),
  status: z.enum(SUPPLIER_STATUSES).optional(),
  companyType: z.enum(SUPPLIER_COMPANY_TYPES).optional(),
  division: z.string().max(60).optional(),
  district: z.string().max(60).optional(),
  flagged: queryBool.optional(),
  q: z.string().min(1).max(200).optional(),
  sort: z.enum(["created_desc", "name_asc", "response_rate_desc"]).optional(),
  cursor: cursorSchema.optional(),
  limit: limitSchema,
});
/** ASUP-09 query (FF_EXTRA_EXPORTS): ASUP-01 filters without paging. */
export const adminSuppliersExportQuerySchema = adminSuppliersQuerySchema.omit({
  sort: true,
  cursor: true,
  limit: true,
});
/** components/schemas/VerificationLevelRequest (ASUP-05) */
export const verificationLevelRequestSchema = z.strictObject({
  level: levelSchema,
  reason: reasonText,
});

// ---- Verification console (VCASE-04..09, 13, 14) ---------------------------------------------------------------
export const assignRequestSchema = z.strictObject({ assigneeUserId: uuidSchema });
/** components/schemas/DocumentDecisionRequest (VCASE-05) */
export const documentDecisionSchema = z
  .strictObject({
    decision: z.enum(["approve", "reject", "request_info"]),
    reasonCode: z.enum(DOCUMENT_REJECT_REASONS).optional(),
    comment: z.string().trim().max(2000).optional(),
    /** Security M-3: the upload the reviewer viewed; a different current file → 409 stale_version. */
    uploadId: z.uuid().optional(),
  })
  .refine((v) => v.decision !== "reject" || v.reasonCode !== undefined, {
    message: "A reason is required to reject",
    path: ["reasonCode"],
  })
  .refine((v) => !(v.decision === "request_info" || v.reasonCode === "other") || !!v.comment, {
    message: "Add a comment",
    path: ["comment"],
  });
export const requestInfoSchema = z.strictObject({
  message: z.string().trim().min(3).max(4000),
  documentKinds: z.array(documentKindSchema).max(20).optional(),
  template: z.string().max(60).optional(),
});
/** components/schemas/CaseApproveRequest (VCASE-07) */
export const caseApproveSchema = z.strictObject({
  level: requestableLevelSchema,
  note: z.string().max(2000).optional(),
});
export const caseRejectSchema = z.strictObject({
  reasonCode: z.enum(DOCUMENT_REJECT_REASONS),
  comment: z.string().trim().min(3).max(2000),
});
/** components/schemas/EscalateRequest (VCASE-09; BR-VER-07, BR-VER-23) */
export const escalateSchema = z.strictObject({ reason: reasonText, assigneeUserId: uuidSchema });
/**
 * VCASE-15 Data Match (WF-086, B-22 / BR-VER-17, approved D-31): the fields the reviewer compares by hand (no OCR, no
 * registry lookup). The supplier-entered value comes from the company profile; the reviewer types what the document
 * shows and marks the row Match or Check.
 */
export const DATA_MATCH_FIELDS = [
  "legal_name",
  "trade_license_number",
  "trade_license_expiry",
  "tin_bin",
  "erc_number",
  "registration_number",
  "address",
] as const;
export type DataMatchField = (typeof DATA_MATCH_FIELDS)[number];
export const DATA_MATCH_MARKS = ["match", "check"] as const;
export type DataMatchMark = (typeof DATA_MATCH_MARKS)[number];
/** VCASE-15 body: one row. `documentValue` / `mark` null clears it; at least one of them is sent. */
export const dataMatchUpdateSchema = z
  .strictObject({
    field: z.enum(DATA_MATCH_FIELDS),
    documentValue: z.string().trim().max(300).nullable().optional(),
    mark: z.enum(DATA_MATCH_MARKS).nullable().optional(),
  })
  .refine((v) => v.documentValue !== undefined || v.mark !== undefined, {
    message: "Send documentValue, mark or both",
    path: ["mark"],
  });
/** VCASE-13 query (and VCASE-14 without paging) */
export const verificationAuditQuerySchema = z.object({
  supplierId: supplierIdSchema.optional(),
  caseId: uuidSchema.optional(),
  actorUserId: uuidSchema.optional(),
  action: z.enum(VERIFICATION_AUDIT_ACTIONS).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  q: z.string().min(1).max(200).optional(),
  cursor: cursorSchema.optional(),
  limit: limitSchema,
});
export const verificationAuditExportQuerySchema = verificationAuditQuerySchema.omit({
  cursor: true,
  limit: true,
});
/** Cursor + limit (VCASE-11, ASUP-06, ASUP-08). */
export const pageQuerySchema = z.object({ cursor: cursorSchema.optional(), limit: limitSchema });
/** VCASE-02 query (verification queue tabs; assignee `me` or a user UUID). */
export const verificationCasesQuerySchema = z.object({
  tab: z.enum(["new", "in_review", "info_requested", "escalated", "completed"]).optional(),
  assignee: z.union([z.literal("me"), uuidSchema]).optional(),
  levelRequested: levelSchema.optional(),
  q: z.string().min(1).max(200).optional(),
  sort: z.enum(["submitted_asc", "submitted_desc", "age_desc"]).optional(),
  cursor: cursorSchema.optional(),
  limit: limitSchema,
});
/** VCASE-12 query (expiring / expired documents). */
export const verificationDocumentsQuerySchema = z.object({
  status: z.enum(["expiring", "expired"]),
  cursor: cursorSchema.optional(),
  limit: limitSchema,
});
/** components/parameters/CronNow: injectable clock, honoured only when APP_ENV is development or test. */
export const cronQuerySchema = z.object({ now: isoDateTime.optional() });

// ---- Flag rules and hits (FLAG-01..06) -------------------------------------------------------------------------
/** components/schemas/FlagRuleConfig */
export const flagRuleConfigSchema = z.strictObject({
  keywords: z.array(z.string().trim().min(1).max(80)).max(500).optional(),
  fields: z.array(z.string().max(80)).max(50).optional(),
  field: z.string().max(80).optional(),
  min: z.number().optional(),
  max: z.number().optional(),
});
export const flagRuleCreateSchema = z.strictObject({
  name: z.string().trim().min(2).max(120),
  description: z.string().max(1000).optional(),
  target: z.enum(FLAG_TARGETS),
  matchType: z.enum(FLAG_MATCH_TYPES),
  config: flagRuleConfigSchema,
  severity: z.enum(FLAG_SEVERITIES),
  action: z.enum(FLAG_RULE_ACTIONS).default("flag"),
  enabled: z.boolean().optional(),
});
export const flagRuleUpdateSchema = z
  .strictObject({
    name: z.string().trim().min(2).max(120).optional(),
    description: z.string().max(1000).nullable().optional(),
    config: flagRuleConfigSchema.optional(),
    severity: z.enum(FLAG_SEVERITIES).optional(),
    action: z.enum(FLAG_RULE_ACTIONS).optional(),
    enabled: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length >= 1, "Change at least one field");
/** components/schemas/FlagRuleDryRunRequest (FLAG-05, FF_FLAG_RULE_EXTRAS) */
export const flagRuleDryRunSchema = z.strictObject({
  ruleId: uuidSchema.optional(),
  target: z.enum(FLAG_TARGETS),
  matchType: z.enum(FLAG_MATCH_TYPES),
  config: flagRuleConfigSchema,
});
/** components/schemas/FlagHitResolveRequest (FLAG-06) */
export const flagHitResolveSchema = z.strictObject({
  resolution: z.enum(["dismissed", "actioned"]),
  note: z.string().trim().min(3).max(1000),
});

// ---- Moderation (MOD-01, 03..07, 09) ---------------------------------------------------------------------------
export const moderationQueueQuerySchema = z.object({
  kind: z.enum(["new", "edit"]).optional(),
  flagged: queryBool.optional(),
  categoryId: uuidSchema.optional(),
  supplierId: supplierIdSchema.optional(),
  q: z.string().min(1).max(200).optional(),
  /** `priority` only while FF_MODERATION_PRIORITY is on (BR-PRD-21); the service returns 422 otherwise. */
  sort: z.enum(["oldest", "newest", "priority"]).optional(),
  cursor: cursorSchema.optional(),
  limit: limitSchema,
});
export const moderationApproveSchema = z.strictObject({ note: z.string().max(2000).optional() });
export const moderationRejectSchema = z.strictObject({
  reasonCode: z.enum(MODERATION_REASONS),
  note: z.string().trim().min(3).max(2000),
});
export const moderationChangesSchema = z.strictObject({
  fieldComments: z
    .record(z.string(), z.string().trim().min(1).max(1000))
    .refine((r) => Object.keys(r).length >= 1, "Comment on at least one field"),
  note: z.string().max(2000).optional(),
});
/** components/schemas/ReassignCategoryRequest (MOD-06): version = the product version (ADR-005). */
export const reassignCategorySchema = z.strictObject({
  categoryId: uuidSchema,
  version: versionSchema,
  note: z.string().max(1000).optional(),
});
export const featuredRequestSchema = z.strictObject({ featured: z.boolean() });
export const appealDecisionSchema = z.strictObject({
  decision: z.enum(["uphold", "overturn"]),
  note: z.string().trim().min(3).max(2000),
});

// ---- Category admin (ACAT-01..08) ------------------------------------------------------------------------------
export const categoryAttributeInputSchema = z.strictObject({
  key: z.string().regex(/^[a-z][a-z0-9_]{0,49}$/, "Use lowercase letters, digits and underscores"),
  name: z.string().trim().min(1).max(80),
  type: z.enum(ATTRIBUTE_TYPES),
  options: z.array(z.string().trim().max(80)).max(100).optional(),
  unit: z.string().trim().max(20).optional(),
  required: z.boolean().optional(),
  filterable: z.boolean().optional(),
  showOnCard: z.boolean().optional(),
});
export const adminCategoriesQuerySchema = z.object({
  status: z.enum(CATEGORY_STATUSES).optional(),
});
export const categoryCreateSchema = z.strictObject({
  name: z.string().trim().min(1).max(80),
  slug: slugSchema.optional(),
  parentId: uuidSchema.nullable().optional(),
  icon: z.string().max(60).optional(),
  imageUploadId: uuidSchema.optional(),
  description: z.string().max(2000).optional(),
  hsHint: z.string().max(40).optional(),
  visibility: z.enum(CATEGORY_VISIBILITIES).optional(),
});
/** components/schemas/CategoryUpdate (ACAT-03): partial update + required ADR-005 version. */
export const categoryUpdateSchema = z
  .strictObject({
    version: versionSchema,
    name: z.string().trim().min(1).max(80).optional(),
    slug: slugSchema.optional(),
    parentId: uuidSchema.nullable().optional(),
    icon: z.string().max(60).nullable().optional(),
    imageUploadId: uuidSchema.nullable().optional(),
    description: z.string().max(2000).nullable().optional(),
    hsHint: z.string().max(40).nullable().optional(),
    visibility: z.enum(CATEGORY_VISIBILITIES).optional(),
  })
  .refine((v) => Object.keys(v).length >= 2, "Change at least one field");
export const categoryReorderSchema = z.strictObject({
  parentId: uuidSchema.nullable(),
  orderedIds: uniqueArray(uuidSchema, 200, 1),
});
export const categoryMergeSchema = z.strictObject({
  targetCategoryId: uuidSchema,
  reason: reasonText,
});
/** components/schemas/CategoryAttributesRequest (ACAT-07): version = the category version (ADR-005). */
export const categoryAttributesSchema = z.strictObject({
  version: versionSchema,
  attributes: z
    .array(categoryAttributeInputSchema)
    .max(60)
    .refine((a) => new Set(a.map((x) => x.key)).size === a.length, "Attribute keys must be unique"),
});
/** ACAT-08 query (FF_CATEGORY_DELETE) */
export const categoryDeleteQuerySchema = z.object({ version: versionQuerySchema });

// ---- Impersonation (IMP-01) ------------------------------------------------------------------------------------
export const impersonationStartSchema = z.strictObject({
  targetUserId: uuidSchema,
  workspaceKind: z.enum(["buyer", "supplier"]).optional(),
  reason: reasonText,
});

// ---- Test support (TSUP-01..05 + M6 extensions; NON-PRODUCTION, APP_ENV test|staging + X-Test-Support-Secret) ----
/** Reserved fixture domain (RFC 2606) used by database/seed and the e2e suite; test-support serves nothing else. */
export const TEST_FIXTURE_EMAIL_DOMAIN = "example.test";
export const TEST_SUPPORT_SECRET_HEADER = "x-test-support-secret";
export const fixtureEmailSchema = emailSchema.refine(
  (e) => e.toLowerCase().endsWith(`@${TEST_FIXTURE_EMAIL_DOMAIN}`),
  `Only @${TEST_FIXTURE_EMAIL_DOMAIN} addresses`,
);
export const TEST_FIXTURES = [
  "buyer",
  "supplier_owner",
  "supplier_verified",
  "supplier_team",
  "staff",
  // M2 discovery fixtures (T2-28 / T2-30 remote runs): suppliers with approved products and stored images, and a
  // buyer company with one user per buyer role.
  "supplier_catalog",
  "supplier_suspended",
  "supplier_unverified_active",
  "buyer_team",
] as const;
/** TSUP-03 fixtures that create products (approved, BR-PRD-04 stored images); `categorySlug` applies to these. */
export const TEST_PRODUCT_FIXTURES = ["supplier_catalog", "supplier_suspended", "supplier_unverified_active"] as const;
export const TEST_FIXTURE_MAX_PRODUCTS = 6;
/**
 * M6 trade fixtures (T6-03 contract, ADR-012 item 4; built in T6-04): the remote M3–M5 journeys' buyer company (owner,
 * manager, viewer, ship-to address), Verified supplier (approved product, payout bank account ending 4417), or both.
 * TSUP-03 parses `fixture` with TEST_FIXTURE_KINDS (T6-04), the contract's full enum.
 */
export const TEST_TRADE_FIXTURES = ["trade_buyer", "trade_supplier", "trade_world"] as const;
/** The trade fixtures that create a supplier: `withProduct`, `bankAccount` and `categorySlug` apply to these. */
export const TEST_TRADE_SUPPLIER_FIXTURES = ["trade_supplier", "trade_world"] as const;
/** OpenAPI TestSupportFixtureRequest.fixture: every TSUP-03 kind. */
export const TEST_FIXTURE_KINDS = [...TEST_FIXTURES, ...TEST_TRADE_FIXTURES] as const;
/** The fictional payout account's last four digits (D-25 J4: only `last4` is ever readable). */
export const TEST_TRADE_BANK_LAST4 = "4417";
/** M6 `label` (every kind): several fixtures of one kind in one namespace, `<prefix>-<label>.<namespace>@example.test`. */
export const TEST_FIXTURE_LABEL_RE = /^[a-z0-9]{1,12}$/;
const CATEGORY_FIXTURES: readonly string[] = [...TEST_PRODUCT_FIXTURES, ...TEST_TRADE_SUPPLIER_FIXTURES];
const TRADE_SUPPLIER_FIXTURES: readonly string[] = TEST_TRADE_SUPPLIER_FIXTURES;
/**
 * Security M-4: fixture namespaces are reserved as `ns-…`, so fixture addresses `<role>.ns-…@example.test` never
 * overlap the seed accounts (`first.last@example.test`). TSUP-01/02/04/05 serve and touch only that shape.
 */
export const TEST_FIXTURE_NAMESPACE_RE = /^ns-[a-z0-9][a-z0-9-]{1,36}$/;
const FIXTURE_EMAIL_RE = /^[a-z0-9][a-z0-9-]*\.(ns-[a-z0-9][a-z0-9-]{1,36})@example\.test$/;
/** The namespace of a test-support fixture address, or null for any other address (seed users included). */
export function testFixtureNamespaceOf(email: string): string | null {
  return FIXTURE_EMAIL_RE.exec(email.trim().toLowerCase())?.[1] ?? null;
}
export const isTestFixtureEmail = (email: string): boolean => testFixtureNamespaceOf(email) !== null;
/** TSUP-04's predicate: the address belongs to `namespace`, which must itself be a reserved `ns-…` name. */
export function inTestFixtureNamespace(email: string, namespace: string): boolean {
  return TEST_FIXTURE_NAMESPACE_RE.test(namespace) && testFixtureNamespaceOf(email) === namespace;
}
export const testFixtureNamespaceSchema = z
  .string()
  .regex(TEST_FIXTURE_NAMESPACE_RE, "Use ns- followed by 2–37 lowercase letters, digits or hyphens");
const namespaceSchema = testFixtureNamespaceSchema;
export const testSupportEmailQuerySchema = z.object({
  email: fixtureEmailSchema,
  template: z.string().max(60).optional(),
  since: isoDateTime.optional(),
});
export const testSupportOtpQuerySchema = z.object({
  email: fixtureEmailSchema,
  purpose: z
    .enum(["email-verification", "sign-in", "forget-password"])
    .default("email-verification"),
});
export const testSupportFixtureSchema = z
  .strictObject({
    fixture: z.enum(TEST_FIXTURE_KINDS),
    namespace: namespaceSchema,
    password: z.string().min(10).max(128),
    staffRoles: staffRolesSchema.optional(),
    /** supplier_catalog only: number of approved products (default 3). */
    productCount: z.number().int().min(1).max(TEST_FIXTURE_MAX_PRODUCTS).optional(),
    /** Product fixtures only: the category of the products (default: the first active public leaf category). */
    categorySlug: slugSchema.optional(),
    /** M6, every kind: tells apart several fixtures of one kind in one namespace. */
    label: z.string().regex(TEST_FIXTURE_LABEL_RE, "Use 1–12 lowercase letters or digits").optional(),
    /** trade_supplier / trade_world only: create the approved product (default true). */
    withProduct: z.boolean().optional(),
    /** trade_supplier / trade_world only: create the payout bank account ending 4417 (default true). */
    bankAccount: z.boolean().optional(),
  })
  .refine((v) => v.fixture !== "staff" || v.staffRoles !== undefined, {
    message: "staffRoles is required for the staff fixture",
    path: ["staffRoles"],
  })
  .refine((v) => v.productCount === undefined || v.fixture === "supplier_catalog", {
    message: "productCount applies to the supplier_catalog fixture only",
    path: ["productCount"],
  })
  .refine((v) => v.categorySlug === undefined || CATEGORY_FIXTURES.includes(v.fixture), {
    message: "categorySlug applies to product fixtures only",
    path: ["categorySlug"],
  })
  .refine((v) => v.withProduct === undefined || TRADE_SUPPLIER_FIXTURES.includes(v.fixture), {
    message: "withProduct applies to trade_supplier and trade_world only",
    path: ["withProduct"],
  })
  .refine((v) => v.bankAccount === undefined || TRADE_SUPPLIER_FIXTURES.includes(v.fixture), {
    message: "bankAccount applies to trade_supplier and trade_world only",
    path: ["bankAccount"],
  });
export const testSupportResetSchema = z.strictObject({ namespace: namespaceSchema });
export const testSupportTotpSchema = z.strictObject({ email: fixtureEmailSchema });
