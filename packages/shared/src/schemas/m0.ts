// Zod schemas for the M0 API bodies and queries (docs/api/openapi.yaml, x-milestone M0). Shared by the server
// (validation at the API boundary, BR-GEN-11) and the frontend forms.
// Zod is configured (jitless in the browser) before this module creates a schema; see zod-config.ts.
import "../zod-config";
import { z } from "zod";
import { IMAGE_RENDITION_WIDTHS, type ImageRenditionWidth } from "../image-renditions";
import { UPLOAD_CONTENT_TYPES, UPLOAD_PURPOSES } from "../uploads";
import { WORKSPACE_KINDS } from "../workspaces";

export const emailSchema = z.email().max(254);
export const countryCodeSchema = z.string().regex(/^[A-Z]{2}$/, "Use a 2-letter ISO country code");
export const phoneSchema = z
  .string()
  .regex(/^\+[1-9][0-9]{6,14}$/, "Use international format, e.g. +8801712345678");
export const uuidSchema = z.uuid();
/**
 * A web link (security review M2 L-4): http or https only, at most 2048 characters. Other schemes (javascript:, data:,
 * file:, custom protocol handlers such as ms-officecmd:) are refused; M2 renders stored URLs as public links.
 */
export const urlSchema = z.url({ protocol: /^https?$/i }).max(2048);
export const idempotencyKeySchema = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/);
export const cursorSchema = z.string().max(512);
export const limitSchema = z.coerce.number().int().min(1).max(100).default(20);
const queryBool = z.enum(["true", "false"]).transform((v) => v === "true");

export const NOTIFICATION_CATEGORIES = [
  "account",
  "verification",
  "products",
  "inquiries",
  "rfqs",
  "quotations",
  "orders",
  "shipments",
  "payments",
  "disputes",
  "tickets",
  "system",
] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];
export const workspaceKindSchema = z.enum(WORKSPACE_KINDS);
export const notificationCategorySchema = z.enum(NOTIFICATION_CATEGORIES);

// ---- Auth (Better Auth bodies; AUTH-01 … AUTH-11) ---------------------------------------------------------
// Password length: library minimum 8 here; the server raises it to 10 while FF_AUTH_POLICY is on (B-24).
export const passwordSchema = z.string().min(8).max(128);

export const signUpEmailSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  name: z.string().trim().min(1).max(120),
  accountType: z.enum(["buyer", "supplier"]),
  country: countryCodeSchema.optional(),
  phone: phoneSchema.optional(),
  acceptTerms: z.literal(true, { error: "You must accept the terms" }),
  callbackURL: z.string().max(2048).optional(),
});
export type SignUpEmailInput = z.infer<typeof signUpEmailSchema>;

/** Staff console sign-in (WF-056 / WF-076): the server refuses accounts without a staff role (BR-AUTH-14). */
export const SIGN_IN_PORTALS = ["staff"] as const;
export type SignInPortal = (typeof SIGN_IN_PORTALS)[number];

export const signInEmailSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(128),
  rememberMe: z.boolean().optional(),
  callbackURL: z.string().max(2048).optional(),
  portal: z.enum(SIGN_IN_PORTALS).optional(),
});
export type SignInEmailInput = z.infer<typeof signInEmailSchema>;

export const emailOtpSendSchema = z.object({
  email: emailSchema,
  type: z.literal("email-verification"),
});

export const emailOtpVerifySchema = z.object({
  email: emailSchema,
  otp: z.string().regex(/^[0-9]{6}$/, "Enter the 6-digit code"),
});

/** Consoles a staff password reset returns to (`/auth/forgot?portal=…`, WF-056 / WF-076). */
export const RESET_PORTALS = ["admin", "support"] as const;
export type ResetPortal = (typeof RESET_PORTALS)[number];
export function resetPortal(v: unknown): ResetPortal | null {
  return typeof v === "string" && (RESET_PORTALS as readonly string[]).includes(v) ? (v as ResetPortal) : null;
}
/** The only reset-link landings: `/auth/reset`, optionally carrying a whitelisted console. */
export const RESET_REDIRECT_RE = /^\/auth\/reset(\?portal=(admin|support))?$/;

export const passwordResetRequestSchema = z.object({
  email: emailSchema,
  redirectTo: z
    .string()
    .regex(RESET_REDIRECT_RE, "Use /auth/reset, optionally with ?portal=admin or ?portal=support")
    .optional(),
});

export const resetPasswordSchema = z.object({
  newPassword: passwordSchema,
  token: z.string().min(1).max(512),
});

export const twoFactorEnableSchema = z.object({
  password: z.string().min(1).max(128),
  issuer: z.string().max(120).optional(),
});

export const twoFactorVerifySchema = z.object({
  code: z.string().regex(/^[0-9]{6}$/, "Enter the 6-digit code"),
  trustDevice: z.boolean().optional(),
});

export const backupCodeVerifySchema = z.object({
  code: z.string().trim().min(1).max(64),
  trustDevice: z.boolean().optional(),
});

/** Better Auth paths whose bodies the Tenzen wrapper validates before Better Auth sees them. */
export const AUTH_BODY_SCHEMAS: Record<string, z.ZodType> = {
  "/sign-up/email": signUpEmailSchema,
  "/sign-in/email": signInEmailSchema,
  "/email-otp/send-verification-otp": emailOtpSendSchema,
  "/email-otp/verify-email": emailOtpVerifySchema,
  "/request-password-reset": passwordResetRequestSchema,
  "/reset-password": resetPasswordSchema,
  "/two-factor/enable": twoFactorEnableSchema,
  "/two-factor/verify-totp": twoFactorVerifySchema,
  "/two-factor/verify-backup-code": backupCodeVerifySchema,
};

// ---- Me (ME-02) -------------------------------------------------------------------------------------------
export const activeWorkspaceSchema = z.strictObject({
  workspace: z.string().min(1).max(64),
});

// ---- Onboarding (ONB-01) ----------------------------------------------------------------------------------
export const BUYER_BUSINESS_TYPES = [
  "importer",
  "brand",
  "retailer",
  "wholesaler",
  "sourcing_agent",
  "distributor",
] as const;
export const BUYER_COMPANY_SIZES = ["1-10", "11-50", "51-200", "201-1000", "1000+"] as const;
export const ANNUAL_VOLUME_RANGES = ["<50k", "50k-250k", "250k-1m", "1m-5m", ">5m"] as const;

export const buyerOnboardingSchema = z.strictObject({
  company: z.strictObject({
    name: z.string().trim().min(2).max(160),
    businessType: z.enum(BUYER_BUSINESS_TYPES),
    industry: z.string().trim().max(120).optional(),
    website: urlSchema.optional(),
    size: z.enum(BUYER_COMPANY_SIZES).optional(),
  }),
  location: z.strictObject({
    country: countryCodeSchema,
    region: z.string().trim().max(120).optional(),
    city: z.string().trim().min(1).max(120),
    address: z.string().trim().max(300).optional(),
  }),
  contact: z.strictObject({
    contactName: z.string().trim().min(1).max(120),
    jobTitle: z.string().trim().max(120).optional(),
    phone: phoneSchema,
    email: emailSchema,
  }),
  sourcing: z
    .strictObject({
      categoryIds: z.array(uuidSchema).max(20).optional(),
      annualVolumeRange: z.enum(ANNUAL_VOLUME_RANGES).optional(),
      targetMarkets: z.array(countryCodeSchema).max(30).optional(),
    })
    .optional(),
});
export type BuyerOnboardingInput = z.infer<typeof buyerOnboardingSchema>;

// ---- Uploads (UPL-01 … UPL-06) ---------------------------------------------------------------------------
export const uploadPurposeSchema = z.enum(UPLOAD_PURPOSES);
export const uploadContentTypeSchema = z.enum(UPLOAD_CONTENT_TYPES);

export const uploadIntentSchema = z.strictObject({
  purpose: uploadPurposeSchema,
  fileName: z.string().min(1).max(255),
  contentType: uploadContentTypeSchema,
  sizeBytes: z.number().int().min(1).max(20971520),
});
export type UploadIntentInput = z.infer<typeof uploadIntentSchema>;

export const listUploadsQuerySchema = z.object({
  purpose: uploadPurposeSchema.optional(),
  attached: queryBool.optional(),
  cursor: cursorSchema.optional(),
  limit: limitSchema,
});

// ---- Public files (UPL-09) -------------------------------------------------------------------------------
export { IMAGE_RENDITION_WIDTHS, type ImageRenditionWidth } from "../image-renditions";

/** UPL-09 query: `w` is one of the rendition widths; anything else (another number, text, repeated) is 422. */
export const publicFileQuerySchema = z.object({
  w: z
    .enum(IMAGE_RENDITION_WIDTHS.map(String) as ["320", "640", "1200"])
    .transform((v) => Number(v) as ImageRenditionWidth)
    .optional(),
});
export type PublicFileQuery = z.infer<typeof publicFileQuerySchema>;

// ---- Notifications (NTF-01 … NTF-04) ---------------------------------------------------------------------
// M5 (scope §9 D10, 05 §13): `type` is the notification type filter; `category` is its deprecated M0 alias. Sending both
// with different values is 422. Services read `type ?? category`.
export const listNotificationsQuerySchema = z
  .object({
    workspace: workspaceKindSchema.optional(),
    category: notificationCategorySchema.optional(),
    type: notificationCategorySchema.optional(),
    unread: queryBool.optional(),
    cursor: cursorSchema.optional(),
    limit: limitSchema,
  })
  .refine((q) => q.type === undefined || q.category === undefined || q.type === q.category, {
    message: "type and category must match when both are sent",
    path: ["type"],
  });

export const unreadCountQuerySchema = z.object({
  workspace: workspaceKindSchema.optional(),
});

export const readAllSchema = z.strictObject({
  workspace: workspaceKindSchema.optional(),
  category: notificationCategorySchema.optional(),
});

// ---- Categories (CAT-01) ---------------------------------------------------------------------------------
export const listCategoriesQuerySchema = z.object({
  depth: z.coerce.number().int().min(1).max(3).default(2),
});
