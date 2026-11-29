// ONB-01: buyer onboarding (WF-132). Creates the buyer company and the caller's Owner membership in one
// transaction with audit rows, and makes the new buyer workspace active.
import { Prisma, writeAudit } from "@tenzen/db";
import { workspacesFor, type BuyerOnboardingInput, type Workspace } from "@tenzen/shared";
import { db } from "../db";
import { conflict, forbidden, validationFailed } from "../http/errors";
import type { SessionContext } from "../session";
import { membershipDto } from "./me";

type BuyerCompanyRow = Prisma.BuyerCompanyGetPayload<object>;

export function buyerCompanyDto(c: BuyerCompanyRow) {
  return {
    id: c.publicId,
    name: c.name,
    businessType: c.businessType,
    industry: c.industry,
    website: c.website,
    size: c.size,
    country: c.country,
    region: c.region,
    city: c.city ?? "",
    address: c.address,
    contactName: c.contactName ?? "",
    contactPhone: c.contactPhone ?? "",
    contactEmail: c.contactEmail ?? "",
    annualVolumeRange: c.annualVolumeRange,
    sourcingCategoryIds: c.sourcingCategories,
    targetMarkets: c.targetMarkets,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  };
}

/**
 * The workspace a new buyer Owner lands in, built by the shared `workspacesFor` (D-13) so its label, role label and
 * home path always match ME-01 and the switcher (review M0 N1).
 */
export function onboardedBuyerWorkspace(company: { publicId: string; name: string }): Workspace {
  const ws = workspacesFor({
    memberships: [{ companyKind: "buyer", companyPublicId: company.publicId, companyName: company.name, role: "owner" }],
    staffRoles: [],
  }).find((w) => w.kind === "buyer");
  if (!ws) throw new Error("workspacesFor returned no buyer workspace for a buyer membership");
  return ws;
}

export async function onboardBuyer(
  ctx: SessionContext,
  input: BuyerOnboardingInput,
  meta: { ip: string | null; userAgent: string | null },
) {
  // BR-ACC-05 (proposed, B-29): staff accounts hold no company membership. Enforced only while FF_STAFF_NO_COMPANY
  // is on (CLAUDE.md: proposed rules sit behind a flag that is off by default).
  if (ctx.isStaff && ctx.rules.staffNoCompany) throw forbidden("staff_account", "Staff accounts can't create a buyer company.");
  if (ctx.memberships.some((m) => m.companyKind === "buyer")) {
    throw conflict("already_exists", "You already belong to a buyer company.");
  }
  const categoryIds = [...new Set(input.sourcing?.categoryIds ?? [])];
  if (categoryIds.length > 0) {
    const found = await db().category.count({
      where: { id: { in: categoryIds }, status: "active", visibility: "public" },
    });
    if (found !== categoryIds.length) {
      throw validationFailed([
        { path: "sourcing.categoryIds", code: "unknown_category", message: "Choose categories from the list." },
      ]);
    }
  }

  try {
    return await db().$transaction(async (tx) => {
      const company = await tx.buyerCompany.create({
        data: {
          name: input.company.name,
          businessType: input.company.businessType,
          industry: input.company.industry ?? null,
          website: input.company.website ?? null,
          size: input.company.size ?? null,
          country: input.location.country,
          region: input.location.region ?? null,
          city: input.location.city,
          address: input.location.address ?? null,
          contactUserId: ctx.user.id,
          contactName: input.contact.contactName,
          contactJobTitle: input.contact.jobTitle ?? null,
          contactPhone: input.contact.phone,
          contactEmail: input.contact.email.toLowerCase(),
          annualVolumeRange: input.sourcing?.annualVolumeRange ?? null,
          sourcingCategories: categoryIds,
          targetMarkets: [...new Set(input.sourcing?.targetMarkets ?? [])],
        },
      });
      const membership = await tx.membership.create({
        data: { userId: ctx.user.id, companyKind: "buyer", buyerCompanyId: company.id, role: "owner" },
      });
      const workspace = onboardedBuyerWorkspace(company);
      await tx.session.update({ where: { id: ctx.session.id }, data: { activeWorkspace: workspace.key } });

      const actor = { id: ctx.user.id, role: "buyer:owner" };
      await writeAudit(tx, {
        actor,
        action: "buyer_company.created",
        entityType: "BuyerCompany",
        entityId: company.id,
        entityPublicId: company.publicId,
        after: buyerCompanyDto(company),
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
      await writeAudit(tx, {
        actor,
        action: "membership.created",
        entityType: "Membership",
        entityId: membership.id,
        entityPublicId: company.publicId,
        after: { userId: ctx.user.id, companyKind: "buyer", role: "owner" },
        ip: meta.ip,
        userAgent: meta.userAgent,
      });

      const membershipInfo = {
        id: membership.id,
        companyKind: "buyer" as const,
        companyId: company.id,
        companyPublicId: company.publicId,
        companyName: company.name,
        role: "owner" as const,
        companyStatus: "active",
        verificationLevel: null,
      };
      return { company: buyerCompanyDto(company), membership: membershipDto(membershipInfo), workspace };
    });
  } catch (e) {
    // Unique (user_id, company_kind): a concurrent onboarding already created the membership.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      throw conflict("already_exists", "You already belong to a buyer company.");
    }
    throw e;
  }
}
