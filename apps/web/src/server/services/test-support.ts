// TSUP-01..05 (T1-01) and TSUP-07/08 + the TSUP-03/04 trade extensions (T6-04, ADR-012): NON-PRODUCTION harness for remote Playwright runs against staging. Not a product feature.
// Guard (testSupportAllowed): APP_ENV test or staging, never a Vercel production deployment, TEST_SUPPORT_SECRET set
// (32+ characters) and the X-Test-Support-Secret header equal to it (constant-time compare). Anything else, including
// a wrong secret, answers 404 so the surface cannot be discovered. Only `@example.test` addresses (the reserved
// fixture domain, RFC 2606) are ever read or written; every call writes an audit row.
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { symmetricEncrypt } from "better-auth/crypto";
import sharp from "sharp";
import { Prisma } from "@tenzen/db";
import {
  STAFF_ROLES,
  TEST_PRODUCT_FIXTURES,
  TEST_FIXTURE_EMAIL_DOMAIN,
  TEST_FIXTURE_NAMESPACE_RE,
  TEST_SUPPORT_AGE_COLUMNS,
  TEST_SUPPORT_AGE_DATE_COLUMNS,
  TEST_SUPPORT_AGE_MAX_HOURS,
  TEST_SUPPORT_SECRET_HEADER,
  TEST_TRADE_BANK_LAST4,
  TEST_TRADE_FIXTURES,
  isTestFixtureEmail,
  productImageDimensionIssue,
  roleLabel,
  type StaffRole,
  type TEST_FIXTURE_KINDS,
  type TEST_FIXTURES,
  type TestSupportAgeEntity,
  type TestSupportAgeRequest,
} from "@tenzen/shared";
import { getEnv } from "@/env";
import { audit, type RequestMeta } from "../audit";
import { getAuth } from "../auth";
import { loadVisibility, publicCategoryWhere } from "../catalog/visibility";
import { now } from "../clock";
import { db } from "../db";
import { conflict, notFound, validationFailed, type ErrorDetails } from "../http/errors";
import { hashPassword } from "../password";
import { driverByName, selectStorage, type DriverName, type StorageDriver, type StoredObjectRef } from "../storage";
import { hasRenditions, removeRenditions, renderRenditions, renditionRef, storeRenditions, type Rendition } from "../images/renditions";
import { writeBank } from "./supplier-company";
import {
  RowSets,
  addCascadeClosure,
  deleteRows,
  firstOutsideReference,
  foreignKeys,
  ident,
  namespaceScope,
  ownedDocumentWhere,
  ownedOrderWhere,
  ownedQuotationWhere,
  type NamespaceScope,
} from "./test-support-namespace";

const TEST_ACTOR = { id: null, role: "test-support" } as const;
export const MIN_TEST_SUPPORT_SECRET_LENGTH = 32;

/** The whole guard; false → the route answers 404 NOT_FOUND. */
export function testSupportAllowed(
  headers: Headers,
  env: { APP_ENV: string; TEST_SUPPORT_SECRET?: string | undefined } = getEnv(),
  vercelEnv: string | undefined = process.env.VERCEL_ENV,
): boolean {
  if (env.APP_ENV !== "test" && env.APP_ENV !== "staging") return false;
  if (vercelEnv === "production") return false;
  const secret = env.TEST_SUPPORT_SECRET;
  if (!secret || secret.length < MIN_TEST_SUPPORT_SECRET_LENGTH) return false;
  const given = headers.get(TEST_SUPPORT_SECRET_HEADER) ?? "";
  // Compare fixed-length digests so neither the length nor the content of the secret leaks through timing.
  const a = createHash("sha256").update(given, "utf8").digest();
  const b = createHash("sha256").update(secret, "utf8").digest();
  return given.length > 0 && timingSafeEqual(a, b);
}

/** Security M-4: only fixture-shaped addresses (`<role>.ns-…@example.test`), never a seed account. */
const isFixtureEmail = (email: string) => isTestFixtureEmail(email);



// ---- TSUP-01 / TSUP-02 -------------------------------------------------------------------------------------------

/** Contract examples use dashed names; the outbox stores the template ids of server/email/templates.ts. */
const TEMPLATE_ALIASES: Record<string, string> = {
  "email-otp": "verification_otp",
  "team-invitation": "invitation",
  "staff-invitation": "invitation",
  "password-reset": "password_reset",
  "account-locked": "account_locked",
};

/** On staging the Resend driver may redirect mail to the sandbox inbox; the original recipient is in the banner. */
function outboxFor(email: string): Prisma.EmailOutboxWhereInput {
  return { OR: [{ toEmail: email }, { text: { startsWith: `[Staging sandbox] Original recipient: ${email}\n` } }] };
}

const LINK_RE = /https?:\/\/[^\s"'<>]+/g;

export async function latestEmail(q: { email: string; template?: string; since?: string }, meta: RequestMeta) {
  const email = q.email.toLowerCase();
  if (!isFixtureEmail(email)) throw notFound("Email");
  const template = q.template ? (TEMPLATE_ALIASES[q.template] ?? q.template) : undefined;
  const row = await db().emailOutbox.findFirst({
    where: {
      AND: [outboxFor(email), ...(template ? [{ template }] : []), ...(q.since ? [{ createdAt: { gt: new Date(q.since) } }] : [])],
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  if (!row) throw notFound("Email");
  await audit(db(), {
    actor: TEST_ACTOR,
    action: "test_support.outbox_read",
    entityType: "EmailOutbox",
    entityId: row.id,
    metadata: { email, template: row.template },
    meta,
  });
  return {
    id: row.id,
    to: email,
    subject: row.subject,
    template: row.template,
    text: row.text,
    html: row.html,
    status: row.status === "sent" ? "sent" : row.status === "failed" ? "failed" : "queued",
    links: [...new Set(row.text.match(LINK_RE) ?? [])],
    createdAt: row.createdAt.toISOString(),
  };
}

const OTP_TEMPLATE: Record<string, string | undefined> = {
  // Only e-mail verification codes are sent in V1 (auth.ts sendVerificationOTP); the other purposes never have a code.
  "email-verification": "verification_otp",
};

export async function latestOtp(q: { email: string; purpose: "email-verification" | "sign-in" | "forget-password" }, meta: RequestMeta) {
  const email = q.email.toLowerCase();
  const template = OTP_TEMPLATE[q.purpose];
  if (!isFixtureEmail(email) || !template) throw notFound("Code");
  const row = await db().emailOutbox.findFirst({ where: { AND: [outboxFor(email), { template }] }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
  const otp = row ? /\b(\d{6})\b/.exec(row.text)?.[1] : undefined;
  if (!row || !otp) throw notFound("Code");
  const pending = await db().verification.findFirst({
    where: { identifier: `${q.purpose}-otp-${email}` },
    orderBy: { createdAt: "desc" },
    select: { expiresAt: true },
  });
  await audit(db(), {
    actor: TEST_ACTOR,
    action: "test_support.otp_read",
    entityType: "EmailOutbox",
    entityId: row.id,
    metadata: { email, purpose: q.purpose },
    meta,
  });
  return { email, purpose: q.purpose, otp, createdAt: row.createdAt.toISOString(), expiresAt: pending ? pending.expiresAt.toISOString() : null };
}

// ---- TSUP-03 -----------------------------------------------------------------------------------------------------

type Fixture = (typeof TEST_FIXTURE_KINDS)[number];
type LegacyFixture = (typeof TEST_FIXTURES)[number];
type ProductFixture = (typeof TEST_PRODUCT_FIXTURES)[number];
type TradeFixture = (typeof TEST_TRADE_FIXTURES)[number];
type LegacySupplierFixture = Exclude<LegacyFixture, "buyer" | "buyer_team" | "staff">;
const SUPPLIER_MEMBER_ROLES = ["manager", "sales", "logistics", "finance", "viewer"] as const;
const BUYER_TEAM_ROLES = ["owner", "manager", "viewer"] as const;
export const DEFAULT_CATALOG_PRODUCTS = 3;

/**
 * `<role>.<namespace>@example.test` (`<role>-<label>.<namespace>@example.test` with an M6 `label`); the role part
 * carries the fixture kind so one namespace can hold every fixture.
 */
export const fixtureEmail = (role: string, namespace: string, label?: string) =>
  `${role}${label ? `-${label}` : ""}.${namespace}@${TEST_FIXTURE_EMAIL_DOMAIN}`;

/** One lowercase alphanumeric word unique to the namespace (and label); fixture products and suppliers carry it (search). */
export const fixtureSearchTerm = (namespace: string, label?: string) =>
  `tsup${namespace.replace(/^ns-/, "").replace(/[^a-z0-9]/g, "")}${label ?? ""}`;

/** The namespace as a slug part (`ns-a--b-` → `ns-a-b`), so fixture slugs pass products_slug_ck; the label is appended. */
const slugPart = (namespace: string, label?: string) => `${namespace.replace(/-+/g, "-").replace(/-$/, "")}${label ? `-${label}` : ""}`;

const isProductFixture = (f: Fixture): f is ProductFixture => (TEST_PRODUCT_FIXTURES as readonly string[]).includes(f);
const isTradeFixture = (f: Fixture): f is TradeFixture => (TEST_TRADE_FIXTURES as readonly string[]).includes(f);
const tradeHasBuyer = (f: TradeFixture) => f !== "trade_supplier";
const tradeHasSupplier = (f: TradeFixture) => f !== "trade_buyer";

/** Supplier fixtures: owner address prefix, company status and level, case status, product names. */
const SUPPLIER_FIXTURES: Record<
  LegacySupplierFixture,
  { owner: string; status: "pending" | "active" | "suspended"; level: "unverified" | "verified"; products: readonly string[] }
> = {
  supplier_owner: { owner: "supplier-owner", status: "pending", level: "unverified", products: [] },
  supplier_verified: { owner: "verified-owner", status: "active", level: "verified", products: [] },
  supplier_team: { owner: "team-owner", status: "active", level: "verified", products: [] },
  supplier_catalog: {
    owner: "catalog-owner",
    status: "active",
    level: "verified",
    products: ["Canvas tote bag", "Jute shopping bag", "Cotton kitchen apron", "Ceramic coffee mug", "Bamboo serving tray", "Leather card wallet"],
  },
  supplier_suspended: { owner: "suspended-owner", status: "suspended", level: "verified", products: ["Stoneware dinner bowl"] },
  supplier_unverified_active: { owner: "unverified-owner", status: "active", level: "unverified", products: ["Handwoven jute rug"] },
};

/** M6 trade fixtures (contract TSUP-03): the address prefixes and fictional display names of their users. */
const TRADE_BUYER_USERS: Record<(typeof BUYER_TEAM_ROLES)[number], string> = {
  owner: "Lena Fischer (fictional)",
  manager: "Jonas Weber (fictional)",
  viewer: "Mia Schulz (fictional)",
};
const TRADE_SUPPLIER_OWNER_NAME = "Rahim Uddin (fictional)";

/** What the public product page (CATL-03) shows for a fixture product (BR-DISC-05, BR-SUP-01, BR-DISC-13). */
const EXPECTED_PRODUCT_STATE: Record<ProductFixture, string> = {
  supplier_catalog: "available",
  supplier_suspended: "supplier_suspended",
  supplier_unverified_active: "unavailable_or_unverified_notice",
};

// BR-PRD-04 placeholder images: 4:3 landscape, square, 3:4 portrait, each >= 800 px on the shortest side.
const IMAGE_SIZES: readonly (readonly [number, number])[] = [
  [1200, 900],
  [1000, 1000],
  [900, 1200],
];
const IMAGE_COLOURS = [
  { r: 0xe3, g: 0xe9, b: 0xec },
  { r: 0xe8, g: 0xed, b: 0xf0 },
  { r: 0xdd, g: 0xe4, b: 0xe8 },
];
interface FixtureImage {
  width: number;
  height: number;
  bytes: Buffer;
  sha256: string;
  /** T4-F7: the WebP renditions UPL-02 would write for this public product image (UPL-09 `?w=`). */
  renditions: Rendition[];
}
let imageCache: Promise<FixtureImage[]> | null = null;

/** Plain neutral PNGs (fictional placeholders, no text). Each must pass the BR-PRD-04 rule the upload pipeline applies. */
export function fixtureProductImages(): Promise<FixtureImage[]> {
  imageCache ??= Promise.all(
    IMAGE_SIZES.map(async ([width, height], i) => {
      if (productImageDimensionIssue(width, height)) throw new Error(`fixture image ${width}x${height} breaks BR-PRD-04`);
      const bytes = await sharp({ create: { width, height, channels: 3, background: IMAGE_COLOURS[i]! } }).png().toBuffer();
      const renditions = await renderRenditions(bytes);
      return { width, height, bytes, sha256: createHash("sha256").update(bytes).digest("hex"), renditions };
    }),
  );
  return imageCache;
}

async function fixtureCategory(slug: string | undefined) {
  const select = { id: true, slug: true, name: true } as const;
  if (slug) {
    const c = await db().category.findUnique({ where: { slug }, select });
    if (!c) throw validationFailed([{ path: "categorySlug", code: "not_found", message: "No category has this slug." }]);
    return c;
  }
  const c = await db().category.findFirst({
    where: { ...publicCategoryWhere(await loadVisibility()), children: { none: {} } },
    orderBy: [{ position: "asc" }, { slug: "asc" }],
    select,
  });
  if (!c) throw conflict("no_public_category", "No active public leaf category exists. Pass categorySlug.");
  return c;
}

interface PlannedProduct {
  id: string;
  name: string;
  slug: string;
  pendingRevisionName: string | null;
  /** The M6 trade product (contract: USD 1.50–2.10, MOQ 500 pc, 30 days, FOB, EU) instead of the M2 catalogue shape. */
  trade: boolean;
  files: { id: string; storageKey: string; image: FixtureImage }[];
}

interface FixtureUser {
  id: string;
  email: string;
  role: string;
  name: string;
  companyId: string | null;
}

export interface TradeFixtureResult {
  buyer: { companyId: string; name: string; shipToAddressId: string } | null;
  supplier: {
    companyId: string;
    name: string;
    slug: string;
    productId: string | null;
    productPath: string | null;
    bankLast4: string | null;
  } | null;
}

export interface FixtureResult {
  fixture: Fixture;
  namespace: string;
  users: FixtureUser[];
  companies: {
    id: string;
    kind: "buyer" | "supplier";
    name: string;
    verificationLevel: string | null;
    status: string | null;
    slug: string | null;
    profilePath: string | null;
  }[];
  products: {
    id: string;
    supplierId: string;
    name: string;
    slug: string;
    path: string;
    category: { slug: string; name: string };
    imageUploadIds: string[];
    pendingRevisionName: string | null;
    expectedState: string;
  }[];
  searchTerm: string | null;
  trade: TradeFixtureResult | null;
}

/** The first user address of a fixture, probed before stored files are written (409 already_exists). */
function probeEmails(fixture: Fixture, ns: string, label: string | undefined): string[] {
  if (isProductFixture(fixture)) return [fixtureEmail(SUPPLIER_FIXTURES[fixture].owner, ns, label)];
  if (isTradeFixture(fixture)) {
    return [
      ...(tradeHasBuyer(fixture) ? [fixtureEmail("trade-buyer-owner", ns, label)] : []),
      ...(tradeHasSupplier(fixture) ? [fixtureEmail("trade-supplier-owner", ns, label)] : []),
    ];
  }
  return [];
}

export async function createFixture(
  input: {
    fixture: Fixture;
    namespace: string;
    password: string;
    staffRoles?: StaffRole[];
    productCount?: number;
    categorySlug?: string;
    label?: string;
    withProduct?: boolean;
    bankAccount?: boolean;
  },
  meta: RequestMeta,
): Promise<FixtureResult> {
  const ns = input.namespace;
  const fixture = input.fixture;
  const label = input.label;
  const users: FixtureUser[] = [];
  const companies: FixtureResult["companies"] = [];
  const products: FixtureResult["products"] = [];
  let trade: TradeFixtureResult | null = null;
  const term = fixtureSearchTerm(ns, label);
  const alreadyExists = () => conflict("already_exists", "This fixture already exists in the namespace. Reset the namespace first.");
  const tradeSupplier = isTradeFixture(fixture) && tradeHasSupplier(fixture);

  // Product and trade fixtures store files before the transaction; refuse a repeat and plan them first.
  const probes = probeEmails(fixture, ns, label);
  if (probes.length && (await db().user.count({ where: { email: { in: probes } } }))) throw alreadyExists();
  let category: { id: string; slug: string; name: string } | null = null;
  let planned: PlannedProduct[] = [];
  let storage: StorageDriver | null = null;
  const written: StoredObjectRef[] = [];
  const planFiles = (images: FixtureImage[]) =>
    images.map((image) => {
      const id = randomUUID();
      return { id, storageKey: `public/product_image/${id}.png`, image };
    });
  if (isProductFixture(fixture)) {
    category = await fixtureCategory(input.categorySlug);
    storage = selectStorage();
    const images = await fixtureProductImages();
    const names = SUPPLIER_FIXTURES[fixture].products.slice(0, fixture === "supplier_catalog" ? (input.productCount ?? DEFAULT_CATALOG_PRODUCTS) : 1);
    planned = names.map((base, i) => ({
      id: randomUUID(),
      name: `[TEST] ${base} ${term}`,
      slug: `test-${base.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${slugPart(ns, label)}`,
      // The last catalog product (of two or more) has a pending revision: the public page keeps the live row (BR-PRD-03).
      pendingRevisionName: fixture === "supplier_catalog" && names.length >= 2 && i === names.length - 1 ? `[TEST] Pending rename ${term}` : null,
      trade: false,
      files: planFiles(images),
    }));
  } else if (tradeSupplier) {
    // The supplier's main category, and the product's category when there is one.
    category = await fixtureCategory(input.categorySlug);
    if (input.withProduct !== false) {
      storage = selectStorage();
      const images = await fixtureProductImages();
      planned = [
        {
          id: randomUUID(),
          name: `[TEST] Jute tote ${term}`,
          slug: `test-jute-tote-${slugPart(ns, label)}`,
          pendingRevisionName: null,
          trade: true,
          files: planFiles(images),
        },
      ];
    }
  }
  const removeWritten = async () => {
    for (const ref of written) {
      try {
        await storage!.remove(ref);
      } catch {
        // Best effort: an object left behind is an orphan blob only.
      }
    }
  };

  const passwordHash = await hashPassword(input.password);
  try {
    for (const p of planned) {
      for (const f of p.files) {
        const ref: StoredObjectRef = { id: f.id, storageKey: f.storageKey, access: "public" };
        await storage!.overwrite(ref, f.image.bytes, "image/png");
        written.push(ref);
        await storeRenditions(storage!, ref, f.image.renditions);
        written.push(...f.image.renditions.map((r) => renditionRef(ref, r.width)));
      }
    }
    await db().$transaction(
      async (tx) => {
        const mkUser = async (role: string, name: string, opts: { staffRole?: StaffRole; reportedRole?: string } = {}) => {
          const id = randomUUID();
          const email = fixtureEmail(role, ns, label);
          await tx.user.create({ data: { id, email, name, emailVerified: true, status: "active", termsAcceptedAt: now() } });
          await tx.account.create({ data: { id: randomUUID(), accountId: id, providerId: "credential", userId: id, password: passwordHash } });
          if (opts.staffRole) await tx.staffRoleAssignment.create({ data: { id: randomUUID(), userId: id, role: opts.staffRole } });
          users.push({ id, email, role: opts.reportedRole ?? opts.staffRole ?? role.replace(/^(buyer|supplier)-/, ""), name, companyId: null });
          return id;
        };
        const setCompany = (userIds: string[], publicId: string) => {
          for (const u of users) if (userIds.includes(u.id)) u.companyId = publicId;
        };
        /** A buyer company with one user per role; the first user is the company contact. */
        const mkBuyer = async (
          companyName: string,
          roles: readonly (typeof BUYER_TEAM_ROLES)[number][],
          prefix: string,
          userName: (role: (typeof BUYER_TEAM_ROLES)[number]) => string,
          place: { city: string },
        ) => {
          let company: { id: string; publicId: string; name: string } | null = null;
          const ids: string[] = [];
          for (const role of roles) {
            const userId = await mkUser(`${prefix}-${role}`, userName(role), { reportedRole: role });
            ids.push(userId);
            company ??= await tx.buyerCompany.create({
              data: { id: randomUUID(), name: companyName, businessType: "importer", country: "DE", city: place.city, contactUserId: userId },
              select: { id: true, publicId: true, name: true },
            });
            await tx.membership.create({ data: { id: randomUUID(), userId, companyKind: "buyer", buyerCompanyId: company.id, role } });
          }
          setCompany(ids, company!.publicId);
          companies.push({ id: company!.publicId, kind: "buyer", name: company!.name, verificationLevel: null, status: null, slug: null, profilePath: null });
          return company!;
        };
        /** Approved product rows, revisions, uploads and images for the stored files (same rows as UPL-02 + moderation). */
        const insertProducts = async (company: { id: string; publicId: string }, ownerId: string, expectedState: string) => {
          for (const p of planned) {
            const shape = p.trade
              ? {
                  keywords: [term, "jute", "tote", "fixture"],
                  priceMinMinor: 150n,
                  priceMaxMinor: 210n,
                  moq: 500,
                  leadTimeDays: 30,
                  exportMarkets: ["EU"],
                }
              : {
                  keywords: [term, "fixture"],
                  priceMinMinor: 450n,
                  priceMaxMinor: 620n,
                  moq: 100,
                  leadTimeMinDays: 20,
                  leadTimeDays: 30,
                  exportMarkets: ["US", "EU"],
                };
            const created = await tx.product.create({
              data: {
                id: p.id,
                supplierId: company.id,
                categoryId: category!.id,
                name: p.name,
                slug: p.slug,
                description: `<p>[TEST] Fictional fixture product for automated tests (${term}). Not for sale.</p>`,
                materials: "Fictional material",
                priceType: "range",
                currency: "USD",
                unit: "pc",
                stockType: "made_to_order",
                packaging: "Fictional carton packing",
                certifications: [],
                portOfLoading: "Chattogram",
                incoterms: ["FOB"],
                samplePolicy: "[TEST] Fictional sample policy.",
                status: "approved",
                publishedAt: now(),
                ...shape,
              },
              select: { publicId: true },
            });
            await tx.productRevision.create({
              data: {
                id: randomUUID(),
                productId: p.id,
                revisionNo: 1,
                snapshot: { name: p.name },
                status: "approved",
                submittedById: ownerId,
                submittedAt: now(),
                reviewedAt: now(),
              },
            });
            if (p.pendingRevisionName) {
              await tx.productRevision.create({
                data: {
                  id: randomUUID(),
                  productId: p.id,
                  revisionNo: 2,
                  snapshot: { name: p.pendingRevisionName },
                  status: "pending_review",
                  submittedById: ownerId,
                  submittedAt: now(),
                },
              });
            }
            await tx.fileObject.createMany({
              data: p.files.map((f, k) => ({
                id: f.id,
                storageKey: f.storageKey,
                driver: storage!.name,
                visibility: "public" as const,
                mime: "image/png",
                sizeBytes: f.image.bytes.length,
                sha256: f.image.sha256,
                originalName: `fixture-image-${k + 1}.png`,
                purpose: "product_image",
                status: "attached",
                ownerId,
                companyKind: "supplier" as const,
                companyId: company.id,
                attachedType: "Product",
                attachedId: p.id,
              })),
            });
            await tx.productImage.createMany({
              data: p.files.map((f, k) => ({
                id: randomUUID(),
                productId: p.id,
                fileObjectId: f.id,
                url: `/api/v1/files/${f.id}`,
                position: k,
                alt: `[TEST] Image ${k + 1} of ${p.name}`,
              })),
            });
            products.push({
              id: created.publicId,
              supplierId: company.publicId,
              name: p.name,
              slug: p.slug,
              path: `/p/${p.slug}-${created.publicId}`,
              category: { slug: category!.slug, name: category!.name },
              imageUploadIds: p.files.map((f) => f.id),
              pendingRevisionName: p.pendingRevisionName,
              expectedState,
            });
          }
        };
        const approvedCase = (supplierId: string) =>
          tx.verificationCase.create({
            data: {
              id: randomUUID(),
              supplierId,
              levelRequested: "verified",
              status: "approved",
              submittedAt: now(),
              decidedAt: now(),
              levelGranted: "verified",
              decisionReason: "[TEST] fixture",
            },
          });

        if (fixture === "buyer") {
          await mkBuyer(`[TEST] Buyer ${ns} GmbH`, ["owner"], "buyer", (role) => `[TEST] Buyer ${role} ${ns}`, { city: "Berlin" });
        } else if (fixture === "buyer_team") {
          await mkBuyer(`[TEST] Buyer team ${ns} GmbH`, BUYER_TEAM_ROLES, "buyer-team", (role) => `[TEST] Buyer ${role} ${ns}`, { city: "Berlin" });
        } else if (fixture === "staff") {
          // Contract: staff are named `<Role> <label> (fictional)`; without a label the namespace keeps the name unique.
          for (const role of input.staffRoles ?? []) {
            await mkUser(`staff-${role.replace(/_/g, "-")}`, `${roleLabel(role)} ${label ?? ns} (fictional)`, { staffRole: role });
          }
        } else if (isTradeFixture(fixture)) {
          trade = { buyer: null, supplier: null };
          if (tradeHasBuyer(fixture)) {
            const company = await mkBuyer(`Hamburg ${term} Home GmbH (fictional)`, BUYER_TEAM_ROLES, "trade-buyer", (role) => TRADE_BUYER_USERS[role], {
              city: "Hamburg",
            });
            const address = await tx.address.create({
              data: {
                id: randomUUID(),
                buyerCompanyId: company.id,
                type: "ship_to",
                label: "Hamburg warehouse",
                line1: "Hafenstrasse 1 (fictional)",
                city: "Hamburg",
                postcode: "20457",
                country: "DE",
                contactName: "Lena Fischer (fictional)",
              },
              select: { id: true },
            });
            trade.buyer = { companyId: company.publicId, name: company.name, shipToAddressId: address.id };
          }
          if (tradeHasSupplier(fixture)) {
            const name = `Rupsha ${term} Jute Mills Ltd (fictional)`;
            const ownerId = await mkUser("trade-supplier-owner", TRADE_SUPPLIER_OWNER_NAME, { reportedRole: "owner" });
            const company = await tx.supplierCompany.create({
              data: {
                id: randomUUID(),
                legalName: name,
                brandName: name,
                slug: `test-trade-supplier-${slugPart(ns, label)}`,
                companyType: "manufacturer",
                status: "active",
                verificationLevel: "verified",
                division: "Dhaka",
                district: "Gazipur",
                onboardingStep: 3,
                onboardingCompletedAt: now(),
                establishedYear: 2012,
                employeeRange: "51-200",
                exportMarkets: ["EU"],
                mainCategories: [category!.id],
                mainProducts: ["Jute tote bags"],
                about: `[TEST] Fictional fixture supplier for automated tests (${term}). Not a real company.`,
              },
            });
            await tx.membership.create({ data: { id: randomUUID(), userId: ownerId, companyKind: "supplier", supplierCompanyId: company.id, role: "owner" } });
            await approvedCase(company.id);
            setCompany([ownerId], company.publicId);
            // D-25 J4: the SUP-04 write path (encrypted with the bank-details key, only last4 readable).
            const bank =
              input.bankAccount === false
                ? null
                : await writeBank(
                    tx,
                    company.id,
                    {
                      accountName: name,
                      accountNumber: `0000-0000-${TEST_TRADE_BANK_LAST4}`,
                      bankName: "Fictional Bank",
                      branchName: "Khulna branch (fictional)",
                      swiftCode: "FICTBDDH",
                    },
                    ownerId,
                  );
            companies.push({
              id: company.publicId,
              kind: "supplier",
              name: company.legalName,
              verificationLevel: company.verificationLevel,
              status: company.status,
              slug: company.slug,
              profilePath: `/s/${company.slug}-${company.publicId}`,
            });
            await insertProducts(company, ownerId, "available");
            const product = products[0] ?? null;
            trade.supplier = {
              companyId: company.publicId,
              name,
              slug: company.slug!,
              productId: product?.id ?? null,
              productPath: product?.path ?? null,
              bankLast4: bank?.last4 ?? null,
            };
          }
        } else {
          const def = SUPPLIER_FIXTURES[fixture];
          const verified = def.level === "verified";
          const kind = fixture.replace("supplier_", "").replace(/_/g, " ");
          const ownerId = await mkUser(def.owner, `[TEST] Supplier owner ${ns}`, { reportedRole: "owner" });
          const withCatalog = planned.length > 0;
          const company = await tx.supplierCompany.create({
            data: {
              id: randomUUID(),
              legalName: `[TEST] Supplier ${ns}${label ? ` ${label}` : ""} ${kind} Ltd`,
              slug: `test-${fixture.replace(/_/g, "-")}-${slugPart(ns, label)}`,
              companyType: "manufacturer",
              status: def.status,
              verificationLevel: def.level,
              division: "Dhaka",
              district: "Gazipur",
              onboardingStep: 3,
              onboardingCompletedAt: now(),
              ...(withCatalog
                ? {
                    establishedYear: 2012,
                    employeeRange: "51-200",
                    exportMarkets: ["US", "EU"],
                    mainProducts: planned.map((p) => p.name.replace(/^\[TEST\] /, "")),
                    about: `[TEST] Fictional fixture supplier for automated tests (${term}). Not a real company.`,
                  }
                : {}),
            },
          });
          await tx.membership.create({ data: { id: randomUUID(), userId: ownerId, companyKind: "supplier", supplierCompanyId: company.id, role: "owner" } });
          if (verified) await approvedCase(company.id);
          else await tx.verificationCase.create({ data: { id: randomUUID(), supplierId: company.id, levelRequested: "verified", status: "not_started" } });
          const memberIds = [ownerId];
          if (fixture === "supplier_team") {
            for (const role of SUPPLIER_MEMBER_ROLES) {
              const id = await mkUser(`team-${role}`, `[TEST] Supplier ${role} ${ns}`, { reportedRole: role });
              memberIds.push(id);
              await tx.membership.create({ data: { id: randomUUID(), userId: id, companyKind: "supplier", supplierCompanyId: company.id, role } });
            }
          }
          setCompany(memberIds, company.publicId);
          companies.push({
            id: company.publicId,
            kind: "supplier",
            name: company.legalName,
            verificationLevel: company.verificationLevel,
            status: company.status,
            slug: company.slug,
            profilePath: `/s/${company.slug}-${company.publicId}`,
          });
          if (isProductFixture(fixture)) await insertProducts(company, ownerId, EXPECTED_PRODUCT_STATE[fixture]);
        }
        await audit(tx, {
          actor: TEST_ACTOR,
          action: "test_support.fixture_created",
          entityType: "TestFixture",
          metadata: {
            fixture,
            namespace: ns,
            ...(label ? { label } : {}),
            users: users.map((u) => u.email),
            companies: companies.map((c) => c.id),
            products: products.map((p) => p.id),
          },
          meta,
        });
      },
      { timeout: 30_000 },
    );
  } catch (e) {
    await removeWritten();
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw alreadyExists();
    throw e;
  }
  const hasTerm = planned.length > 0 || isTradeFixture(fixture);
  return { fixture, namespace: ns, users, companies, products, searchTerm: hasTerm ? term : null, trade };
}

// ---- TSUP-04 -----------------------------------------------------------------------------------------------------

/**
 * Foreign-key order for the reset (children before parents along every RESTRICT link; ADR-012 item 5). Rows of other
 * tables in the set are ON DELETE CASCADE children of these and go with them.
 */
const RESET_ORDER = [
  "impersonation_sessions",
  "settlement_items",
  "settlements",
  "payment_receipts",
  "payments",
  "evidence",
  "dispute_events",
  "disputes",
  "ticket_escalations",
  "ticket_events",
  "ticket_messages",
  "tickets",
  "messages",
  "trade_notes",
  "trade_cases",
  "flag_hits",
  "shipment_events",
  "shipment_exceptions",
  "order_events",
  "invoices",
  "order_items",
  "shipments",
  "orders",
  "rfq_invites",
  "rfq_dismissals",
  "quotations",
  "rfqs",
  "inquiries",
  "saved_items",
  "saved_searches",
  "recent_views",
  "moderation_appeals",
  "product_revisions",
  "product_images",
  "products",
  "product_imports",
  "documents",
  "internal_notes",
  "verification_cases",
  "team_invites",
  "file_objects",
  "addresses",
  "supplier_bank_accounts",
  "memberships",
  "supplier_companies",
  "buyer_companies",
  "sessions",
  "notifications",
  "idempotency_keys",
  "users",
] as const;

const NO_IDS = ["00000000-0000-0000-0000-000000000000"];

/**
 * 409 `shared_record` (contract TSUP-04): `details.entity` is the referencing table (snake_case), `details.ids` its public
 * ids where it has them, `details.references` the namespace table it points at. The table name is not one of the
 * transition entities ErrorDetails types `entity` as, hence the widening.
 */
const sharedRecord = (message: string, d: { entity: string; ids: string[]; references: string }) =>
  conflict("shared_record", message, d as unknown as ErrorDetails);
const ids = async (rows: Promise<{ id: string }[]>) => (await rows).map((r) => r.id);
const orNone = (xs: string[]) => (xs.length ? xs : NO_IDS);

/**
 * Deletes every record of the namespace in one transaction. Seed data and other namespaces are never matched; a row
 * outside the namespace that still references a namespace row makes the whole reset a 409 `shared_record` (nothing is
 * deleted). `audit_logs` rows are never deleted or updated (BR-GEN-08). Stored objects go after the commit (L-6b).
 */
export async function resetNamespace(namespace: string, meta: RequestMeta) {
  const deleted: Record<string, number> = {};
  // Security L-6b: stored objects of deleted uploads are removed after the commit.
  const blobs: { driver: string; id: string; storageKey: string; visibility: string; purpose: string | null; mime: string }[] = [];
  // Security M-4: anything but a reserved `ns-…` namespace matches nothing (the schema refuses it too).
  if (!TEST_FIXTURE_NAMESPACE_RE.test(namespace)) return { namespace, deleted };
  const fks = await foreignKeys();
  await db().$transaction(
    async (tx) => {
      const s = await namespaceScope(tx, namespace);
      const U = s.userIds;
      const S = s.supplierIds;
      const B = s.buyerIds;
      const sets = new RowSets();
      sets.add("users", U);
      sets.add("supplier_companies", S);
      sets.add("buyer_companies", B);
      sets.add("memberships", await ids(tx.membership.findMany({ where: { userId: { in: U } }, select: { id: true } })));
      sets.add("sessions", await ids(tx.session.findMany({ where: { userId: { in: U } }, select: { id: true } })));
      sets.add("notifications", await ids(tx.notification.findMany({ where: { userId: { in: U } }, select: { id: true } })));
      sets.add(
        "impersonation_sessions",
        await ids(tx.impersonationSession.findMany({ where: { OR: [{ staffId: { in: U } }, { targetId: { in: U } }] }, select: { id: true } })),
      );
      // Catalogue and M2 discovery rows.
      const P = sets.add("products", await ids(tx.product.findMany({ where: { supplierId: { in: S } }, select: { id: true } })));
      sets.add("product_revisions", await ids(tx.productRevision.findMany({ where: { productId: { in: P } }, select: { id: true } })));
      sets.add("product_images", await ids(tx.productImage.findMany({ where: { productId: { in: P } }, select: { id: true } })));
      const I = sets.add(
        "inquiries",
        await ids(
          tx.inquiry.findMany({
            where: { OR: [{ supplierId: { in: S } }, { buyerCompanyId: { in: B } }, { createdById: { in: U } }] },
            select: { id: true },
          }),
        ),
      );
      sets.add(
        "saved_items",
        await ids(
          tx.savedItem.findMany({
            where: { OR: [{ userId: { in: U } }, { itemType: "product", itemId: { in: P } }, { itemType: "supplier", itemId: { in: S } }] },
            select: { id: true },
          }),
        ),
      );
      sets.add("saved_searches", await ids(tx.savedSearch.findMany({ where: { userId: { in: U } }, select: { id: true } })));
      sets.add("recent_views", await ids(tx.recentView.findMany({ where: { OR: [{ userId: { in: U } }, { productId: { in: P } }] }, select: { id: true } })));
      // Trade rows (ADR-012 items 3 and 5).
      sets.add("rfqs", await ids(tx.rfq.findMany({ where: { buyerCompanyId: { in: B } }, select: { id: true } })));
      // Security S6-2: only quotations whose supplier AND buyer company are N-owned. A counterparty's quotation on an N
      // inquiry or RFQ is outside N; its link back makes the reset a 409 shared_record below.
      const heads = await ids(tx.quotation.findMany({ where: ownedQuotationWhere(s), select: { id: true } }));
      sets.add("quotations", heads);
      sets.add("quotations", await ids(tx.quotation.findMany({ where: { parentQuotationId: { in: heads } }, select: { id: true } })));
      const O = sets.add("orders", await ids(tx.order.findMany({ where: ownedOrderWhere(s), select: { id: true } })));
      const SH = sets.add("shipments", await ids(tx.shipment.findMany({ where: { orderId: { in: O } }, select: { id: true } })));
      const PM = sets.add("payments", await ids(tx.payment.findMany({ where: { orderId: { in: O } }, select: { id: true } })));
      sets.add("payment_receipts", await ids(tx.paymentReceipt.findMany({ where: { paymentId: { in: PM } }, select: { id: true } })));
      const D = sets.add("disputes", await ids(tx.dispute.findMany({ where: { orderId: { in: O } }, select: { id: true } })));
      const T = sets.add("tickets", await ids(tx.ticket.findMany({ where: { requesterId: { in: U } }, select: { id: true } })));
      const Q = sets.ids("quotations");
      sets.add(
        "messages",
        await ids(
          tx.message.findMany({
            where: {
              OR: [
                { threadType: "inquiry", threadId: { in: I } },
                { threadType: "order", threadId: { in: O } },
                { threadType: "dispute", threadId: { in: D } },
                { threadType: "ticket", threadId: { in: T } },
                { threadType: "quotation", threadId: { in: Q } },
              ],
            },
            select: { id: true },
          }),
        ),
      );
      // Settlements: items of namespace payments or orders; a settlement goes only when ALL its items do.
      const items = await tx.settlementItem.findMany({ where: { OR: [{ orderId: { in: O } }, { paymentId: { in: PM } }] }, select: { id: true } });
      const SI = new Set(items.map((i) => i.id));
      const settlements = await tx.settlement.findMany({
        where: { OR: [{ supplierId: { in: S } }, { items: { some: { id: { in: orNone([...SI]) } } } }] },
        select: { id: true, publicId: true, items: { select: { id: true } } },
        orderBy: { publicId: "asc" },
      });
      const shared = settlements.filter((st) => st.items.some((i) => !SI.has(i.id)));
      if (shared.length) {
        throw sharedRecord("A settlement also holds payments outside the namespace. Nothing was deleted.", {
          entity: "settlements",
          ids: shared.map((st) => st.publicId),
          references: "settlement_items",
        });
      }
      sets.add("settlement_items", SI);
      sets.add(
        "settlements",
        settlements.map((st) => st.id),
      );
      // Identity and documents.
      sets.add("verification_cases", await ids(tx.verificationCase.findMany({ where: { supplierId: { in: S } }, select: { id: true } })));
      sets.add(
        "documents",
        await ids(
          tx.document.findMany({
            where: {
              OR: [
                { uploadedById: { in: U } },
                { verificationCase: { supplierId: { in: S } } },
                { ownerType: "supplier_company", ownerId: { in: S } },
                { ownerType: "buyer_company", ownerId: { in: B } },
                { ownerType: "order", ownerId: { in: O } },
                { ownerType: "shipment", ownerId: { in: SH } },
                { ownerType: "dispute", ownerId: { in: D } },
                { ownerType: "product", ownerId: { in: P } },
              ],
            },
            select: { id: true },
          }),
        ),
      );
      sets.add(
        "team_invites",
        await ids(
          tx.teamInvite.findMany({
            where: {
              OR: [
                { invitedById: { in: U } },
                { email: { endsWith: `.${namespace}@${TEST_FIXTURE_EMAIL_DOMAIN}` } },
                { supplierCompanyId: { in: S } },
                { buyerCompanyId: { in: B } },
              ],
            },
            select: { id: true },
          }),
        ),
      );
      // Uploads: owned by the namespace, of its companies, attached to its products, or the files of its trade rows.
      const referenced = [
        ...(await tx.invoice.findMany({ where: { orderId: { in: O } }, select: { fileObjectId: true } })).map((r) => r.fileObjectId),
        ...(await tx.evidence.findMany({ where: { disputeId: { in: D } }, select: { fileObjectId: true } })).map((r) => r.fileObjectId),
        ...(await tx.paymentReceipt.findMany({ where: { paymentId: { in: PM } }, select: { fileObjectId: true } })).map((r) => r.fileObjectId),
        ...(await tx.document.findMany({ where: { id: { in: sets.ids("documents") } }, select: { fileObjectId: true } })).map((r) => r.fileObjectId),
        ...(await tx.order.findMany({ where: { id: { in: O } }, select: { deliveryPhotoFileId: true } })).map((r) => r.deliveryPhotoFileId),
        ...(await tx.shipment.findMany({ where: { id: { in: SH } }, select: { deliveryEvidenceFileIds: true } })).flatMap((r) => r.deliveryEvidenceFileIds),
      ].filter((x): x is string => !!x);
      sets.add(
        "file_objects",
        await ids(
          tx.fileObject.findMany({
            where: {
              OR: [
                { ownerId: { in: U } },
                { companyId: { in: [...S, ...B] } },
                { attachedType: "Product", attachedId: { in: P } },
                { id: { in: referenced } },
              ],
            },
            select: { id: true },
          }),
        ),
      );

      await addCascadeClosure(tx, sets, fks);
      const outside = await firstOutsideReference(tx, sets, fks);
      if (outside) {
        throw sharedRecord(`A ${outside.entity} row outside the namespace references it. Nothing was deleted.`, outside);
      }

      blobs.push(
        ...(await tx.fileObject.findMany({
          where: { id: { in: sets.ids("file_objects") } },
          select: { driver: true, id: true, storageKey: true, visibility: true, purpose: true, mime: true },
        })),
      );
      // RESTRICT self-links inside the namespace (merged tickets) are cleared before the delete.
      if (T.length) await tx.ticket.updateMany({ where: { id: { in: T } }, data: { mergedIntoId: null, linkedTicketId: null } });
      for (const table of RESET_ORDER) await deleteRows(tx, table, sets.ids(table));
      for (const table of RESET_ORDER) deleted[table] = sets.size(table);
      // ON DELETE CASCADE children (accounts, order items, events, …) are listed with their counts too.
      for (const [table, set] of sets.map) if (!(table in deleted) && set.size) deleted[table] = set.size;
      const outbox = await tx.emailOutbox.deleteMany({ where: { OR: s.emails.length ? s.emails.map((e) => outboxFor(e)) : [{ id: NO_IDS[0] }] } });
      deleted.email_outbox = outbox.count;
      await audit(tx, {
        actor: TEST_ACTOR,
        action: "test_support.fixtures_reset",
        entityType: "TestFixture",
        metadata: { namespace, deleted: Object.fromEntries(Object.entries(deleted).filter(([, n]) => n > 0)) },
        meta,
      });
    },
    { timeout: 60_000 },
  );
  for (const b of blobs) {
    try {
      const driver = driverByName(b.driver as DriverName);
      const ref: StoredObjectRef = { id: b.id, storageKey: b.storageKey, access: b.visibility as never };
      await driver.remove(ref);
      if (hasRenditions(b)) await removeRenditions(driver, ref);
    } catch {
      // Best effort: an object that is already gone, or a driver not available here, leaves only an orphan blob.
    }
  }
  return { namespace, deleted };
}

// ---- TSUP-07 -----------------------------------------------------------------------------------------------------

const AGE_ENTITY_LABEL: Record<TestSupportAgeEntity, string> = {
  orders: "Order",
  payments: "Payment",
  rfqs: "RFQ",
  quotations: "Quotation",
  disputes: "Dispute",
  tickets: "Ticket",
  documents: "Document",
};

/** The namespace-owned rows of one TSUP-07 entity (ADR-012 item 3), optionally the one record `ref`. */
async function ownedAgeRows(tx: Prisma.TransactionClient, s: NamespaceScope, entity: TestSupportAgeEntity, ref: string | null) {
  const orderBy = { id: "asc" } as const;
  switch (entity) {
    case "orders":
      return (
        await tx.order.findMany({ where: { AND: [ownedOrderWhere(s), ...(ref ? [{ publicId: ref }] : [])] }, select: { id: true, publicId: true }, orderBy })
      ).map((r) => ({ id: r.id, ref: r.publicId }));
    case "payments":
      return (
        await tx.payment.findMany({
          where: { order: { AND: [ownedOrderWhere(s), ...(ref ? [{ publicId: ref }] : [])] } },
          select: { id: true, order: { select: { publicId: true } } },
          orderBy,
        })
      ).map((r) => ({ id: r.id, ref: r.order.publicId }));
    case "rfqs":
      return (
        await tx.rfq.findMany({ where: { buyerCompanyId: { in: s.buyerIds }, ...(ref ? { publicId: ref } : {}) }, select: { id: true, publicId: true }, orderBy })
      ).map((r) => ({ id: r.id, ref: r.publicId }));
    case "quotations":
      // The head row only; revision snapshots are history.
      return (
        await tx.quotation.findMany({
          where: { AND: [ownedQuotationWhere(s), { parentQuotationId: null }, ...(ref ? [{ publicId: ref }] : [])] },
          select: { id: true, publicId: true },
          orderBy,
        })
      ).map((r) => ({ id: r.id, ref: r.publicId }));
    case "disputes":
      return (
        await tx.dispute.findMany({ where: { order: ownedOrderWhere(s), ...(ref ? { publicId: ref } : {}) }, select: { id: true, publicId: true }, orderBy })
      ).map((r) => ({ id: r.id, ref: r.publicId }));
    case "tickets":
      return (
        await tx.ticket.findMany({ where: { requesterId: { in: s.userIds }, ...(ref ? { publicId: ref } : {}) }, select: { id: true, publicId: true }, orderBy })
      ).map((r) => ({ id: r.id, ref: r.publicId }));
    case "documents":
      return (await tx.document.findMany({ where: { AND: [ownedDocumentWhere(s), ...(ref ? [{ id: ref }] : [])] }, select: { id: true }, orderBy })).map((r) => ({
        id: r.id,
        ref: r.id,
      }));
  }
}

const MAX_AGE_RECORDS = 500;

/**
 * TSUP-07: subtracts `hours` from the allow-listed, non-null columns (TEST_SUPPORT_AGE_COLUMNS) of namespace-owned rows
 * only, in one transaction. Date columns move by whole days. No status, version, `updated_at`, event or audit row moves
 * and no rule runs. One `test_support.rows_aged` audit row per call.
 */
export async function ageRows(input: TestSupportAgeRequest, meta: RequestMeta) {
  const { namespace, hours } = input;
  if (!Number.isInteger(hours) || hours < 1 || hours > TEST_SUPPORT_AGE_MAX_HOURS) {
    throw validationFailed([{ path: "hours", code: "too_big", message: `Use 1–${TEST_SUPPORT_AGE_MAX_HOURS} hours.` }]);
  }
  const days = Math.floor(hours / 24);
  const single = input.target === "all" ? null : input.target;
  const entities: TestSupportAgeEntity[] = single ? [single.entity] : (input.entities ?? []);
  const rows: Record<string, number> = {};
  const records: { entity: TestSupportAgeEntity; ref: string; columns: string[] }[] = [];
  await db().$transaction(
    async (tx) => {
      const s = await namespaceScope(tx, namespace);
      for (const entity of entities) {
        const targets = await ownedAgeRows(tx, s, entity, single ? single.ref : null);
        if (single && !targets.length) throw notFound(AGE_ENTITY_LABEL[entity]);
        rows[entity] = 0;
        const dateCols: readonly string[] = (TEST_SUPPORT_AGE_DATE_COLUMNS as Record<string, readonly string[]>)[entity] ?? [];
        const movable = TEST_SUPPORT_AGE_COLUMNS[entity].filter((c) => !dateCols.includes(c) || days >= 1);
        const targetIds = targets.map((t) => t.id);
        let messageCounts = new Map<string, number>();
        if (entity === "tickets") {
          rows.ticket_messages = 0;
          const grouped = await tx.ticketMessage.groupBy({ by: ["ticketId"], where: { ticketId: { in: targetIds } }, _count: { _all: true } });
          messageCounts = new Map(grouped.map((g) => [g.ticketId, g._count._all]));
        }
        if (!targets.length) continue;
        // Which allow-listed columns are set, per row (a null column does not move and is not reported).
        const present = await tx.$queryRawUnsafe<Record<string, unknown>[]>(
          `SELECT id::text AS id, ${movable.map((c) => `(${ident(c)} IS NOT NULL) AS ${ident(c)}`).join(", ")} FROM ${ident(entity)} WHERE id = ANY($1::uuid[])`,
          targetIds,
        );
        const byId = new Map(present.map((r) => [r.id as string, movable.filter((c) => r[c] === true)]));
        const assignments = movable.map((c) =>
          dateCols.includes(c) ? `${ident(c)} = ${ident(c)} - ${days}` : `${ident(c)} = ${ident(c)} - make_interval(hours => ${hours})`,
        );
        const anySet = movable.map((c) => `${ident(c)} IS NOT NULL`).join(" OR ");
        rows[entity] = await tx.$executeRawUnsafe(
          `UPDATE ${ident(entity)} SET ${assignments.join(", ")} WHERE id = ANY($1::uuid[]) AND (${anySet})`,
          targetIds,
        );
        if (entity === "tickets") {
          rows.ticket_messages = await tx.$executeRawUnsafe(
            `UPDATE "ticket_messages" SET "created_at" = "created_at" - make_interval(hours => ${hours}) WHERE ticket_id = ANY($1::uuid[])`,
            targetIds,
          );
        }
        for (const t of targets) {
          const columns: string[] = [...(byId.get(t.id) ?? [])];
          if (entity === "tickets" && (messageCounts.get(t.id) ?? 0) > 0) columns.push("ticket_messages.created_at");
          if (columns.length && records.length < MAX_AGE_RECORDS) records.push({ entity, ref: t.ref, columns });
        }
      }
      await audit(tx, {
        actor: TEST_ACTOR,
        action: "test_support.rows_aged",
        entityType: "TestFixture",
        entityPublicId: single && single.entity !== "documents" ? single.ref : null,
        metadata: {
          namespace,
          entities,
          refs: [...new Set(records.map((r) => r.ref))].slice(0, 100),
          hours,
          rows,
        },
        meta,
      });
    },
    { timeout: 30_000 },
  );
  return { namespace, hours, rows, records };
}

// ---- TSUP-08 -----------------------------------------------------------------------------------------------------

/** TSUP-08: the stored facts of a namespace-owned order that no product API exposes (contract lists each reason). */
export async function readFacts(q: { namespace: string; order: string }, meta: RequestMeta) {
  const s = await namespaceScope(db(), q.namespace);
  const o = await db().order.findFirst({
    where: { AND: [ownedOrderWhere(s), { publicId: q.order }] },
    select: {
      id: true,
      publicId: true,
      clearanceEligibleAt: true,
      shipments: { select: { publicId: true, deliveryEvidenceFileIds: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
    },
  });
  if (!o) throw notFound("Order");
  await audit(db(), {
    actor: TEST_ACTOR,
    action: "test_support.facts_read",
    entityType: "Order",
    entityId: o.id,
    entityPublicId: o.publicId,
    metadata: { namespace: q.namespace, order: o.publicId },
    meta,
  });
  return {
    namespace: q.namespace,
    order: {
      id: o.publicId,
      clearanceEligibleAt: o.clearanceEligibleAt ? o.clearanceEligibleAt.toISOString() : null,
      shipments: o.shipments.map((sh) => ({ id: sh.publicId, deliveryEvidenceCount: sh.deliveryEvidenceFileIds.length })),
    },
  };
}

// ---- TSUP-05 -----------------------------------------------------------------------------------------------------

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function base32(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

const ALNUM = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
function randomString(n: number): string {
  const bytes = randomBytes(n);
  let s = "";
  for (const b of bytes) s += ALNUM[b % ALNUM.length];
  return s;
}

/**
 * Enrols and enables TOTP for a staff fixture exactly as Better Auth's /two-factor/enable + verify would store it
 * (secret and backup codes encrypted with the auth secret), and returns the secret so Playwright can compute codes.
 */
export async function enrolStaffTotp(emailIn: string, meta: RequestMeta) {
  const email = emailIn.toLowerCase();
  if (!isFixtureEmail(email)) throw notFound("User");
  const u = await db().user.findFirst({
    where: { email, deletedAt: null, staffRoles: { some: { role: { in: [...STAFF_ROLES] } } } },
    select: { id: true, email: true },
  });
  if (!u) throw notFound("User");
  const ctx = await (await getAuth()).$context;
  const key = (ctx as unknown as { secretConfig?: unknown; secret: string }).secretConfig ?? ctx.secret;
  const secret = randomString(32);
  const backupCodes = Array.from({ length: 10 }, () => {
    const c = randomString(10);
    return `${c.slice(0, 5)}-${c.slice(5)}`;
  });
  const encSecret = await symmetricEncrypt({ key: key as string, data: secret });
  const encCodes = await symmetricEncrypt({ key: key as string, data: JSON.stringify(backupCodes) });
  await db().$transaction(async (tx) => {
    await tx.twoFactor.deleteMany({ where: { userId: u.id } });
    await tx.twoFactor.create({ data: { id: randomUUID(), userId: u.id, secret: encSecret, backupCodes: encCodes, verified: true } });
    await tx.user.update({ where: { id: u.id }, data: { twoFactorEnabled: true } });
    await audit(tx, {
      actor: TEST_ACTOR,
      action: "test_support.totp_enrolled",
      entityType: "User",
      entityId: u.id,
      after: { twoFactorEnabled: true },
      meta,
    });
  });
  const b32 = base32(Buffer.from(secret, "utf8"));
  const label = encodeURIComponent(`Tenzen.shop:${u.email}`);
  return {
    userId: u.id,
    secret: b32,
    otpauthUri: `otpauth://totp/${label}?secret=${b32}&issuer=${encodeURIComponent("Tenzen.shop")}&algorithm=SHA1&digits=6&period=30`,
    backupCodes,
  };
}
