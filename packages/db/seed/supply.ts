// M1 "Supply side" seed (docs/reviews/M1/scope.md). FICTIONAL data only (D-20). Idempotent like the rest of the
// seed: deterministic ids + createMany({ skipDuplicates }), so a second run inserts nothing. Rows that existed before
// M1 (spec 11 suppliers) get the new M1 columns through guarded updates that only touch still-empty columns, so a
// shared staging database converges on the same data as a fresh one and a re-run changes nothing.
import { createHash, randomBytes } from "node:crypto";
import type { Prisma } from "../src/generated/client";
import { SAMPLE_DOC_ID } from "./catalog";
import { SUPPLIERS } from "./data/parties";
import {
  CONSENT_POLICY_VERSION,
  HS_HEADINGS,
  HS_SUBHEADINGS,
  LEVEL3_CATEGORIES,
  M1_PRODUCTS,
  M1_SUPPLIERS,
  OWNER_DESIGNATION,
  STAFF_INVITES,
  STATE_CATEGORIES,
  SUPPLIER_TEAM_INVITES,
} from "./data/supply";
import { addDays, categoryIdsFor, employeeRangeFor, insertMany, log, NOW, slugify, uid, type Db } from "./helpers";
import { userId } from "./identity";
import { supplierUser } from "./trade";

const u = (local: string) => userId(`${local}@example.test`);
const farhana = u("farhana.akter"); // verification
const tanvir = u("tanvir.hasan"); // moderator
const superAdmin = u("super.admin");
const at = (day: number, hour = 9) =>
  new Date(addDays(NOW, day).getTime() + (hour - 9) * 3_600_000);

/**
 * An invite token hash with no known preimage: the raw token is never generated, so nobody can accept a seeded
 * invite. Random on purpose (a deterministic hash of a repo string would publish the token); the row id is
 * deterministic, so re-runs skip the row and the first hash stays.
 */
const unusableTokenHash = () => createHash("sha256").update(randomBytes(32)).digest("hex");

/** Fails loudly when a seed public ID is already held by a different row (e.g. issued by the app on staging). */
async function assertPublicIdsFree(
  db: Db,
  table: "supplier_companies" | "products" | "verification_cases" | "flag_rules",
  rows: { id: string; publicId: string }[],
): Promise<void> {
  const taken = await db.$queryRawUnsafe<{ id: string; public_id: string }[]>(
    `SELECT id::text, public_id FROM ${table} WHERE public_id = ANY($1::text[])`,
    rows.map((r) => r.publicId),
  );
  const want = new Map(rows.map((r) => [r.publicId, r.id]));
  const clash = taken.filter((t) => want.get(t.public_id) !== t.id).map((t) => t.public_id);
  if (clash.length)
    throw new Error(
      `seed: ${table} public IDs ${clash.join(", ")} already belong to other rows; seed fixtures need free IDs`,
    );
}

export async function seedSupply(db: Db): Promise<void> {
  // ---- spec 11 suppliers: M1 columns on rows seeded before M1 (no-op on a fresh database) ----------------------
  let backfilled = 0;
  for (const s of SUPPLIERS) {
    const r = await db.supplierCompany.updateMany({
      where: { id: uid(s.id), contactName: null },
      data: {
        area: s.area ?? null,
        mainProducts: s.products,
        contactName: s.owner.name,
        contactDesignation: OWNER_DESIGNATION,
        contactEmail: s.owner.email,
        onboardingStep: 8,
      },
    });
    backfilled += r.count;
  }
  if (backfilled) log("supplier M1 backfill", backfilled);

  // ---- categories: third level, one archived, one hidden (WF-065) ---------------------------------------------
  const t0 = addDays(NOW, -150);
  const cats: Prisma.CategoryCreateManyInput[] = [
    ...LEVEL3_CATEGORIES.map((c, i) => ({
      id: uid(`cat:${c.slug}`),
      name: c.name,
      slug: c.slug,
      parentId: uid(`cat:${c.parent}`),
      position: LEVEL3_CATEGORIES.slice(0, i).filter((x) => x.parent === c.parent).length,
      hsHint: `HS ${c.hs}`,
      createdAt: t0,
      updatedAt: t0,
    })),
    ...STATE_CATEGORIES.map((c, i) => ({
      id: uid(`cat:${c.slug}`),
      name: c.name,
      slug: c.slug,
      parentId: uid(`cat:${c.parent}`),
      position: 90 + i,
      status: c.status,
      visibility: c.visibility,
      archivedAt: c.status === "archived" ? addDays(NOW, -30) : null,
      description:
        c.status === "archived"
          ? "Archived sample sub-category (no live products)."
          : "Hidden sample sub-category (not in public navigation).",
      createdAt: t0,
      updatedAt: c.status === "archived" ? addDays(NOW, -30) : t0,
    })),
  ];
  await insertMany("categories (M1)", cats, (rows) =>
    db.category.createMany({ skipDuplicates: true, data: rows }),
  );

  // ---- HS headings + subheadings with duty notes, and their category mappings (WF-066) ----------------------
  const hsRows: { code: string; parent: string; description: string; eu?: string; us?: string }[] =
    [...HS_HEADINGS, ...HS_SUBHEADINGS];
  await insertMany("hs codes (M1)", hsRows, (rows) =>
    db.hsCode.createMany({
      skipDuplicates: true,
      data: rows.map((h) => ({
        id: uid(`hs:${h.code}`),
        code: h.code,
        level: h.code.includes(".") ? ("subheading" as const) : ("heading" as const),
        description: h.description,
        dutyNotesEu: h.eu ?? null,
        dutyNotesUs: h.us ?? null,
        parentId: uid(`hs:${h.parent}`),
        createdAt: t0,
        updatedAt: t0,
      })),
    }),
  );
  await insertMany("category hs mappings (M1)", LEVEL3_CATEGORIES, (rows) =>
    db.categoryHsCode.createMany({
      skipDuplicates: true,
      data: rows.map((c) => ({
        id: uid(`cathts:${c.slug}:${c.hs}`),
        categoryId: uid(`cat:${c.slug}`),
        hsCodeId: uid(`hs:${c.hs}`),
        isPrimary: true,
        createdAt: t0,
        updatedAt: t0,
      })),
    }),
  );

  // ---- suppliers in every verification state ------------------------------------------------------------------
  await assertPublicIdsFree(
    db,
    "supplier_companies",
    M1_SUPPLIERS.map((s) => ({ id: uid(s.id), publicId: s.id })),
  );
  await assertPublicIdsFree(
    db,
    "verification_cases",
    M1_SUPPLIERS.map((s) => ({ id: uid(s.caseId), publicId: s.caseId })),
  );
  const ownerOf = (sid: string) => {
    const m = M1_SUPPLIERS.find((s) => s.id === sid);
    return m ? userId(m.owner.email) : supplierUser(sid);
  };
  const createdOf = (s: (typeof M1_SUPPLIERS)[number]) => addDays(NOW, (s.submittedDay ?? -1) - 3);
  await insertMany("supplier companies (M1)", M1_SUPPLIERS, (rows) =>
    db.supplierCompany.createMany({
      skipDuplicates: true,
      data: rows.map((s) => ({
        id: uid(s.id),
        publicId: s.id,
        legalName: s.legalName,
        slug: s.slug,
        companyType: s.type,
        establishedYear: s.since,
        employeeCount: s.staff,
        employeeRange: employeeRangeFor(s.staff),
        country: "BD",
        division: s.division,
        district: s.district,
        area: s.area,
        postcode: s.postcode,
        address: `${s.area}, ${s.district}`,
        registrationNo: s.onboardingDone ? `C-${118000 + Number(s.id.slice(4))}` : null,
        mainCategories: categoryIdsFor(s.categories),
        mainProducts: s.products,
        exportMarkets: s.markets,
        certifications: [],
        about: s.onboardingDone
          ? `${s.legalName} (fictional sample company) makes ${s.products.join(", ").toLowerCase()} in ${s.district}, Bangladesh.`
          : null,
        photoUrls: [],
        verificationLevel: s.level,
        status: s.level === "unverified" ? ("pending" as const) : ("active" as const),
        contactVisibility: "buyers_only" as const,
        contactName: s.owner.name,
        contactDesignation: s.owner.designation,
        contactEmail: s.owner.email,
        onboardingStep: s.onboardingStep,
        onboardingCompletedAt: s.onboardingDone ? createdOf(s) : null,
        createdAt: createdOf(s),
        updatedAt: addDays(NOW, s.submittedDay ?? -1),
      })),
    }),
  );
  await insertMany("memberships (M1 owners)", M1_SUPPLIERS, (rows) =>
    db.membership.createMany({
      skipDuplicates: true,
      data: rows.map((s) => ({
        id: uid(`mem:${s.owner.email}`),
        userId: userId(s.owner.email),
        companyKind: "supplier" as const,
        supplierCompanyId: uid(s.id),
        role: "owner" as const,
        createdAt: createdOf(s),
        updatedAt: createdOf(s),
      })),
    }),
  );

  await insertMany("verification cases (M1)", M1_SUPPLIERS, (rows) =>
    db.verificationCase.createMany({
      skipDuplicates: true,
      data: rows.map((s): Prisma.VerificationCaseCreateManyInput => {
        const sub = s.submittedDay;
        const st = s.caseStatus;
        const staffOn =
          st === "in_review" || st === "resubmitted" || st === "escalated" || st === "rejected";
        return {
          id: uid(s.caseId),
          publicId: s.caseId,
          supplierId: uid(s.id),
          levelRequested: s.levelRequested,
          status: st,
          assignedToId: staffOn ? farhana : null,
          submittedAt: sub === undefined ? null : at(sub),
          infoRequestedAt: st === "resubmitted" && sub !== undefined ? at(sub + 3) : null,
          infoRequestTemplate: s.extra?.infoRequestTemplate ?? null,
          infoRequestMessage: s.extra?.infoRequestMessage ?? null,
          resubmittedAt: st === "resubmitted" && sub !== undefined ? at(sub + 6) : null,
          resubmissionNote: s.extra?.resubmissionNote ?? null,
          // SUP-1021 was approved before its legal-field change (BR-VER-08); the decision stays on the case.
          decidedAt:
            st === "rejected" && sub !== undefined
              ? at(sub + 4)
              : s.extra?.pendingChanges
                ? at(-55)
                : null,
          decidedById: st === "rejected" || s.extra?.pendingChanges ? farhana : null,
          decisionReason: s.extra?.decisionReason ?? null,
          levelGranted: s.extra?.pendingChanges ? s.level : null,
          escalatedAt: st === "escalated" && sub !== undefined ? at(sub + 5) : null,
          escalatedToId: st === "escalated" ? superAdmin : null,
          escalationReason: s.extra?.escalationReason ?? null,
          pendingChanges:
            (s.extra?.pendingChanges as Prisma.InputJsonValue | undefined) ?? undefined,
          createdAt: createdOf(s),
          updatedAt: addDays(NOW, s.extra?.pendingChanges ? -2 : (sub ?? -1)),
        };
      }),
    }),
  );
  // Databases seeded before the fix hold SUP-1021's re-review changes under keys VCASE-07 never applied (`address`,
  // `registrationNo`); converge them on the SUP-02 format once. Guarded on a legacy key, so a re-run changes nothing.
  let repaired = 0;
  for (const s of M1_SUPPLIERS) {
    if (!s.extra?.pendingChanges) continue;
    const row = await db.verificationCase.findUnique({
      where: { id: uid(s.caseId) },
      select: { status: true, pendingChanges: true },
    });
    const held = row?.pendingChanges as Record<string, unknown> | null | undefined;
    if (row?.status !== "in_review" || !held || !("address" in held || "registrationNo" in held)) continue;
    await db.verificationCase.update({
      where: { id: uid(s.caseId) },
      data: { pendingChanges: s.extra.pendingChanges as Prisma.InputJsonValue },
    });
    repaired += 1;
  }
  if (repaired) log("pending changes repaired", repaired);

  const docs: Prisma.DocumentCreateManyInput[] = [];
  for (const s of M1_SUPPLIERS) {
    const sub = s.submittedDay ?? -1;
    for (const doc of s.docs) {
      const reviewed = doc.status !== "pending_review" && doc.status !== "not_uploaded";
      docs.push({
        id: uid(`doc:${s.id}:${doc.kind}`),
        ownerType: "supplier_company",
        ownerId: uid(s.id),
        verificationCaseId: uid(s.caseId),
        kind: doc.kind,
        fileObjectId: SAMPLE_DOC_ID,
        fileName: `${doc.kind.replace(/_/g, "-")}-${s.slug}.pdf`,
        sizeBytes: 640,
        number: doc.number ?? null,
        issuer: doc.issuer ?? null,
        issuedAt:
          doc.kind === "trade_license" || doc.kind === "erc"
            ? new Date(
                doc.rejectReasonCode === "expired"
                  ? "2024-07-01T00:00:00Z"
                  : "2025-07-01T00:00:00Z",
              )
            : null,
        expiresAt:
          doc.kind === "trade_license" || doc.kind === "erc"
            ? new Date(
                doc.rejectReasonCode === "expired"
                  ? "2025-06-30T00:00:00Z"
                  : "2027-06-30T00:00:00Z",
              )
            : null,
        status: doc.status,
        reviewerId: reviewed ? farhana : null,
        reviewedAt: reviewed ? at(sub + 2) : null,
        rejectReasonCode: doc.rejectReasonCode ?? null,
        comment: doc.comment ?? null,
        visibility: doc.status === "approved" ? "buyers" : "private",
        uploadedById: userId(s.owner.email),
        createdAt: at(sub - 1),
        updatedAt: at(reviewed ? sub + 2 : sub - 1),
      });
    }
  }
  // Catalog / brochure files on a public profile (05 §3, BR-FILE-07) and product documents (05 §6 step 2).
  docs.push(
    {
      id: uid("doc:SUP-1001:catalog"),
      ownerType: "supplier_company",
      ownerId: uid("SUP-1001"),
      kind: "catalog",
      fileObjectId: SAMPLE_DOC_ID,
      fileName: "rupsha-jute-catalog-2026.pdf",
      sizeBytes: 640,
      status: "approved",
      visibility: "public",
      uploadedById: supplierUser("SUP-1001"),
      createdAt: at(-40),
      updatedAt: at(-40),
    },
    {
      id: uid("doc:PRD-6303:spec_sheet"),
      ownerType: "product",
      ownerId: uid("PRD-6303"),
      kind: "spec_sheet",
      fileObjectId: SAMPLE_DOC_ID,
      fileName: "placemat-spec-sheet.pdf",
      sizeBytes: 640,
      status: "pending_review",
      visibility: "buyers",
      uploadedById: supplierUser("SUP-1001"),
      createdAt: at(-2),
      updatedAt: at(-2),
    },
    {
      id: uid("doc:PRD-6307:test_report"),
      ownerType: "product",
      ownerId: uid("PRD-6307"),
      kind: "test_report",
      fileObjectId: SAMPLE_DOC_ID,
      fileName: "card-holder-material-test.pdf",
      sizeBytes: 640,
      status: "pending_review",
      visibility: "private",
      uploadedById: supplierUser("SUP-1004"),
      createdAt: at(-8),
      updatedAt: at(-8),
    },
  );
  await insertMany("documents (M1)", docs, (rows) =>
    db.document.createMany({ skipDuplicates: true, data: rows }),
  );

  // ---- registration consents (05 §1 step 8) for every supplier that finished onboarding --------------------
  const done = [
    ...SUPPLIERS.map((s) => ({ id: s.id, owner: supplierUser(s.id), at: addDays(NOW, -120) })),
    ...M1_SUPPLIERS.filter((s) => s.onboardingDone).map((s) => ({
      id: s.id,
      owner: userId(s.owner.email),
      at: createdOf(s),
    })),
  ];
  const kinds = ["supplier_agreement", "prohibited_items", "data_processing"] as const;
  const consents = done.flatMap((s) =>
    kinds.map((kind) => ({
      id: uid(`consent:${s.id}:${kind}:${CONSENT_POLICY_VERSION}`),
      supplierId: uid(s.id),
      kind,
      policyVersion: CONSENT_POLICY_VERSION,
      acceptedById: s.owner,
      acceptedAt: s.at,
      createdAt: s.at,
    })),
  );
  await insertMany("supplier consents", consents, (rows) =>
    db.supplierConsent.createMany({ skipDuplicates: true, data: rows }),
  );

  // ---- products in every moderation state (08 §F) ------------------------------------------------------------
  await assertPublicIdsFree(
    db,
    "products",
    M1_PRODUCTS.map((p) => ({ id: uid(p.id), publicId: p.id })),
  );
  await insertMany("products (M1)", M1_PRODUCTS, (rows) =>
    db.product.createMany({
      skipDuplicates: true,
      data: rows.map((p) => ({
        id: uid(p.id),
        publicId: p.id,
        supplierId: uid(p.supplier),
        categoryId: uid(`cat:${p.sub}`),
        name: p.name,
        slug: slugify(p.name).slice(0, 80),
        sku: p.sku,
        keywords: p.keywords,
        description: p.description,
        attributes: {},
        materials: p.materials,
        priceType: "range" as const,
        priceMinMinor: BigInt(p.min),
        priceMaxMinor: BigInt(p.max),
        currency: "USD",
        moq: p.moq,
        unit: p.unit,
        stockType: "made_to_order" as const,
        leadTimeDays: p.lead,
        certifications: [],
        exportMarkets: [],
        portOfLoading: "Chattogram",
        incoterms: ["FOB"],
        status: p.status,
        archivedFromStatus: p.archivedFrom ?? null,
        archivedAt: p.status === "archived" ? at(-20) : null,
        publishedAt: p.archivedFrom === "approved" ? at(p.revision?.reviewedDay ?? -78) : null,
        createdAt: at((p.revision?.submittedDay ?? -1) - 1),
        updatedAt: at(
          p.status === "archived"
            ? -20
            : (p.revision?.reviewedDay ?? p.revision?.submittedDay ?? -1),
        ),
      })),
    }),
  );
  const revs = M1_PRODUCTS.filter((p) => p.revision).map((p) => {
    const r = p.revision!;
    return {
      id: uid(`rev:${p.id}:1`),
      productId: uid(p.id),
      revisionNo: 1,
      snapshot: { name: p.name, priceMinMinor: p.min, priceMaxMinor: p.max, moq: p.moq },
      status: r.status,
      submittedById: supplierUser(p.supplier),
      submittedAt: at(r.submittedDay),
      reviewedById: r.reviewedDay === undefined ? null : tanvir,
      reviewedAt: r.reviewedDay === undefined ? null : at(r.reviewedDay),
      reasonCode: r.reasonCode ?? null,
      comments: (r.comments as Prisma.InputJsonValue | undefined) ?? undefined,
      createdAt: at(r.submittedDay),
      updatedAt: at(r.reviewedDay ?? r.submittedDay),
    };
  });
  await insertMany("product revisions (M1)", revs, (rows) =>
    db.productRevision.createMany({ skipDuplicates: true, data: rows }),
  );
  const images = M1_PRODUCTS.flatMap((p) =>
    [0, 1].map((n) => ({
      id: uid(`img:${p.id}:${n}`),
      productId: uid(p.id),
      url: `/sample/${p.top}.svg`,
      position: n,
      alt: `Sample image for ${p.name}`,
      isSample: true,
      createdAt: t0,
      updatedAt: t0,
    })),
  );
  await insertMany("product images (M1)", images, (rows) =>
    db.productImage.createMany({ skipDuplicates: true, data: rows }),
  );

  // ---- moderation appeal on the rejected branded tote (WF-043, FF_MODERATION_APPEALS) ------------------------
  await db.moderationAppeal.createMany({
    skipDuplicates: true,
    data: [
      {
        id: uid("appeal:PRD-6304:1"),
        productId: uid("PRD-6304"),
        supplierId: uid("SUP-1001"),
        productRevisionId: uid("rev:PRD-6304:1"),
        reason:
          "The logo belongs to a club that ordered the bags from us. Their authorization letter and trademark certificate are attached.",
        attachmentFileIds: [SAMPLE_DOC_ID],
        status: "submitted",
        submittedById: supplierUser("SUP-1001"),
        submittedAt: at(-1),
        decisionDueAt: at(1),
        createdAt: at(-1),
        updatedAt: at(-1),
      },
    ],
  });
  log("moderation appeals", 1);

  // ---- flagging rules (WF-090) and rule hits (WF-063/064) ----------------------------------------------------
  const rules: Prisma.FlagRuleCreateManyInput[] = [
    {
      id: uid("FR-0004"),
      publicId: "FR-0004",
      name: "Prohibited words",
      description: "Title or description contains a blocked term.",
      target: "product",
      conditions: {
        any: [{ field: "title|description", op: "contains_any", list: "prohibited_terms" }],
      },
      action: "hold",
      severity: "high",
      createdById: tanvir,
    },
    {
      id: uid("FR-0005"),
      publicId: "FR-0005",
      name: "Brand keywords",
      description: "Matches the protected brand list.",
      target: "product",
      conditions: {
        any: [{ field: "title|description|image_text", op: "matches_list", list: "brands" }],
      },
      action: "flag",
      severity: "medium",
      createdById: tanvir,
    },
    {
      id: uid("FR-0006"),
      publicId: "FR-0006",
      name: "Off-platform contact",
      description:
        "Phone number or e-mail in a first message. Warn sender needs FF_FLAG_RULE_EXTRAS.",
      target: "message",
      conditions: { any: [{ field: "body", op: "contains_contact" }] },
      action: "warn",
      severity: "low",
      enabled: false,
      createdById: farhana,
    },
  ];
  await assertPublicIdsFree(
    db,
    "flag_rules",
    rules.map((r) => ({ id: r.id!, publicId: r.publicId! })),
  );
  await insertMany("flag rules (M1)", rules, (rows) =>
    db.flagRule.createMany({ skipDuplicates: true, data: rows }),
  );
  const hits: Prisma.FlagHitCreateManyInput[] = [
    {
      id: uid("hit:PRD-6303:FR-0003"),
      ruleId: uid("FR-0003"),
      targetType: "product",
      targetId: uid("PRD-6303"),
      productId: uid("PRD-6303"),
      productRevisionId: uid("rev:PRD-6303:1"),
      supplierId: uid("SUP-1001"),
      action: "flag",
      severity: "high",
      reason: "Price is 41% of the category median",
      details: { priceVsCategoryMedianPct: 41 },
      status: "open",
      createdAt: at(-2),
      updatedAt: at(-2),
    },
    {
      id: uid("hit:PRD-6304:FR-0005"),
      ruleId: uid("FR-0005"),
      targetType: "product",
      targetId: uid("PRD-6304"),
      productId: uid("PRD-6304"),
      productRevisionId: uid("rev:PRD-6304:1"),
      supplierId: uid("SUP-1001"),
      action: "flag",
      severity: "medium",
      reason: "Image text matches the protected brand list",
      matched: "sample club crest",
      status: "actioned",
      resolvedById: tanvir,
      resolvedAt: at(-5),
      resolutionNote: "Rejected the listing (IP concern).",
      createdAt: at(-10),
      updatedAt: at(-5),
    },
    {
      id: uid("hit:SUP-1014:FR-0001"),
      ruleId: uid("FR-0001"),
      targetType: "supplier",
      targetId: uid("SUP-1014"),
      supplierId: uid("SUP-1014"),
      action: "flag",
      severity: "low",
      reason: "Unverified for more than 14 days",
      status: "open",
      createdAt: at(-3),
      updatedAt: at(-3),
    },
  ];
  await insertMany("flag hits", hits, (rows) =>
    db.flagHit.createMany({ skipDuplicates: true, data: rows }),
  );

  // ---- staff internal notes (06 §4-5) ------------------------------------------------------------------------
  const notes: Prisma.InternalNoteCreateManyInput[] = [
    {
      id: uid("note:SUP-1014:1"),
      supplierId: uid("SUP-1014"),
      authorId: farhana,
      authorRole: "verification",
      body: "Co-op of 40 weavers; the owner prefers phone follow-up in Bangla. Sample note (fictional).",
      createdAt: at(-6),
      updatedAt: at(-6),
    },
    {
      id: uid("note:VC-311:1"),
      supplierId: uid("SUP-1014"),
      verificationCaseId: uid("VC-311"),
      authorId: farhana,
      authorRole: "verification",
      body: "Trade licence checked against the Pourashava register. Waiting for a utility bill for the factory address.",
      createdAt: at(-3),
      updatedAt: at(-3),
    },
    {
      id: uid("note:VC-314:1"),
      supplierId: uid("SUP-1017"),
      verificationCaseId: uid("VC-314"),
      authorId: farhana,
      authorRole: "verification",
      body: "Licence number matches the entered value. TIN and ownership still to review.",
      createdAt: at(-2),
      updatedAt: at(-2),
    },
    {
      id: uid("note:VC-317:1"),
      supplierId: uid("SUP-1020"),
      verificationCaseId: uid("VC-317"),
      authorId: farhana,
      authorRole: "verification",
      body: "Escalated: partner count differs between the deed and the licence.",
      createdAt: at(-7),
      updatedAt: at(-7),
    },
  ];
  await insertMany("internal notes", notes, (rows) =>
    db.internalNote.createMany({ skipDuplicates: true, data: rows }),
  );

  // ---- staff invites (M-8, AUSR-09/11/12) and supplier team invites (TEAM-02/05/07) --------------------------
  const invites: Prisma.TeamInviteCreateManyInput[] = [
    ...STAFF_INVITES.map((i) => ({
      id: uid(`invite:${i.key}`),
      email: i.email,
      staffRole: i.staffRole,
      staffRoles: [i.staffRole],
      tokenHash: unusableTokenHash(),
      status: i.status,
      invitedById: superAdmin,
      expiresAt: at(i.expiresDay),
      lastSentAt: at(i.sentDay),
      revokedAt: i.status === "revoked" ? at(-1) : null,
      createdAt: at(i.sentDay),
      updatedAt: at(i.status === "revoked" ? -1 : i.sentDay),
    })),
    ...SUPPLIER_TEAM_INVITES.map((i) => ({
      id: uid(`invite:${i.key}`),
      companyKind: "supplier" as const,
      supplierCompanyId: uid(i.supplier),
      email: i.email,
      role: i.role,
      tokenHash: unusableTokenHash(),
      status: i.status,
      invitedById: ownerOf(i.supplier),
      expiresAt: at(i.expiresDay),
      lastSentAt: at(i.sentDay),
      createdAt: at(i.sentDay),
      updatedAt: at(i.sentDay),
    })),
  ];
  await insertMany("invites (staff + supplier)", invites, (rows) =>
    db.teamInvite.createMany({ skipDuplicates: true, data: rows }),
  );

  // ---- audit rows for the seeded state changes (append-only; deterministic ids) ------------------------------
  const audit: Prisma.AuditLogCreateManyInput[] = [];
  const add = (
    key: string,
    actorId: string,
    actorRole: string,
    action: string,
    entityType: string,
    entityId: string,
    entityPublicId: string | null,
    after: unknown,
    createdAt: Date,
  ) =>
    audit.push({
      id: uid(`audit:m1:${key}`),
      actorId,
      actorRole,
      action,
      entityType,
      entityId,
      entityPublicId,
      after: after as Prisma.InputJsonValue,
      metadata: { seed: true, fictional: true },
      createdAt,
    });
  for (const s of M1_SUPPLIERS) {
    const sub = s.submittedDay;
    const vc = uid(s.caseId);
    const owner = userId(s.owner.email);
    add(
      `${s.caseId}:created`,
      owner,
      "supplier:owner",
      "verification.case_created",
      "verification_case",
      vc,
      s.caseId,
      { status: "not_started" },
      createdOf(s),
    );
    if (sub === undefined) continue;
    add(
      `${s.caseId}:submitted`,
      owner,
      "supplier:owner",
      "verification.submitted",
      "verification_case",
      vc,
      s.caseId,
      { status: "submitted", levelRequested: s.levelRequested },
      at(sub),
    );
    if (s.caseStatus === "submitted") continue;
    add(
      `${s.caseId}:in_review`,
      farhana,
      "verification",
      "verification.review_started",
      "verification_case",
      vc,
      s.caseId,
      { status: "in_review" },
      at(sub + 1),
    );
    if (s.caseStatus === "resubmitted") {
      add(
        `${s.caseId}:info`,
        farhana,
        "verification",
        "verification.info_requested",
        "verification_case",
        vc,
        s.caseId,
        { status: "info_requested" },
        at(sub + 3),
      );
      add(
        `${s.caseId}:resub`,
        owner,
        "supplier:owner",
        "verification.resubmitted",
        "verification_case",
        vc,
        s.caseId,
        { status: "resubmitted" },
        at(sub + 6),
      );
    }
    if (s.caseStatus === "rejected")
      add(
        `${s.caseId}:rejected`,
        farhana,
        "verification",
        "verification.rejected",
        "verification_case",
        vc,
        s.caseId,
        { status: "rejected", reason: s.extra?.decisionReason },
        at(sub + 4),
      );
    if (s.caseStatus === "escalated")
      add(
        `${s.caseId}:escalated`,
        farhana,
        "verification",
        "verification.escalated",
        "verification_case",
        vc,
        s.caseId,
        { status: "escalated", escalatedTo: "super_admin" },
        at(sub + 5),
      );
    if (s.extra?.pendingChanges) {
      add(
        `${s.caseId}:approved`,
        farhana,
        "verification",
        "verification.approved",
        "verification_case",
        vc,
        s.caseId,
        { status: "approved", level: s.level },
        at(-55),
      );
      add(
        `${s.caseId}:legal_change`,
        owner,
        "supplier:owner",
        "verification.legal_fields_changed",
        "verification_case",
        vc,
        s.caseId,
        { status: "in_review", fields: Object.keys(s.extra.pendingChanges) },
        at(-2),
      );
    }
  }
  for (const p of M1_PRODUCTS) {
    const r = p.revision;
    const pid = uid(p.id);
    const owner = supplierUser(p.supplier);
    add(
      `${p.id}:created`,
      owner,
      "supplier:owner",
      "product.created",
      "product",
      pid,
      p.id,
      { status: "draft" },
      at((r?.submittedDay ?? -1) - 1),
    );
    if (!r) continue;
    add(
      `${p.id}:submitted`,
      owner,
      "supplier:owner",
      "product.submitted",
      "product",
      pid,
      p.id,
      { status: "pending_review" },
      at(r.submittedDay),
    );
    if (r.reviewedDay !== undefined)
      add(
        `${p.id}:decided`,
        tanvir,
        "moderator",
        `product.${r.status}`,
        "product",
        pid,
        p.id,
        { status: r.status, reasonCode: r.reasonCode },
        at(r.reviewedDay),
      );
    if (p.status === "archived")
      add(
        `${p.id}:archived`,
        owner,
        "supplier:owner",
        "product.archived",
        "product",
        pid,
        p.id,
        { status: "archived", from: p.archivedFrom },
        at(-20),
      );
  }
  add(
    "PRD-6304:appeal",
    supplierUser("SUP-1001"),
    "supplier:owner",
    "product.appeal_submitted",
    "moderation_appeal",
    uid("appeal:PRD-6304:1"),
    "PRD-6304",
    { status: "submitted" },
    at(-1),
  );
  for (const i of STAFF_INVITES) {
    add(
      `${i.key}:invited`,
      superAdmin,
      "super_admin",
      "staff.invited",
      "invitation",
      uid(`invite:${i.key}`),
      null,
      { email: i.email, staffRole: i.staffRole },
      at(i.sentDay),
    );
    if (i.status === "revoked")
      add(
        `${i.key}:revoked`,
        superAdmin,
        "super_admin",
        "staff.invite_revoked",
        "invitation",
        uid(`invite:${i.key}`),
        null,
        { status: "revoked" },
        at(-1),
      );
  }
  add(
    "cat:terracotta:archived",
    tanvir,
    "moderator",
    "category.archived",
    "category",
    uid("cat:terracotta-decor"),
    null,
    { status: "archived" },
    addDays(NOW, -30),
  );
  await insertMany("audit log rows (M1)", audit, (rows) =>
    db.auditLog.createMany({ skipDuplicates: true, data: rows }),
  );
}
