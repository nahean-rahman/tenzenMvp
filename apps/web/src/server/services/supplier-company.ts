// SONB-01..04 (supplier registration, WF-031..033), SUP-01..05 (company profile, bank account, dashboard; WF-032,
// WF-035, WF-036). Ownership: the caller's supplier membership (a user holds at most one, BR-ACC-05 unique index)
// is the only company these endpoints ever touch, so another tenant's company is unreachable by construction.
// Field-level rules: legal fields need supplier.company.legal.manage (Owner); legal fields lock while the case is in
// review and, after approval, changes are held in verification_cases.pending_changes and reopen review (BR-VER-08).
import { randomUUID } from "node:crypto";
import { Prisma, type DbOrTx } from "@tenzen/db";
import {
  DOCUMENT_KIND_LABELS,
  LEGAL_LOCK_CASE_STATUSES,
  MIN_REGISTRATION_FACTORY_PHOTOS,
  PROVIDED_DOCUMENT_STATUSES,
  VERIFICATION_EXPIRY_WARNING_DAYS,
  SUPPLIER_LEGAL_FIELDS,
  can,
  requiredDocumentKinds,
  sanitizeRichText,
  workspacesFor,
  type SupplierCompanyBasicsInput,
  type SupplierCompanyUpdateInput,
  type SupplierOnboardingStepInput,
  type VerificationLevelValue,
  type Workspace,
  type bankAccountInputSchema,
  type BankAccountUpdateInput,
  type supplierLegalSchema,
  type supplierFactorySchema,
  type certificationSchema,
  normalizeExportMarkets,
} from "@tenzen/shared";
import type { z } from "zod";
import { actorOf, audit, transition, type RequestMeta } from "../audit";
import { BANK_ENC_KEY_VERSION, decryptField, encryptField, last4Of } from "../bank-crypto";
import { now } from "../clock";
import { bumpVersion, versionedUpdate } from "../concurrency";
import { db } from "../db";
import { verifyPassword } from "../password";
import { ApiError, conflict, forbidden, notFound, validationFailed } from "../http/errors";
import type { MembershipInfo, SessionContext } from "../session";
import { countMatchingFeedRfqs } from "./supplier-rfqs";
import { servingUrls } from "./uploads";
import { notifyStaff } from "./verification-notify";
import { quotedUserText, type PendingNotificationEmail } from "../notify/registry";
import { getFlags } from "../flags";
// Policy version recorded with the three terms consents (05 §1 step 8); set in one place only (SEO-17, D-19).
import { SUPPLIER_TERMS_POLICY_VERSION } from "../legal";
import { queueBankChangedAlert, sendBankChangedEmails } from "./finance/bank-alerts";
import { assertSuspendedSupplierMayWrite } from "./supplier-suspension";

type BankInput = z.infer<typeof bankAccountInputSchema>;
type LegalInput = z.infer<typeof supplierLegalSchema>;
type FactoryInput = z.infer<typeof supplierFactorySchema>;
type CertificationInput = z.infer<typeof certificationSchema>;
type CompanyRow = Prisma.SupplierCompanyGetPayload<object>;
type CaseRow = Prisma.VerificationCaseGetPayload<object>;
type DocRow = Prisma.DocumentGetPayload<object>;

/** Registration steps in order (SupplierOnboarding.completedSteps); `terms` is SONB-04. */
export const ONBOARDING_STEPS = ["company", "legal_bank", "factory_team"] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

const LICENCE_KINDS = { tradeLicense: "trade_license", erc: "erc", irc: "irc" } as const;
const PROFILE_SOURCE = "company_profile";
const FILE_ROUTE = "/api/v1/files/";
const ATTACH_TYPE = "SupplierCompany";

// ---- context ---------------------------------------------------------------------------------------------------

/** The caller's supplier membership; the route's permission check guarantees one exists. */
export function supplierMembership(ctx: SessionContext): MembershipInfo {
  const m = ctx.memberships.find((x) => x.companyKind === "supplier");
  if (!m) throw forbidden("missing_permission");
  return m;
}

function holds(ctx: SessionContext, m: MembershipInfo, key: Parameters<typeof can>[1]): boolean {
  return can(ctx.principal, key, { supplierCompanyId: m.companyId });
}

export async function latestCase(tx: DbOrTx, companyId: string): Promise<CaseRow | null> {
  return tx.verificationCase.findFirst({ where: { supplierId: companyId }, orderBy: { createdAt: "desc" } });
}

function legalLocked(c: CaseRow | null): boolean {
  return !!c && (LEGAL_LOCK_CASE_STATUSES as readonly string[]).includes(c.status);
}

// ---- DTOs ------------------------------------------------------------------------------------------------------

/**
 * Display URL of a stored profile image path (review M1 R2): an upload is shown with the URL `servingUrls` picked
 * (public UPL-09 only while the company is public, else the authorised UPL-05 path); other stored URLs unchanged
 * (root-relative paths stay root-relative, T6-10: same origin as the page).
 */
const fileUrl = (path: string | null, urls: Map<string, string>): string | null => {
  if (!path) return null;
  const id = uploadIdOf(path);
  if (id && urls.has(id)) return urls.get(id)!;
  return path;
};
const uploadIdOf = (path: string): string | null => {
  const m = /\/api\/v1\/files\/([0-9a-f-]{36})$/i.exec(path);
  return m ? m[1]!.toLowerCase() : null;
};
type PhotoDetail = { uploadId: string; caption?: string; kind?: "factory" | "office" | "production" | "other" };
/** supplier_companies.photo_details: caption/kind per photo upload (SUP-02 CompanyPhoto). */
function photoDetailsOf(c: Pick<CompanyRow, "photoDetails">): Map<string, PhotoDetail> {
  const list = Array.isArray(c.photoDetails) ? (c.photoDetails as PhotoDetail[]) : [];
  return new Map(list.filter((x) => x && typeof x.uploadId === "string").map((x) => [x.uploadId, x]));
}
const isoDate = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : undefined);
const num = (d: Prisma.Decimal | null) => (d === null ? null : Number(d));
/** JSON with sorted object keys and without undefined/null members, for order-independent value comparison. */
const stableJson = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) =>
    x && typeof x === "object" && !Array.isArray(x)
      ? Object.fromEntries(
          Object.entries(x as Record<string, unknown>)
            .filter(([, y]) => y !== undefined && y !== null)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
        )
      : x,
  );
function compact<T extends Record<string, unknown>>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null)) as Partial<T>;
}

export function bankAccountDto(b: Prisma.SupplierBankAccountGetPayload<object>) {
  const swift = b.swiftRoutingEnc ? (JSON.parse(decryptField(b.swiftRoutingEnc, b.encKeyVersion)) as { swift?: string | null }) : null;
  return {
    accountName: decryptField(b.accountNameEnc, b.encKeyVersion),
    bankName: b.bankName,
    branchName: b.branchEnc ? decryptField(b.branchEnc, b.encKeyVersion) : "",
    last4: b.last4,
    swiftCode: swift?.swift ?? null,
    updatedAt: b.updatedAt.toISOString(),
  };
}

async function primaryBank(tx: DbOrTx, companyId: string) {
  return tx.supplierBankAccount.findFirst({
    where: { supplierId: companyId, isPrimary: true, deletedAt: null },
    orderBy: { createdAt: "desc" },
  });
}

async function companyDocs(tx: DbOrTx, companyId: string): Promise<DocRow[]> {
  return tx.document.findMany({
    where: {
      ownerType: "supplier_company",
      ownerId: companyId,
      deletedAt: null,
      kind: { in: ["trade_license", "erc", "irc", "tin_bin", "certification", "catalog"] },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
}

/** Latest live document of a kind (the one the profile's legal block mirrors). */
const latestOfKind = (docs: DocRow[], kind: string) => docs.filter((d) => d.kind === kind).at(-1);
const fromProfile = (d: DocRow) => (d.reviewData as { source?: string } | null)?.source === PROFILE_SOURCE;

function legalDto(c: CompanyRow, docs: DocRow[]) {
  const licence = (kind: string) => {
    const d = latestOfKind(docs, kind);
    if (!d || !d.number) return undefined;
    return compact({ number: d.number, issuingAuthority: d.issuer ?? undefined, expiresAt: isoDate(d.expiresAt) });
  };
  return compact({
    registrationNumber: c.registrationNo ?? undefined,
    tradeLicense: licence("trade_license"),
    erc: licence("erc"),
    irc: licence("irc"),
    tinBin: latestOfKind(docs, "tin_bin")?.number ?? undefined,
  });
}

function certificationsDto(c: CompanyRow, docs: DocRow[]) {
  const details = new Map(docs.filter((d) => d.kind === "certification" && fromProfile(d)).map((d) => [d.fileName, d]));
  return c.certifications.map((name) => {
    const d = details.get(name);
    return compact({
      name,
      issuer: d?.issuer ?? undefined,
      number: d?.number ?? undefined,
      expiresAt: isoDate(d?.expiresAt ?? null),
      uploadId: d?.fileObjectId ?? undefined,
    });
  });
}

export function completedSteps(c: Pick<CompanyRow, "onboardingStep">): OnboardingStep[] {
  return ONBOARDING_STEPS.slice(0, Math.min(c.onboardingStep, ONBOARDING_STEPS.length));
}

function companyDto(
  c: CompanyRow,
  docs: DocRow[],
  vcase: CaseRow | null,
  bank: Prisma.SupplierBankAccountGetPayload<object> | null | undefined,
  urls: Map<string, string>,
) {
  return {
    id: c.publicId,
    version: c.version,
    legalName: c.legalName,
    brandName: c.brandName,
    slug: c.slug,
    companyType: c.companyType,
    establishedYear: c.establishedYear,
    website: c.website,
    address: compact({
      division: c.division ?? "",
      district: c.district ?? "",
      area: c.area ?? undefined,
      addressLine: c.address ?? undefined,
      postcode: c.postcode ?? undefined,
    }),
    ...(c.contactName
      ? {
          contactPerson: compact({
            name: c.contactName,
            designation: c.contactDesignation ?? undefined,
            phone: c.contactPhone ?? "",
            whatsapp: c.contactWhatsapp ?? undefined,
            email: c.contactEmail ?? "",
          }),
        }
      : {}),
    legal: legalDto(c, docs),
    factory: compact({
      factoryAreaSqft: c.factoryAreaSqft ?? undefined,
      productionLines: c.productionLines ?? undefined,
      machinery: c.machinery ?? undefined,
      qcProcess: c.qcProcess ?? undefined,
      monthlyCapacity:
        c.monthlyCapacity !== null && c.capacityUnit ? { quantity: c.monthlyCapacity, unit: c.capacityUnit } : undefined,
      employeeRange: c.employeeRange ?? undefined,
    }),
    mainCategoryIds: c.mainCategories,
    mainProducts: c.mainProducts,
    exportMarkets: c.exportMarkets,
    annualExportRange: c.annualExportRange,
    about: c.about,
    logoUrl: fileUrl(c.logoUrl, urls),
    coverUrl: fileUrl(c.coverUrl, urls),
    photos: c.photoUrls.flatMap((p) => {
      const id = uploadIdOf(p);
      if (!id) return [];
      const d = photoDetailsOf(c).get(id);
      return [compact({ uploadId: id, url: fileUrl(p, urls)!, caption: d?.caption, kind: d?.kind })];
    }),
    certifications: certificationsDto(c, docs),
    catalogs: docs
      .filter((d) => d.kind === "catalog" && d.fileObjectId)
      .map((d) => ({ uploadId: d.fileObjectId!, title: d.fileName ?? "Catalog" })),
    verificationLevel: c.verificationLevel,
    status: c.status,
    contactVisibility: c.contactVisibility,
    lockedFields: legalLocked(vcase) ? [...SUPPLIER_LEGAL_FIELDS] : [],
    bankAccount: bank === undefined ? null : bank ? bankAccountDto(bank) : null,
    metrics: {
      responseRate: num(c.responseRate),
      avgResponseHours: num(c.avgResponseHours),
      onTimeRate: num(c.onTimeRate),
    },
    onboarding: {
      completedSteps: completedSteps(c),
      completedAt: c.onboardingCompletedAt ? c.onboardingCompletedAt.toISOString() : null,
    },
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  };
}

/** Full company view. `includeBank`: only for holders of supplier.bank.manage (D-25 J4). */
export async function companyView(tx: DbOrTx, companyId: string, includeBank: boolean) {
  const c = await tx.supplierCompany.findFirst({ where: { id: companyId, deletedAt: null } });
  if (!c) throw notFound("Supplier company");
  const [docs, vcase, bank] = await Promise.all([
    companyDocs(tx, companyId),
    latestCase(tx, companyId),
    includeBank ? primaryBank(tx, companyId) : Promise.resolve(undefined),
  ]);
  const imageIds = [c.logoUrl, c.coverUrl, ...c.photoUrls].flatMap((p) => {
    const id = p ? uploadIdOf(p) : null;
    return id ? [id] : [];
  });
  const urls = await servingUrls(tx, imageIds);
  return { row: c, dto: companyDto(c, docs, vcase, bank, urls) };
}

/** Registration rules in force for SONB-01..04 (flag-dependent, read once per request outside the transaction). */
interface RegistrationRules {
  /** BR-PRD-14 / B-39 (FF_PRODUCT_LIFECYCLE_EXT): factory photos SONB-04 needs (0 = no minimum). */
  minFactoryPhotos: number;
}

async function registrationRules(): Promise<RegistrationRules> {
  return { minFactoryPhotos: (await getFlags()).FF_PRODUCT_LIFECYCLE_EXT ? MIN_REGISTRATION_FACTORY_PHOTOS : 0 };
}

/**
 * Factory photos of a supplier (B-39): verification documents of kind `factory_evidence` whose file is an image and
 * that were not rejected. A lease or ownership PDF is still factory evidence for verification, but not a photo.
 */
async function factoryPhotoCount(tx: DbOrTx, supplierId: string): Promise<number> {
  return tx.document.count({
    where: {
      ownerType: "supplier_company",
      ownerId: supplierId,
      kind: "factory_evidence",
      deletedAt: null,
      status: { notIn: ["not_uploaded", "rejected"] },
      fileObject: { mime: { startsWith: "image/" } },
    },
  });
}

async function onboardingDto(
  tx: DbOrTx,
  view: Awaited<ReturnType<typeof companyView>>,
  rules: RegistrationRules,
  extra: Record<string, unknown> = {},
) {
  const c = view.row;
  const steps = completedSteps(c);
  const nextStep = c.onboardingCompletedAt
    ? null
    : (ONBOARDING_STEPS.find((s) => !steps.includes(s)) ?? ("terms" as const));
  const factoryPhotos = { minimum: rules.minFactoryPhotos, uploaded: await factoryPhotoCount(tx, c.id) };
  return { company: view.dto, completedSteps: steps, nextStep, bankAccount: view.dto.bankAccount, factoryPhotos, ...extra };
}

// ---- validation helpers -------------------------------------------------------------------------------------------

async function assertCategories(tx: DbOrTx, ids: string[], path: string): Promise<string[]> {
  const unique = [...new Set(ids)];
  const found = await tx.category.count({ where: { id: { in: unique }, status: "active", visibility: "public" } });
  if (found !== unique.length) {
    throw validationFailed([{ path, code: "unknown_category", message: "Choose categories from the list." }]);
  }
  return unique;
}

const UPLOAD_PURPOSES_BY_FIELD = {
  logoUploadId: ["company_logo"],
  coverUploadId: ["company_cover"],
  photos: ["company_photo"],
  catalogs: ["company_catalog"],
  certifications: ["certification"],
} as const;

/**
 * Uploads referenced by a profile edit: the caller's own (or this company's), completed, of the field's purpose and
 * not attached to anything else. Anything else is a 422 on that field (no enumeration of other tenants' files).
 */
async function assertUploads(
  tx: DbOrTx,
  ctx: SessionContext,
  companyId: string,
  field: keyof typeof UPLOAD_PURPOSES_BY_FIELD,
  ids: string[],
): Promise<void> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return;
  const found = await tx.fileObject.count({
    where: {
      id: { in: unique },
      deletedAt: null,
      status: { in: ["ready", "attached"] },
      purpose: { in: [...UPLOAD_PURPOSES_BY_FIELD[field]] },
      OR: [{ ownerId: ctx.user.id }, { companyKind: "supplier", companyId }],
      AND: [{ OR: [{ attachedId: null }, { attachedType: ATTACH_TYPE, attachedId: companyId }] }],
    },
  });
  if (found !== unique.length) {
    throw validationFailed([
      { path: field, code: "invalid_upload", message: "Upload the file again and use the new upload." },
    ]);
  }
}

/** Marks exactly `keep` as attached to the company (for the purposes given) and detaches the rest. */
async function syncAttachments(tx: DbOrTx, companyId: string, purposes: readonly string[], keep: string[]) {
  await tx.fileObject.updateMany({
    where: { attachedType: ATTACH_TYPE, attachedId: companyId, purpose: { in: [...purposes] }, id: { notIn: keep } },
    data: { attachedType: null, attachedId: null, status: "ready" },
  });
  if (keep.length) {
    await tx.fileObject.updateMany({
      where: { id: { in: keep } },
      data: { attachedType: ATTACH_TYPE, attachedId: companyId, status: "attached" },
    });
  }
}

// ---- field writers -------------------------------------------------------------------------------------------------

type BasicsLike = Partial<Omit<SupplierCompanyBasicsInput, "brandName" | "website">> & {
  brandName?: string | null;
  website?: string | null;
};

function basicsData(b: BasicsLike): Prisma.SupplierCompanyUpdateInput {
  const d: Prisma.SupplierCompanyUpdateInput = {};
  if (b.companyType !== undefined) d.companyType = b.companyType;
  if (b.legalName !== undefined) d.legalName = b.legalName;
  if (b.brandName !== undefined) d.brandName = b.brandName ?? null;
  if (b.establishedYear !== undefined) d.establishedYear = b.establishedYear;
  if (b.employeeRange !== undefined) d.employeeRange = b.employeeRange;
  if (b.website !== undefined) d.website = b.website ?? null;
  if (b.address !== undefined) {
    d.division = b.address.division;
    d.district = b.address.district;
    d.area = b.address.area ?? null;
    d.address = b.address.addressLine ?? null;
    d.postcode = b.address.postcode ?? null;
  }
  if (b.contactPerson !== undefined) {
    d.contactName = b.contactPerson.name;
    d.contactDesignation = b.contactPerson.designation ?? null;
    d.contactPhone = b.contactPerson.phone;
    d.contactWhatsapp = b.contactPerson.whatsapp ?? null;
    d.contactEmail = b.contactPerson.email.toLowerCase();
  }
  if (b.mainCategoryIds !== undefined) d.mainCategories = [...new Set(b.mainCategoryIds)];
  if (b.mainProducts !== undefined) d.mainProducts = [...new Set(b.mainProducts.filter(Boolean))];
  if (b.exportMarkets !== undefined) d.exportMarkets = normalizeExportMarkets(b.exportMarkets); // D10 spec order
  if (b.annualExportRange !== undefined) d.annualExportRange = b.annualExportRange;
  return d;
}

function factoryData(f: FactoryInput): Prisma.SupplierCompanyUpdateInput {
  const d: Prisma.SupplierCompanyUpdateInput = {};
  if (f.factoryAreaSqft !== undefined) d.factoryAreaSqft = f.factoryAreaSqft;
  if (f.productionLines !== undefined) d.productionLines = f.productionLines;
  if (f.machinery !== undefined) d.machinery = f.machinery;
  if (f.qcProcess !== undefined) d.qcProcess = f.qcProcess;
  if (f.monthlyCapacity !== undefined) {
    d.monthlyCapacity = f.monthlyCapacity.quantity;
    d.capacityUnit = f.monthlyCapacity.unit;
  }
  if (f.employeeRange !== undefined) d.employeeRange = f.employeeRange;
  return d;
}

/**
 * Writes the legal block. registrationNumber is a company column; licence numbers, issuers and expiry dates live on the
 * company's verification documents of that kind (`not_uploaded` until a file is attached through VER-02), so the
 * reviewer compares the same values the supplier typed (BR-VER-17).
 */
export async function writeLegal(tx: DbOrTx, companyId: string, caseId: string | null, legal: LegalInput, userId: string) {
  const docs = await companyDocs(tx, companyId);
  const upsert = async (kind: string, v: { number: string; issuer?: string | null; expiresAt?: string | null }) => {
    const existing = latestOfKind(docs, kind);
    const data = {
      number: v.number,
      issuer: v.issuer ?? null,
      expiresAt: v.expiresAt ? new Date(`${v.expiresAt}T00:00:00Z`) : null,
    };
    if (existing) await tx.document.update({ where: { id: existing.id }, data });
    else
      await tx.document.create({
        data: {
          id: randomUUID(),
          ownerType: "supplier_company",
          ownerId: companyId,
          verificationCaseId: caseId,
          kind: kind as DocRow["kind"],
          status: "not_uploaded",
          uploadedById: userId,
          ...data,
        },
      });
  };
  for (const [field, kind] of Object.entries(LICENCE_KINDS) as [keyof typeof LICENCE_KINDS, string][]) {
    const v = legal[field];
    if (v) await upsert(kind, { number: v.number, issuer: v.issuingAuthority, expiresAt: v.expiresAt });
  }
  if (legal.tinBin !== undefined) await upsert("tin_bin", { number: legal.tinBin });
  if (legal.registrationNumber !== undefined) {
    await tx.supplierCompany.update({ where: { id: companyId }, data: { registrationNo: legal.registrationNumber } });
  }
}

/** Replaces the profile certifications: names on the company (directory filter), details on profile documents. */
async function writeCertifications(tx: DbOrTx, companyId: string, certs: CertificationInput[], userId: string) {
  await tx.document.updateMany({
    where: {
      ownerType: "supplier_company",
      ownerId: companyId,
      kind: "certification",
      deletedAt: null,
      reviewData: { path: ["source"], equals: PROFILE_SOURCE },
    },
    data: { deletedAt: now() },
  });
  for (const c of certs) {
    await tx.document.create({
      data: {
        id: randomUUID(),
        ownerType: "supplier_company",
        ownerId: companyId,
        kind: "certification",
        fileName: c.name,
        number: c.number ?? null,
        issuer: c.issuer ?? null,
        expiresAt: c.expiresAt ? new Date(`${c.expiresAt}T00:00:00Z`) : null,
        fileObjectId: c.uploadId ?? null,
        status: c.uploadId ? "pending_review" : "not_uploaded",
        visibility: "buyers",
        reviewData: { source: PROFILE_SOURCE },
        uploadedById: userId,
      },
    });
  }
  return [...new Set(certs.map((c) => c.name))];
}

async function writeCatalogs(tx: DbOrTx, companyId: string, catalogs: { uploadId: string; title: string }[], userId: string) {
  await tx.document.updateMany({
    where: { ownerType: "supplier_company", ownerId: companyId, kind: "catalog", deletedAt: null },
    data: { deletedAt: now() },
  });
  for (const c of catalogs) {
    await tx.document.create({
      data: {
        id: randomUUID(),
        ownerType: "supplier_company",
        ownerId: companyId,
        kind: "catalog",
        fileName: c.title,
        fileObjectId: c.uploadId,
        status: "approved",
        visibility: "public",
        reviewData: { source: PROFILE_SOURCE },
        uploadedById: userId,
      },
    });
  }
}

export async function writeBank(tx: DbOrTx, companyId: string, input: BankInput, userId: string) {
  await tx.supplierBankAccount.updateMany({
    where: { supplierId: companyId, isPrimary: true, deletedAt: null },
    data: { isPrimary: false, deletedAt: now() },
  });
  return tx.supplierBankAccount.create({
    data: {
      id: randomUUID(),
      supplierId: companyId,
      bankName: input.bankName,
      accountNameEnc: encryptField(input.accountName),
      accountNumberEnc: encryptField(input.accountNumber),
      branchEnc: encryptField(input.branchName),
      swiftRoutingEnc: encryptField(
        JSON.stringify({ swift: input.swiftCode ?? null, routing: input.routingNumber ?? null }),
      ),
      last4: last4Of(input.accountNumber),
      encKeyVersion: BANK_ENC_KEY_VERSION,
      isPrimary: true,
      createdById: userId,
    },
  });
}

const bankAuditView = (b: { bankName: string; last4: string }) => ({ bankName: b.bankName, last4: b.last4 });

// ---- slugs ---------------------------------------------------------------------------------------------------------

function slugify(name: string): string {
  const base = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  return base || "supplier";
}

async function uniqueSlug(tx: DbOrTx, name: string, suffixed = false): Promise<string> {
  const base = slugify(name);
  if (!suffixed && (await tx.supplierCompany.count({ where: { slug: base } })) === 0) return base;
  for (;;) {
    const candidate = `${base}-${randomUUID().slice(0, 6)}`;
    if ((await tx.supplierCompany.count({ where: { slug: candidate } })) === 0) return candidate;
  }
}

// ---- SONB-01 ---------------------------------------------------------------------------------------------------

function supplierWorkspace(company: { publicId: string; name: string }): Workspace {
  const ws = workspacesFor({
    memberships: [{ companyKind: "supplier", companyPublicId: company.publicId, companyName: company.name, role: "owner" }],
    staffRoles: [],
  }).find((w) => w.kind === "supplier");
  if (!ws) throw new Error("workspacesFor returned no supplier workspace for a supplier membership");
  return ws;
}

export async function startSupplierOnboarding(ctx: SessionContext, input: SupplierCompanyBasicsInput, meta: RequestMeta) {
  if (!ctx.user.emailVerified) throw forbidden("email_not_verified", "Verify your email address first.");
  // BR-ACC-05 (proposed, B-29): only while FF_STAFF_NO_COMPANY is on.
  if (ctx.isStaff && ctx.rules.staffNoCompany) {
    throw forbidden("staff_account", "Staff accounts can't create a supplier company.");
  }
  if (ctx.memberships.some((m) => m.companyKind === "supplier")) {
    throw conflict("already_exists", "You already belong to a supplier company.");
  }
  // Two registrations with the same brand name at the same moment can both pick the free slug; the loser's insert
  // hits the unique index (P2002 on slug). Retry with a suffixed slug instead of reporting a false "already belong".
  for (let attempt = 0; ; attempt++) {
    try {
      return await createSupplierCompany(ctx, input, meta, attempt > 0);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        if (attempt < 2 && JSON.stringify(e.meta ?? {}).includes("slug")) continue;
        throw conflict("already_exists", "You already belong to a supplier company.");
      }
      throw e;
    }
  }
}

async function createSupplierCompany(
  ctx: SessionContext,
  input: SupplierCompanyBasicsInput,
  meta: RequestMeta,
  suffixedSlug: boolean,
) {
  const rules = await registrationRules();
  return await db().$transaction(async (tx) => {
      const categoryIds = await assertCategories(tx, input.mainCategoryIds, "mainCategoryIds");
      // BR-ACC-08: a duplicate legal name is a warning, not a block.
      const duplicates = await tx.supplierCompany.count({
        where: { legalName: { equals: input.legalName, mode: "insensitive" }, deletedAt: null },
      });
      const company = await tx.supplierCompany.create({
        data: {
          ...(basicsData({ ...input, mainCategoryIds: categoryIds }) as Prisma.SupplierCompanyCreateInput),
          id: randomUUID(),
          slug: await uniqueSlug(tx, input.brandName ?? input.legalName, suffixedSlug),
          companyType: input.companyType,
          legalName: input.legalName,
          status: "pending",
          verificationLevel: "unverified",
          onboardingStep: 1,
          version: 1,
        } as Prisma.SupplierCompanyCreateInput,
      });
      const membership = await tx.membership.create({
        data: { id: randomUUID(), userId: ctx.user.id, companyKind: "supplier", supplierCompanyId: company.id, role: "owner" },
      });
      const vcase = await tx.verificationCase.create({
        data: { id: randomUUID(), supplierId: company.id, levelRequested: "verified", status: "not_started" },
      });
      const workspace = supplierWorkspace({ publicId: company.publicId, name: company.brandName ?? company.legalName });
      await tx.session.update({ where: { id: ctx.session.id }, data: { activeWorkspace: workspace.key } });

      const actor = { id: ctx.user.id, role: "supplier:owner" };
      await audit(tx, {
        actor,
        action: "supplier_company.created",
        entityType: "SupplierCompany",
        entityId: company.id,
        entityPublicId: company.publicId,
        after: { legalName: company.legalName, companyType: company.companyType, status: company.status },
        meta,
      });
      await audit(tx, {
        actor,
        action: "membership.created",
        entityType: "Membership",
        entityId: membership.id,
        entityPublicId: company.publicId,
        after: { userId: ctx.user.id, companyKind: "supplier", role: "owner" },
        meta,
      });
      await audit(tx, {
        actor,
        action: "verification_case.created",
        entityType: "VerificationCase",
        entityId: vcase.id,
        entityPublicId: vcase.publicId,
        after: { status: "not_started", supplierId: company.publicId },
        meta,
      });
      const view = await companyView(tx, company.id, true);
      return onboardingDto(tx, view, rules, {
        warnings: duplicates > 0 ? [{ code: "duplicate_legal_name", message: "Another supplier uses this legal name." }] : [],
      });
    });
}

// ---- SONB-02 / SONB-03 / SONB-04 ---------------------------------------------------------------------------------

export async function getSupplierOnboarding(ctx: SessionContext) {
  const m = supplierMembership(ctx);
  return onboardingDto(db(), await companyView(db(), m.companyId, holds(ctx, m, "supplier.bank.manage")), await registrationRules());
}

function assertInOnboarding(c: CompanyRow, attemptedAction: string) {
  if (c.onboardingCompletedAt) {
    throw conflict("invalid_state_transition", "Registration is already complete. Edit the company profile instead.", {
      currentStatus: "completed",
      attemptedAction,
    });
  }
}

export async function saveSupplierOnboardingStep(ctx: SessionContext, input: SupplierOnboardingStepInput, meta: RequestMeta) {
  const m = supplierMembership(ctx);
  const actor = actorOf(ctx, "supplier");
  const rules = await registrationRules();
  return db().$transaction(async (tx) => {
    const c = await tx.supplierCompany.findFirst({ where: { id: m.companyId, deletedAt: null } });
    if (!c) throw notFound("Supplier company");
    assertInOnboarding(c, `save_${input.step}`);
    const stepNo = ONBOARDING_STEPS.indexOf(input.step) + 1;
    if (stepNo > c.onboardingStep + 1) {
      throw validationFailed([{ path: "step", code: "step_out_of_order", message: "Complete the earlier steps first." }]);
    }
    const vcase = await latestCase(tx, c.id);
    let data: Prisma.SupplierCompanyUpdateInput = {};
    let bankSaved: { bankName: string; last4: string } | null = null;
    // Review M1 NF-2: a company verified before finishing registration (ASUP-05) still completes its steps. Its legal
    // changes are held for re-review exactly as in the profile (BR-VER-08): the live values stay, the step advances.
    const held: Record<string, { from: unknown; to: unknown }> = {};

    if (input.step === "company") {
      const categoryIds = await assertCategories(tx, input.data.mainCategoryIds, "data.mainCategoryIds");
      if (input.data.legalName !== c.legalName && legalLocked(vcase)) {
        throw conflict("locked", "Legal details are locked while verification is in review.", { fields: ["legalName"] });
      }
      data = basicsData({ ...input.data, mainCategoryIds: categoryIds });
      if (input.data.legalName !== c.legalName && (await everVerified(tx, c))) {
        held.legalName = { from: c.legalName, to: input.data.legalName };
        delete data.legalName;
      }
    } else if (input.step === "legal_bank") {
      const before = legalDto(c, await companyDocs(tx, c.id)) as Record<string, unknown>;
      for (const [k, v] of Object.entries(input.data.legal)) {
        if (stableJson(before[k] ?? null) !== stableJson(v ?? null)) held[`legal.${k}`] = { from: before[k] ?? null, to: v };
      }
      // Review M1 NF-8: while a (re-)review locks the case only actual legal changes are refused; unchanged legal
      // values, the bank details and the step's progress still save so the registration can complete.
      if (legalLocked(vcase)) {
        if (Object.keys(held).length) {
          throw conflict("locked", "Legal details are locked while verification is in review.", { fields: Object.keys(held) });
        }
      } else if (!Object.keys(held).length || !(await everVerified(tx, c))) {
        for (const k of Object.keys(held)) delete held[k];
        await writeLegal(tx, c.id, vcase?.id ?? null, input.data.legal, ctx.user.id);
      }
      if (input.data.bankAccount) {
        if (!holds(ctx, m, "supplier.bank.manage")) throw forbidden("missing_permission");
        bankSaved = await writeBank(tx, c.id, input.data.bankAccount, ctx.user.id);
      }
    } else {
      data = factoryData(input.data.factory);
      if (input.data.certifications) {
        await assertUploads(tx, ctx, c.id, "certifications", input.data.certifications.flatMap((x) => (x.uploadId ? [x.uploadId] : [])));
        data.certifications = await writeCertifications(tx, c.id, input.data.certifications, ctx.user.id);
        await syncAttachments(tx, c.id, ["certification"], input.data.certifications.flatMap((x) => (x.uploadId ? [x.uploadId] : [])));
      }
    }

    await versionedUpdate({
      what: "registration",
      expected: input.version,
      update: () =>
        tx.supplierCompany.updateMany({
          where: { id: c.id, version: input.version },
          data: { ...(data as Prisma.SupplierCompanyUpdateManyMutationInput), onboardingStep: Math.max(c.onboardingStep, stepNo), ...bumpVersion },
        }),
      current: async () => (await tx.supplierCompany.findUnique({ where: { id: c.id }, select: { version: true } }))?.version ?? null,
    });
    await audit(tx, {
      actor,
      action: "supplier_company.onboarding_step_saved",
      entityType: "SupplierCompany",
      entityId: c.id,
      entityPublicId: c.publicId,
      before: { onboardingStep: c.onboardingStep, version: c.version },
      after: { step: input.step, onboardingStep: Math.max(c.onboardingStep, stepNo), version: input.version + 1 },
      meta,
    });
    if (bankSaved) {
      await audit(tx, {
        actor,
        action: "supplier_bank_account.updated",
        entityType: "SupplierBankAccount",
        entityPublicId: c.publicId,
        after: bankAuditView(bankSaved),
        meta,
      });
    }
    if (Object.keys(held).length) {
      await audit(tx, {
        actor,
        action: "supplier_company.legal_updated",
        entityType: "SupplierCompany",
        entityId: c.id,
        entityPublicId: c.publicId,
        before: Object.fromEntries(Object.entries(held).map(([k, v]) => [k, v.from])),
        after: Object.fromEntries(Object.entries(held).map(([k, v]) => [k, v.to])),
        metadata: { heldForReview: true, step: input.step },
        meta,
      });
      await openReReview(tx, c, vcase, held, actor, m.companyName, meta, input.version + 1);
    }
    // Review M1 NF-8: the fields this save sent to re-verification (the response carries the live values).
    return onboardingDto(tx, await companyView(tx, c.id, holds(ctx, m, "supplier.bank.manage")), rules, {
      heldForReview: Object.keys(held),
    });
  });
}

export async function completeSupplierOnboarding(ctx: SessionContext, meta: RequestMeta) {
  const m = supplierMembership(ctx);
  const actor = actorOf(ctx, "supplier");
  const rules = await registrationRules();
  return db().$transaction(async (tx) => {
    const c = await tx.supplierCompany.findFirst({ where: { id: m.companyId, deletedAt: null } });
    if (!c) throw notFound("Supplier company");
    if (c.onboardingCompletedAt) {
      throw conflict("invalid_state_transition", "Registration is already complete.", {
        currentStatus: "completed",
        attemptedAction: "complete",
      });
    }
    const missing = (["company", "legal_bank"] as const).filter((s) => !completedSteps(c).includes(s));
    if (missing.length) {
      throw validationFailed(
        missing.map((s) => ({ path: "step", code: "step_incomplete", message: `Complete the ${s.replace("_", " & ")} step first.` })),
        "Complete the required registration steps first.",
      );
    }
    // BR-PRD-14 / B-39 (FF_PRODUCT_LIFECYCLE_EXT, approved D-31): registration needs at least 4 factory photos (WF-033).
    if (rules.minFactoryPhotos > 0) {
      const uploaded = await factoryPhotoCount(tx, c.id);
      if (uploaded < rules.minFactoryPhotos) {
        throw validationFailed(
          [
            {
              path: "documents.factory_evidence",
              code: "factory_photos_minimum",
              message: `Upload at least ${rules.minFactoryPhotos} factory photos (${uploaded} uploaded).`,
            },
          ],
          `Upload at least ${rules.minFactoryPhotos} factory photos before finishing registration.`,
        );
      }
    }
    const at = now();
    // Conditional on "still in onboarding" so two concurrent completions cannot both succeed.
    const r = await tx.supplierCompany.updateMany({
      where: { id: c.id, onboardingCompletedAt: null },
      data: { onboardingCompletedAt: at, ...bumpVersion },
    });
    if (r.count !== 1) {
      throw conflict("invalid_state_transition", "Registration is already complete.", { currentStatus: "completed", attemptedAction: "complete" });
    }
    await tx.supplierConsent.createMany({
      skipDuplicates: true,
      data: (["supplier_agreement", "prohibited_items", "data_processing"] as const).map((kind) => ({
        id: randomUUID(),
        supplierId: c.id,
        kind,
        policyVersion: SUPPLIER_TERMS_POLICY_VERSION,
        acceptedById: ctx.user.id,
        acceptedAt: at,
        ip: meta.ip,
        userAgent: meta.userAgent,
      })),
    });
    await audit(tx, {
      actor,
      action: "supplier_company.onboarding_completed",
      entityType: "SupplierCompany",
      entityId: c.id,
      entityPublicId: c.publicId,
      after: {
        completedAt: at.toISOString(),
        consents: ["supplier_agreement", "prohibited_items", "data_processing"],
        policyVersion: SUPPLIER_TERMS_POLICY_VERSION,
      },
      meta,
    });
    return onboardingDto(tx, await companyView(tx, c.id, holds(ctx, m, "supplier.bank.manage")), rules);
  });
}

// ---- SUP-01 / SUP-02 ---------------------------------------------------------------------------------------------

export async function getSupplierCompany(ctx: SessionContext) {
  const m = supplierMembership(ctx);
  return (await companyView(db(), m.companyId, holds(ctx, m, "supplier.bank.manage"))).dto;
}

type LegalSnapshot = { legalName: string; legal: ReturnType<typeof legalDto> };

export async function updateSupplierCompany(ctx: SessionContext, input: SupplierCompanyUpdateInput, meta: RequestMeta) {
  await assertSuspendedSupplierMayWrite(ctx, "company_profile"); // BR-SUP-06 (FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS)
  const m = supplierMembership(ctx);
  const legalFields = SUPPLIER_LEGAL_FIELDS.filter((f) => input[f] !== undefined);
  if (legalFields.length && !holds(ctx, m, "supplier.company.legal.manage")) {
    throw new ApiError("FORBIDDEN", "Only the company Owner can change legal details.", {
      reason: "missing_permission",
      fields: legalFields,
    });
  }
  const actor = actorOf(ctx, "supplier");
  return db().$transaction(async (tx) => {
    const c = await tx.supplierCompany.findFirst({ where: { id: m.companyId, deletedAt: null } });
    if (!c) throw notFound("Supplier company");
    const vcase = await latestCase(tx, c.id);
    const docsBefore = await companyDocs(tx, c.id);
    const legalBefore: LegalSnapshot = { legalName: c.legalName, legal: legalDto(c, docsBefore) };

    // Which legal fields actually change (sending the same value is not a change).
    const changed: Record<string, { from: unknown; to: unknown }> = {};
    if (input.legalName !== undefined && input.legalName !== c.legalName) {
      changed.legalName = { from: c.legalName, to: input.legalName };
    }
    if (input.legal !== undefined) {
      for (const [k, v] of Object.entries(input.legal)) {
        const before = (legalBefore.legal as Record<string, unknown>)[k];
        if (JSON.stringify(before ?? null) !== JSON.stringify(v ?? null)) changed[`legal.${k}`] = { from: before ?? null, to: v };
      }
    }
    const legalChanged = Object.keys(changed).length > 0;
    if (legalChanged && legalLocked(vcase)) {
      throw conflict("locked", "Legal details are locked while verification is in review.", {
        fields: Object.keys(changed),
      });
    }
    // BR-VER-08 (review M1 R1): once the company has been verified, legal changes are held for re-review and the live
    // profile keeps the approved values. Decided on the company state (current level or any approved case), not on
    // the latest case alone: a rejected re-review or an ASUP-05 manual level must not open a bypass.
    const holdForReview = legalChanged && (await everVerified(tx, c));

    if (input.mainCategoryIds) input.mainCategoryIds = await assertCategories(tx, input.mainCategoryIds, "mainCategoryIds");
    if (input.logoUploadId) await assertUploads(tx, ctx, c.id, "logoUploadId", [input.logoUploadId]);
    if (input.coverUploadId) await assertUploads(tx, ctx, c.id, "coverUploadId", [input.coverUploadId]);
    if (input.photos) await assertUploads(tx, ctx, c.id, "photos", input.photos.map((p) => p.uploadId));
    if (input.catalogs) await assertUploads(tx, ctx, c.id, "catalogs", input.catalogs.map((p) => p.uploadId));
    const certUploads = input.certifications?.flatMap((x) => (x.uploadId ? [x.uploadId] : [])) ?? [];
    if (input.certifications) await assertUploads(tx, ctx, c.id, "certifications", certUploads);

    const { legalName, legal, factory, about, logoUploadId, coverUploadId, photos, certifications, catalogs, contactVisibility, version, ...basics } = input;
    const data: Prisma.SupplierCompanyUpdateManyMutationInput = {
      ...(basicsData(basics) as Prisma.SupplierCompanyUpdateManyMutationInput),
      ...(factory ? (factoryData(factory) as Prisma.SupplierCompanyUpdateManyMutationInput) : {}),
    };
    if (!holdForReview && legalName !== undefined) data.legalName = legalName;
    if (about !== undefined) data.about = about === null ? null : sanitizeRichText(about) || null;
    if (contactVisibility !== undefined) data.contactVisibility = contactVisibility;
    if (logoUploadId !== undefined) data.logoUrl = logoUploadId ? `${FILE_ROUTE}${logoUploadId}` : null;
    if (coverUploadId !== undefined) data.coverUrl = coverUploadId ? `${FILE_ROUTE}${coverUploadId}` : null;
    if (photos !== undefined) {
      const seen = new Set<string>();
      const unique = photos.filter((p) => !seen.has(p.uploadId) && !!seen.add(p.uploadId));
      data.photoUrls = unique.map((p) => `${FILE_ROUTE}${p.uploadId}`);
      data.photoDetails = unique.map((p) => compact({ uploadId: p.uploadId, caption: p.caption, kind: p.kind })) as Prisma.InputJsonValue;
    }
    if (certifications !== undefined) data.certifications = await writeCertifications(tx, c.id, certifications, ctx.user.id);
    if (catalogs !== undefined) await writeCatalogs(tx, c.id, catalogs, ctx.user.id);
    if (legal !== undefined && !holdForReview && legalChanged) await writeLegal(tx, c.id, vcase?.id ?? null, legal, ctx.user.id);

    await versionedUpdate({
      what: "company profile",
      expected: version,
      update: () => tx.supplierCompany.updateMany({ where: { id: c.id, version }, data: { ...data, ...bumpVersion } }),
      current: async () => (await tx.supplierCompany.findUnique({ where: { id: c.id }, select: { version: true } }))?.version ?? null,
    });

    // Public assets are served only while attached (UPL-09); keep the attachment set equal to what the profile uses.
    const after = await tx.supplierCompany.findUniqueOrThrow({ where: { id: c.id } });
    const imageIds = [after.logoUrl, after.coverUrl, ...after.photoUrls].flatMap((p) => {
      const id = p ? uploadIdOf(p) : null;
      return id ? [id] : [];
    });
    if (logoUploadId !== undefined) await syncAttachments(tx, c.id, ["company_logo"], imageIds);
    if (coverUploadId !== undefined) await syncAttachments(tx, c.id, ["company_cover"], imageIds);
    if (photos !== undefined) await syncAttachments(tx, c.id, ["company_photo"], imageIds);
    if (catalogs !== undefined) await syncAttachments(tx, c.id, ["company_catalog"], catalogs.map((x) => x.uploadId));
    if (certifications !== undefined) await syncAttachments(tx, c.id, ["certification"], certUploads);

    const nonLegal = Object.keys(input).filter((k) => k !== "version" && !(SUPPLIER_LEGAL_FIELDS as readonly string[]).includes(k));
    if (nonLegal.length) {
      await audit(tx, {
        actor,
        action: "supplier_company.updated",
        entityType: "SupplierCompany",
        entityId: c.id,
        entityPublicId: c.publicId,
        before: { version: c.version },
        after: { fields: nonLegal, version: version + 1 },
        meta,
      });
    }
    if (legalChanged) {
      await audit(tx, {
        actor,
        action: "supplier_company.legal_updated",
        entityType: "SupplierCompany",
        entityId: c.id,
        entityPublicId: c.publicId,
        before: Object.fromEntries(Object.entries(changed).map(([k, v]) => [k, v.from])),
        after: Object.fromEntries(Object.entries(changed).map(([k, v]) => [k, v.to])),
        metadata: { heldForReview: holdForReview },
        meta,
      });
    }
    if (holdForReview) await openReReview(tx, c, vcase, changed, actor, m.companyName, meta, version + 1);
    return (await companyView(tx, c.id, holds(ctx, m, "supplier.bank.manage"))).dto;
  });
}

/** True once the company has been verified: a level above Unverified, or any approved verification case (BR-VER-08). */
async function everVerified(tx: DbOrTx, c: CompanyRow): Promise<boolean> {
  if (c.verificationLevel !== "unverified") return true;
  return (await tx.verificationCase.count({ where: { supplierId: c.id, OR: [{ status: "approved" }, { levelGranted: { not: null } }] } })) > 0;
}

/**
 * BR-VER-08 re-review (review M1 R1, S2): sends only the changed legal fields to review and keeps the level (BR-VER-09).
 * - latest case Approved → reopened (approved → in_review);
 * - latest case Not Started (e.g. level set by ASUP-05) → that case, for the current level (not_started → in_review);
 * - latest case Rejected, or none → a new case for the current level (not_started → in_review).
 * The case re-enters the queue unassigned with `submittedAt` = now (queue age counts from the re-review), and the
 * Verification team is notified (BR-NOT-10).
 */
async function openReReview(
  tx: Prisma.TransactionClient,
  c: CompanyRow,
  latest: CaseRow | null,
  changed: Record<string, { from: unknown; to: unknown }>,
  actor: ReturnType<typeof actorOf>,
  companyName: string,
  meta: RequestMeta,
  currentVersion: number,
): Promise<void> {
  const at = now();
  const currentLevel = c.verificationLevel === "unverified" ? (latest?.levelGranted ?? latest?.levelRequested ?? "verified") : c.verificationLevel;
  let vcase = latest;
  if (!vcase || vcase.status === "rejected") {
    const created = await tx.verificationCase.create({
      data: { id: randomUUID(), supplierId: c.id, levelRequested: currentLevel, status: "not_started", createdAt: at },
    });
    await audit(tx, {
      actor,
      action: "verification_case.created",
      entityType: "VerificationCase",
      entityId: created.id,
      entityPublicId: created.publicId,
      after: { status: "not_started", supplierId: c.publicId, previousCaseId: latest?.id ?? null, reason: "legal_field_changed" },
      meta,
    });
    vcase = created;
  }
  const from = vcase.status;
  if (from !== "approved" && from !== "not_started") {
    // Only reachable if the case moved meanwhile (the lock check ran first): same 409 the machine gives.
    throw conflict("locked", "Legal details are locked while verification is in review.", { fields: Object.keys(changed) });
  }
  await transition(tx, {
    entity: "verification_case",
    entityId: vcase.id,
    entityPublicId: vcase.publicId,
    from,
    to: "in_review",
    action: "legal_field_changed",
    actor,
    before: { assigneeUserId: vcase.assignedToId },
    after: { fields: Object.keys(changed), levelKept: c.verificationLevel, assigneeUserId: null, reReviewAt: at.toISOString() },
    meta,
  });
  const pending = { ...((vcase.pendingChanges as Record<string, unknown> | null) ?? {}), ...changed };
  const r = await tx.verificationCase.updateMany({
    where: { id: vcase.id, status: from },
    data: {
      status: "in_review",
      pendingChanges: pending as Prisma.InputJsonValue,
      assignedToId: null,
      submittedAt: at,
      // Review M1 NF-5: the re-review is for the level the company holds now (ASUP-05 may have changed it since).
      levelRequested: currentLevel,
    },
  });
  if (r.count !== 1) throw conflict("stale_version", "Verification changed meanwhile. Reload to see the changes.", { currentVersion });
  await notifyStaff(
    tx,
    { roles: ["verification"] },
    {
      type: "verification.case_reopened",
      // Security review M2 L-2: public ID in the title; the company's own name only in the body, quoted.
      title: `${c.publicId} changed legal details`,
      body: `Supplier: ${quotedUserText(companyName)}\nRe-review: ${Object.keys(changed).join(", ")}.`,
      link: `/admin/verification/${vcase.id}`,
      data: { caseId: vcase.id, supplierId: c.publicId, fields: Object.keys(changed) },
    },
  );
}

// ---- SUP-03 / SUP-04 ---------------------------------------------------------------------------------------------

export async function getSupplierBankAccount(ctx: SessionContext, meta: RequestMeta) {
  const m = supplierMembership(ctx);
  const bank = await primaryBank(db(), m.companyId);
  await audit(db(), {
    actor: actorOf(ctx, "supplier"),
    action: "supplier_bank_account.accessed",
    entityType: "SupplierBankAccount",
    entityId: bank?.id ?? null,
    entityPublicId: m.companyPublicId,
    metadata: { found: !!bank },
    meta,
  });
  return bank ? bankAccountDto(bank) : null;
}

/**
 * Step-up re-authentication for SUP-04 (security review S-04): the caller's current password, checked against their
 * Better Auth credential account with Better Auth's own hash (the same check AUTH-12 change-password makes). A
 * missing credential account (no password set) also fails. The password is never logged or audited.
 */
async function assertCurrentPassword(ctx: SessionContext, m: MembershipInfo, password: string, meta: RequestMeta) {
  const cred = await db().account.findFirst({
    where: { userId: ctx.user.id, providerId: "credential" },
    select: { password: true },
  });
  const ok = !!cred?.password && (await verifyPassword({ hash: cred.password, password }).catch(() => false));
  if (ok) return;
  await audit(db(), {
    actor: actorOf(ctx, "supplier"),
    action: "supplier_bank_account.reauth_failed",
    entityType: "SupplierBankAccount",
    entityId: null,
    entityPublicId: m.companyPublicId,
    meta,
  });
  throw forbidden("reauthentication_failed", "Your current password is not correct. Enter it again to change the payout account.");
}

export async function putSupplierBankAccount(ctx: SessionContext, body: BankAccountUpdateInput, meta: RequestMeta) {
  const m = supplierMembership(ctx);
  const { currentPassword, ...input } = body;
  await assertCurrentPassword(ctx, m, currentPassword, meta);
  // BR-FIN-22 (proposed, B-58; CTO D16): Owner + Finance alert on a replaced payout account, FF_BANK_CHANGE_ALERTS only.
  const flags = await getFlags();
  let alertEmails: PendingNotificationEmail[] = [];
  const dto = await db().$transaction(async (tx) => {
    const before = await primaryBank(tx, m.companyId);
    const b = await writeBank(tx, m.companyId, input, ctx.user.id);
    alertEmails = await queueBankChangedAlert(tx, flags, { supplierId: m.companyId, newLast4: b.last4, previousLast4: before?.last4?.trim() || null, replaced: before !== null });
    await audit(tx, {
      actor: actorOf(ctx, "supplier"),
      action: "supplier_bank_account.updated",
      entityType: "SupplierBankAccount",
      entityId: b.id,
      entityPublicId: m.companyPublicId,
      before: before ? bankAuditView(before) : null,
      after: bankAuditView(b),
      meta,
    });
    return bankAccountDto(b);
  });
  await sendBankChangedEmails(alertEmails);
  return dto;
}

// ---- SUP-05 ------------------------------------------------------------------------------------------------------

const OPEN_ORDER = ["pending_supplier_acceptance", "accepted", "processing", "ready_for_shipment", "shipped", "in_transit", "delivered", "on_hold"] as const;

export async function getSupplierDashboard(ctx: SessionContext) {
  const m = supplierMembership(ctx);
  const sid = m.companyId;
  const tx = db();
  const c = await tx.supplierCompany.findFirst({ where: { id: sid, deletedAt: null } });
  if (!c) throw notFound("Supplier company");
  const vcase = await latestCase(tx, sid);
  const target: VerificationLevelValue =
    c.verificationLevel === "unverified" ? ((vcase?.levelRequested as VerificationLevelValue) ?? "verified") : (c.verificationLevel as VerificationLevelValue);
  const required = requiredDocumentKinds(target === "unverified" ? "verified" : target);
  const docs = await tx.document.findMany({
    where: { ownerType: "supplier_company", ownerId: sid, deletedAt: null, kind: { in: [...required] } },
    select: { kind: true, status: true, fileObjectId: true, expiresAt: true },
  });
  const provided = new Set(
    docs
      .filter((d) => d.fileObjectId && (PROVIDED_DOCUMENT_STATUSES as readonly string[]).includes(d.status))
      .map((d) => d.kind as string),
  );
  const missingItems = required.filter((k) => !provided.has(k));
  const progressPercent = required.length ? Math.round(((required.length - missingItems.length) / required.length) * 100) : 100;

  const financeVisible = holds(ctx, m, "supplier.finance.view");
  const [productsApproved, productsTotal, pendingApprovals, newInquiries, openMatchingRfqs, submittedQuotations, activeOrders, shipmentsNeedingUpdate, clearance] =
    await Promise.all([
      tx.product.count({ where: { supplierId: sid, deletedAt: null, status: "approved" } }),
      tx.product.count({ where: { supplierId: sid, deletedAt: null } }),
      tx.product.count({ where: { supplierId: sid, deletedAt: null, status: "pending_review" } }),
      tx.inquiry.count({ where: { supplierId: sid, status: { in: ["sent", "awaiting_supplier"] } } }),
      // UX-4 (M3 UX review): what the WF-046 feed lists under "Matched to My Categories" (SRFQ-01 rules, one place).
      countMatchingFeedRfqs(ctx, sid),
      tx.quotation.count({ where: { supplierId: sid, status: { in: ["submitted", "revised"] } } }),
      tx.order.count({ where: { supplierId: sid, status: { in: [...OPEN_ORDER] } } }),
      tx.shipment.count({ where: { order: { supplierId: sid }, status: { not: "delivered" } } }),
      financeVisible
        ? tx.payment.aggregate({ where: { order: { supplierId: sid }, status: "pending_clearance", currency: "USD" }, _sum: { amountMinor: true } })
        : Promise.resolve(null),
    ]);

  const todos: { type: string; label: string; link: string; priority: number; dueAt: string | null }[] = [];
  if (!c.onboardingCompletedAt) todos.push({ type: "onboarding", label: "Finish your registration", link: "/onboarding/supplier", priority: 1, dueAt: null });
  if (vcase?.status === "info_requested") todos.push({ type: "verification_info_requested", label: "Verification needs more information", link: "/supplier/verification", priority: 1, dueAt: null });
  // Review M1 NF-6 / UX-9: required documents still missing are always a task, also while the case is under review.
  if (missingItems.length) {
    todos.push({
      type: "verification_documents",
      label: `Provide ${missingItems.length} required verification ${missingItems.length === 1 ? "document" : "documents"}`,
      link: "/supplier/verification",
      priority: 2,
      dueAt: null,
    });
  }
  // A provided required document that is past or near its expiry date (BR-VER-10 warning window) is a task too, with
  // the expiry date as its due date. A kind with another current file needs nothing.
  const today = new Date(`${now().toISOString().slice(0, 10)}T00:00:00Z`);
  const warnUntil = new Date(today.getTime() + VERIFICATION_EXPIRY_WARNING_DAYS * 86_400_000);
  for (const kind of required) {
    if (!provided.has(kind)) continue;
    const mine = docs.filter((d) => d.kind === kind && d.fileObjectId && (PROVIDED_DOCUMENT_STATUSES as readonly string[]).includes(d.status));
    if (mine.some((d) => !d.expiresAt || d.expiresAt > warnUntil)) continue;
    const latest = mine.reduce((a, b) => (a.expiresAt! >= b.expiresAt! ? a : b));
    const label = DOCUMENT_KIND_LABELS[kind] ?? kind;
    const expired = latest.expiresAt! < today;
    todos.push({
      type: expired ? "verification_document_expired" : "verification_document_expiring",
      label: expired ? `Replace your expired ${label}` : `Renew your ${label}`,
      link: "/supplier/verification",
      priority: expired ? 1 : 2,
      dueAt: latest.expiresAt!.toISOString(),
    });
  }
  if (newInquiries) todos.push({ type: "inquiries", label: `Reply to ${newInquiries} new inquir${newInquiries === 1 ? "y" : "ies"}`, link: "/supplier/inquiries", priority: 2, dueAt: null });
  if (productsTotal === 0) todos.push({ type: "first_product", label: "Add your first product", link: "/supplier/products/new", priority: 3, dueAt: null });

  const activity = await tx.auditLog.findMany({
    where: { OR: [{ entityPublicId: c.publicId }, { entityId: c.id }, ...(vcase ? [{ entityId: vcase.id }] : [])] },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 20,
  });
  const actorIds = [...new Set(activity.flatMap((a) => (a.actorId ? [a.actorId] : [])))];
  const actors = new Map(
    (await tx.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]),
  );
  return {
    verification: {
      level: c.verificationLevel,
      caseStatus: vcase?.status ?? "not_started",
      progressPercent,
      missingItems,
    },
    kpis: {
      productsApproved,
      productsTotal,
      pendingApprovals,
      newInquiries,
      openMatchingRfqs,
      submittedQuotations,
      activeOrders,
      shipmentsNeedingUpdate,
      pendingClearance: financeVisible
        ? { amountMinor: Number(clearance?._sum.amountMinor ?? 0n), currency: "USD" }
        : { masked: true as const, currency: "USD" },
    },
    todos: todos.sort((a, b) => a.priority - b.priority),
    recentActivity: activity.map((a) => {
      const role = a.actorRole ?? null;
      const kind = !a.actorId ? "system" : role?.startsWith("staff") ? "staff" : "user";
      return {
        id: a.id,
        at: a.createdAt.toISOString(),
        // Staff names are not shown to suppliers; the role label is enough.
        actor: { id: kind === "user" ? a.actorId : null, name: kind === "user" ? (actors.get(a.actorId!) ?? "User") : kind === "staff" ? "Tenzen team" : "System", kind, role },
        action: a.action,
        entityType: a.entityType,
        entityId: a.entityPublicId ?? a.entityId ?? "",
        before: null,
        after: null,
        reason: null,
      };
    }),
  };
}
