// TSUP-01..05 (T1-01): NON-PRODUCTION harness for remote Playwright runs against staging. Not a product feature.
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
  TEST_SUPPORT_SECRET_HEADER,
  inTestFixtureNamespace,
  isTestFixtureEmail,
  productImageDimensionIssue,
  type StaffRole,
  type TEST_FIXTURES,
} from "@tenzen/shared";
import { getEnv } from "@/env";
import { audit, type RequestMeta } from "../audit";
import { getAuth } from "../auth";
import { loadVisibility, publicCategoryWhere } from "../catalog/visibility";
import { now } from "../clock";
import { db } from "../db";
import { conflict, notFound, validationFailed } from "../http/errors";
import { hashPassword } from "../password";
import { driverByName, selectStorage, type DriverName, type StorageDriver, type StoredObjectRef } from "../storage";
import { hasRenditions, removeRenditions, renderRenditions, renditionRef, storeRenditions, type Rendition } from "../images/renditions";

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

type Fixture = (typeof TEST_FIXTURES)[number];
type ProductFixture = (typeof TEST_PRODUCT_FIXTURES)[number];
const SUPPLIER_MEMBER_ROLES = ["manager", "sales", "logistics", "finance", "viewer"] as const;
const BUYER_TEAM_ROLES = ["owner", "manager", "viewer"] as const;
export const DEFAULT_CATALOG_PRODUCTS = 3;

/** `<role>.<namespace>@example.test`; the role part carries the fixture kind so one namespace can hold every fixture. */
export const fixtureEmail = (role: string, namespace: string) => `${role}.${namespace}@${TEST_FIXTURE_EMAIL_DOMAIN}`;

/** One lowercase alphanumeric word unique to the namespace; every fixture product and supplier carries it (search). */
export const fixtureSearchTerm = (namespace: string) => `tsup${namespace.replace(/^ns-/, "").replace(/[^a-z0-9]/g, "")}`;

/** The namespace as a slug part (`ns-a--b-` → `ns-a-b`), so fixture slugs pass products_slug_ck. */
const slugPart = (namespace: string) => namespace.replace(/-+/g, "-").replace(/-$/, "");

const isProductFixture = (f: Fixture): f is ProductFixture => (TEST_PRODUCT_FIXTURES as readonly string[]).includes(f);

/** Supplier fixtures: owner address prefix, company status and level, case status, product names. */
const SUPPLIER_FIXTURES: Record<
  Exclude<Fixture, "buyer" | "buyer_team" | "staff">,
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
  files: { id: string; storageKey: string; image: FixtureImage }[];
}

export interface FixtureResult {
  fixture: Fixture;
  namespace: string;
  users: { id: string; email: string; role: string }[];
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
}

export async function createFixture(
  input: {
    fixture: Fixture;
    namespace: string;
    password: string;
    staffRoles?: StaffRole[];
    productCount?: number;
    categorySlug?: string;
  },
  meta: RequestMeta,
): Promise<FixtureResult> {
  const ns = input.namespace;
  const fixture = input.fixture;
  const users: FixtureResult["users"] = [];
  const companies: FixtureResult["companies"] = [];
  const products: FixtureResult["products"] = [];
  const term = fixtureSearchTerm(ns);
  const alreadyExists = () => conflict("already_exists", "This fixture already exists in the namespace. Reset the namespace first.");

  // Product fixtures store files before the transaction; plan them (and refuse a repeat) first.
  let category: { id: string; slug: string; name: string } | null = null;
  let planned: PlannedProduct[] = [];
  let storage: StorageDriver | null = null;
  const written: StoredObjectRef[] = [];
  if (isProductFixture(fixture)) {
    const owner = fixtureEmail(SUPPLIER_FIXTURES[fixture].owner, ns);
    if (await db().user.findUnique({ where: { email: owner }, select: { id: true } })) throw alreadyExists();
    category = await fixtureCategory(input.categorySlug);
    storage = selectStorage();
    const images = await fixtureProductImages();
    const names = SUPPLIER_FIXTURES[fixture].products.slice(0, fixture === "supplier_catalog" ? (input.productCount ?? DEFAULT_CATALOG_PRODUCTS) : 1);
    planned = names.map((base, i) => ({
      id: randomUUID(),
      name: `[TEST] ${base} ${term}`,
      slug: `test-${base.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${slugPart(ns)}`,
      // The last catalog product (of two or more) has a pending revision: the public page keeps the live row (BR-PRD-03).
      pendingRevisionName: fixture === "supplier_catalog" && names.length >= 2 && i === names.length - 1 ? `[TEST] Pending rename ${term}` : null,
      files: images.map((image) => {
        const id = randomUUID();
        return { id, storageKey: `public/product_image/${id}.png`, image };
      }),
    }));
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
        const mkUser = async (role: string, label: string, opts: { staffRole?: StaffRole; reportedRole?: string } = {}) => {
          const id = randomUUID();
          const email = fixtureEmail(role, ns);
          await tx.user.create({
            data: { id, email, name: `[TEST] ${label} ${ns}`, emailVerified: true, status: "active", termsAcceptedAt: now() },
          });
          await tx.account.create({ data: { id: randomUUID(), accountId: id, providerId: "credential", userId: id, password: passwordHash } });
          if (opts.staffRole) await tx.staffRoleAssignment.create({ data: { id: randomUUID(), userId: id, role: opts.staffRole } });
          users.push({ id, email, role: opts.reportedRole ?? opts.staffRole ?? role.replace(/^(buyer|supplier)-/, "") });
          return id;
        };
        const mkBuyer = async (label: string, roles: readonly (typeof BUYER_TEAM_ROLES)[number][], prefix: string) => {
          let company: { id: string; publicId: string; name: string } | null = null;
          for (const role of roles) {
            const userId = await mkUser(`${prefix}-${role}`, `Buyer ${role}`, { reportedRole: role });
            company ??= await tx.buyerCompany.create({
              data: { id: randomUUID(), name: `[TEST] ${label} ${ns} GmbH`, businessType: "importer", country: "DE", city: "Berlin", contactUserId: userId },
              select: { id: true, publicId: true, name: true },
            });
            await tx.membership.create({ data: { id: randomUUID(), userId, companyKind: "buyer", buyerCompanyId: company.id, role } });
          }
          companies.push({ id: company!.publicId, kind: "buyer", name: company!.name, verificationLevel: null, status: null, slug: null, profilePath: null });
        };

        if (fixture === "buyer") {
          await mkBuyer("Buyer", ["owner"], "buyer");
        } else if (fixture === "buyer_team") {
          await mkBuyer("Buyer team", BUYER_TEAM_ROLES, "buyer-team");
        } else if (fixture === "staff") {
          for (const role of input.staffRoles ?? []) await mkUser(`staff-${role.replace(/_/g, "-")}`, `Staff ${role}`, { staffRole: role });
        } else {
          const def = SUPPLIER_FIXTURES[fixture];
          const verified = def.level === "verified";
          const kind = fixture.replace("supplier_", "").replace(/_/g, " ");
          const ownerId = await mkUser(def.owner, "Supplier owner", { reportedRole: "owner" });
          const withCatalog = planned.length > 0;
          const company = await tx.supplierCompany.create({
            data: {
              id: randomUUID(),
              legalName: `[TEST] Supplier ${ns} ${kind} Ltd`,
              slug: `test-${fixture.replace(/_/g, "-")}-${slugPart(ns)}`,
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
          await tx.verificationCase.create({
            data: {
              id: randomUUID(),
              supplierId: company.id,
              levelRequested: "verified",
              status: verified ? "approved" : "not_started",
              ...(verified ? { submittedAt: now(), decidedAt: now(), levelGranted: "verified", decisionReason: "[TEST] fixture" } : {}),
            },
          });
          if (fixture === "supplier_team") {
            for (const role of SUPPLIER_MEMBER_ROLES) {
              const id = await mkUser(`team-${role}`, `Supplier ${role}`, { reportedRole: role });
              await tx.membership.create({ data: { id: randomUUID(), userId: id, companyKind: "supplier", supplierCompanyId: company.id, role } });
            }
          }
          companies.push({
            id: company.publicId,
            kind: "supplier",
            name: company.legalName,
            verificationLevel: company.verificationLevel,
            status: company.status,
            slug: company.slug,
            profilePath: `/s/${company.slug}-${company.publicId}`,
          });

          for (const p of planned) {
            const created = await tx.product.create({
              data: {
                id: p.id,
                supplierId: company.id,
                categoryId: category!.id,
                name: p.name,
                slug: p.slug,
                keywords: [term, "fixture"],
                description: `<p>[TEST] Fictional fixture product for automated tests (${term}). Not for sale.</p>`,
                materials: "Fictional material",
                priceType: "range",
                priceMinMinor: 450n,
                priceMaxMinor: 620n,
                currency: "USD",
                moq: 100,
                unit: "pc",
                stockType: "made_to_order",
                leadTimeMinDays: 20,
                leadTimeDays: 30,
                packaging: "Fictional carton packing",
                certifications: [],
                exportMarkets: ["US", "EU"],
                portOfLoading: "Chattogram",
                incoterms: ["FOB"],
                samplePolicy: "[TEST] Fictional sample policy.",
                status: "approved",
                publishedAt: now(),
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
              expectedState: EXPECTED_PRODUCT_STATE[fixture as ProductFixture],
            });
          }
        }
        await audit(tx, {
          actor: TEST_ACTOR,
          action: "test_support.fixture_created",
          entityType: "TestFixture",
          metadata: {
            fixture,
            namespace: ns,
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
  return { fixture, namespace: ns, users, companies, products, searchTerm: planned.length ? term : null };
}

// ---- TSUP-04 -----------------------------------------------------------------------------------------------------

/** Deletes every record of the namespace. Seed data (other addresses) is never matched; audit rows are kept. */
export async function resetNamespace(namespace: string, meta: RequestMeta) {
  const suffix = `.${namespace}@${TEST_FIXTURE_EMAIL_DOMAIN}`;
  const deleted: Record<string, number> = {};
  // Security L-6b: stored objects of deleted uploads are removed after the commit.
  const blobs: { driver: string; id: string; storageKey: string; visibility: string; purpose: string | null; mime: string }[] = [];
  // Security M-4: anything but a reserved `ns-…` namespace matches nothing (the schema refuses it too).
  if (!TEST_FIXTURE_NAMESPACE_RE.test(namespace)) return { namespace, deleted };
  await db().$transaction(
    async (tx) => {
      const users = (await tx.user.findMany({ where: { email: { endsWith: suffix } }, select: { id: true, email: true } })).filter((u) =>
        inTestFixtureNamespace(u.email, namespace),
      );
      const userIds = users.map((u) => u.id);
      const emails = users.map((u) => u.email);
      const memberships = await tx.membership.findMany({ where: { userId: { in: userIds } }, select: { buyerCompanyId: true, supplierCompanyId: true } });
      // Companies are fixture-owned only when every member is a namespace user (never touch a seeded company).
      const supplierIds = [...new Set(memberships.map((m) => m.supplierCompanyId).filter((x): x is string => !!x))];
      const buyerIds = [...new Set(memberships.map((m) => m.buyerCompanyId).filter((x): x is string => !!x))];
      const foreign = await tx.membership.findMany({
        where: { userId: { notIn: userIds }, OR: [{ supplierCompanyId: { in: supplierIds } }, { buyerCompanyId: { in: buyerIds } }] },
        select: { supplierCompanyId: true, buyerCompanyId: true },
      });
      const ownSuppliers = supplierIds.filter((id) => !foreign.some((f) => f.supplierCompanyId === id));
      const ownBuyers = buyerIds.filter((id) => !foreign.some((f) => f.buyerCompanyId === id));

      const count = async (name: string, p: Promise<{ count: number }>) => {
        deleted[name] = (deleted[name] ?? 0) + (await p).count;
      };
      await count("ImpersonationSession", tx.impersonationSession.deleteMany({ where: { OR: [{ staffId: { in: userIds } }, { targetId: { in: userIds } }] } }));
      const products = await tx.product.findMany({ where: { supplierId: { in: ownSuppliers } }, select: { id: true } });
      const productIds = products.map((p) => p.id);
      // M2 discovery runs: inquiries to or from the namespace's companies (INQ-01) with their messages, tickets the
      // namespace's users raised, and saved items of anyone that point at the namespace's products or suppliers.
      const inquiries = await tx.inquiry.findMany({
        where: { OR: [{ supplierId: { in: ownSuppliers } }, { buyerCompanyId: { in: ownBuyers } }, { createdById: { in: userIds } }] },
        select: { id: true },
      });
      const inquiryIds = inquiries.map((i) => i.id);
      await count("Message", tx.message.deleteMany({ where: { threadType: "inquiry", threadId: { in: inquiryIds } } }));
      await count("Inquiry", tx.inquiry.deleteMany({ where: { id: { in: inquiryIds } } }));
      await count("Ticket", tx.ticket.deleteMany({ where: { requesterId: { in: userIds } } }));
      await count(
        "SavedItem",
        tx.savedItem.deleteMany({
          where: {
            OR: [
              { userId: { in: userIds } },
              { itemType: "product", itemId: { in: productIds } },
              { itemType: "supplier", itemId: { in: ownSuppliers } },
            ],
          },
        }),
      );
      await count("SavedSearch", tx.savedSearch.deleteMany({ where: { userId: { in: userIds } } }));
      await count("RecentView", tx.recentView.deleteMany({ where: { OR: [{ userId: { in: userIds } }, { productId: { in: productIds } }] } }));
      await count("ProductRevision", tx.productRevision.deleteMany({ where: { productId: { in: productIds } } }));
      await count("ProductImage", tx.productImage.deleteMany({ where: { productId: { in: productIds } } }));
      await count("Product", tx.product.deleteMany({ where: { id: { in: productIds } } }));
      await count("Document", tx.document.deleteMany({ where: { OR: [{ uploadedById: { in: userIds } }, { verificationCase: { supplierId: { in: ownSuppliers } } }] } }));
      await count("VerificationCase", tx.verificationCase.deleteMany({ where: { supplierId: { in: ownSuppliers } } }));
      await count(
        "Invitation",
        tx.teamInvite.deleteMany({
          where: { OR: [{ invitedById: { in: userIds } }, { email: { endsWith: suffix } }, { supplierCompanyId: { in: ownSuppliers } }, { buyerCompanyId: { in: ownBuyers } }] },
        }),
      );
      const uploadWhere = {
        OR: [
          { ownerId: { in: userIds } },
          { companyId: { in: [...ownSuppliers, ...ownBuyers] } },
          { attachedType: "Product", attachedId: { in: productIds } },
        ],
      };
      blobs.push(...(await tx.fileObject.findMany({ where: uploadWhere, select: { driver: true, id: true, storageKey: true, visibility: true, purpose: true, mime: true } })));
      await count("Upload", tx.fileObject.deleteMany({ where: uploadWhere }));
      await count("Membership", tx.membership.deleteMany({ where: { userId: { in: userIds } } }));
      await count("SupplierCompany", tx.supplierCompany.deleteMany({ where: { id: { in: ownSuppliers } } }));
      await count("BuyerCompany", tx.buyerCompany.deleteMany({ where: { id: { in: ownBuyers } } }));
      await count("EmailOutbox", tx.emailOutbox.deleteMany({ where: { OR: emails.length ? emails.map((e) => outboxFor(e)) : [{ id: "00000000-0000-0000-0000-000000000000" }] } }));
      await count("Session", tx.session.deleteMany({ where: { userId: { in: userIds } } }));
      await count("Notification", tx.notification.deleteMany({ where: { userId: { in: userIds } } }));
      await count("User", tx.user.deleteMany({ where: { id: { in: userIds } } }));
      await audit(tx, {
        actor: TEST_ACTOR,
        action: "test_support.fixtures_reset",
        entityType: "TestFixture",
        metadata: { namespace, deleted },
        meta,
      });
    },
    { timeout: 30_000 },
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
