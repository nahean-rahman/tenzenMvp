// INQ-01 POST /api/v1/buyer/inquiries: send an inquiry to a supplier (CTO decision D1; WF-001, WF-005…009).
// Permission `buyer.inquiries.write` (buyer Owner / Manager; the route checks it). Ownership: the inquiry belongs to
// the caller's buyer company; the supplier must be listable and the product public and owned by that supplier
// (BR-DISC-05, through the visibility module). In one transaction: Inquiry in the machine's initial state `Sent`
// (BR-INQ-02), the first Message with the attachments (uploads become `attached`), the audit row `inquiry.created`,
// D-09 inquiry flag rules (D11b) and the in-app BR-NOT-01 notification; emails are sent after commit (BR-NOT-17/18).
// M3: with FF_TRADE_HOLD on (B-70, ADR-008 §8) a matching `hold` rule holds the inquiry (`held_at`, `hold_flag_hit_id`):
// the supplier does not see it and is not notified until staff release it (ATRD-13). `threadPath` links the buyer
// thread (WF-019) once the M3 release switch is on (scope C9).
import { randomUUID } from "node:crypto";
import type { DbOrTx } from "@tenzen/db";
import { INQUIRY_DAILY_LIMITS, inquiryMachine, roleGrants, type InquiryCreateInput, type RoleCode } from "@tenzen/shared";
import { actorOf, audit, type RequestMeta } from "../audit";
import { isProductPublic, isSupplierListable, loadVisibility } from "../catalog/visibility";
import { now } from "../clock";
import { db } from "../db";
import { getFlags } from "../flags";
import { ApiError, conflict, forbidden, validationFailed } from "../http/errors";
import { dispatchNotification, flushNotificationEmails, type PendingNotificationEmail } from "../notify/registry";
import type { SessionContext } from "../session";
import { recordInquiryHits } from "./flag-rules";
import { assertInquiryUploads, attachInquiryUploads } from "./inquiry-threads";

export { INQUIRY_ATTACH_TYPE } from "./inquiry-threads";

/**
 * B-67 (b), approved D-31: at most 50 inquiries per buyer company and 5 per buyer company and supplier in any rolling
 * 24 hours. Runs in the create transaction after a per-buyer-company advisory lock, so parallel sends cannot pass the
 * cap together. 429 RATE_LIMITED with a reason and Retry-After (when the oldest inquiry in the window leaves it).
 */
async function assertInquiryDailyLimits(tx: DbOrTx, buyerCompanyId: string, supplierId: string, at: Date) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`inquiry-daily:${buyerCompanyId}`}))`;
  const since = new Date(at.getTime() - INQUIRY_DAILY_LIMITS.windowSeconds * 1000);
  const checks = [
    {
      where: { buyerCompanyId, createdAt: { gt: since } },
      limit: INQUIRY_DAILY_LIMITS.perBuyer,
      reason: "inquiry_daily_limit",
      message: `Your company can send up to ${INQUIRY_DAILY_LIMITS.perBuyer} inquiries a day.`,
    },
    {
      where: { buyerCompanyId, supplierId, createdAt: { gt: since } },
      limit: INQUIRY_DAILY_LIMITS.perBuyerSupplier,
      reason: "inquiry_supplier_daily_limit",
      message: `Your company can send up to ${INQUIRY_DAILY_LIMITS.perBuyerSupplier} inquiries a day to the same supplier. Continue in an existing inquiry instead.`,
    },
  ];
  for (const c of checks) {
    if ((await tx.inquiry.count({ where: c.where })) < c.limit) continue;
    // The window frees a slot when the oldest of the last `limit` inquiries turns 24 hours old.
    const oldest = await tx.inquiry.findFirst({
      where: c.where,
      orderBy: { createdAt: "desc" },
      skip: c.limit - 1,
      select: { createdAt: true },
    });
    const freeAt = (oldest?.createdAt.getTime() ?? at.getTime()) + INQUIRY_DAILY_LIMITS.windowSeconds * 1000;
    const wait = Math.max(1, Math.ceil((freeAt - at.getTime()) / 1000));
    throw new ApiError(
      "RATE_LIMITED",
      `${c.message} Try again later.`,
      { reason: c.reason, limit: c.limit, retryAfterSeconds: wait, nextAllowedAt: new Date(at.getTime() + wait * 1000).toISOString() },
      { "Retry-After": String(wait) },
    );
  }
}

const unavailable = (path: "supplierId" | "productId", what: string) =>
  validationFailed([{ path, code: "unavailable", message: `This ${what} is not available for inquiries.` }]);

export async function createInquiry(ctx: SessionContext, input: InquiryCreateInput, meta: RequestMeta) {
  const buyer = ctx.memberships.find((m) => m.companyKind === "buyer");
  if (!buyer || !roleGrants(`buyer.${buyer.role}` as RoleCode, "buyer.inquiries.write")) throw forbidden("missing_permission");

  const flags = await getFlags();
  if (input.quoteRequested && !flags.FF_PDP_REQUEST_QUOTE) {
    throw validationFailed([{ path: "quoteRequested", code: "not_available", message: "Quote requests are not available." }]);
  }

  const supplier = await db().supplierCompany.findUnique({
    where: { publicId: input.supplierId },
    select: { id: true, publicId: true, slug: true, legalName: true, brandName: true, status: true, verificationLevel: true, deletedAt: true },
  });
  if (!supplier) throw unavailable("supplierId", "supplier");
  // D11d integrity guard: a member of the target supplier cannot send it an inquiry.
  if (ctx.memberships.some((m) => m.companyKind === "supplier" && m.companyId === supplier.id)) {
    throw conflict("self_action", "You can't send an inquiry to your own company.");
  }
  if (!isSupplierListable(supplier)) throw unavailable("supplierId", "supplier");

  let product: { id: string; publicId: string; slug: string; name: string; category: { id: string; slug: string; name: string } } | null = null;
  if (input.productId) {
    const p = await db().product.findUnique({
      where: { publicId: input.productId },
      select: {
        id: true,
        publicId: true,
        slug: true,
        name: true,
        supplierId: true,
        status: true,
        archivedAt: true,
        deletedAt: true,
        categoryId: true,
        category: { select: { id: true, slug: true, name: true } },
        supplier: { select: { status: true, verificationLevel: true, deletedAt: true } },
      },
    });
    if (!p || p.supplierId !== supplier.id || !isProductPublic(p, p.supplier, await loadVisibility())) {
      throw unavailable("productId", "product");
    }
    product = { id: p.id, publicId: p.publicId, slug: p.slug, name: p.name, category: p.category };
  }

  // BR-FILE-03 attachments: the caller's own `inquiry_attachment` uploads in status `ready`.
  const uploadIds = input.attachmentUploadIds ?? [];
  await assertInquiryUploads(db(), ctx.user.id, uploadIds);

  const status = inquiryMachine.initial[0]!; // `sent` (BR-INQ-02)
  const at = now();
  const supplierName = supplier.brandName?.trim() || supplier.legalName;
  let emails: PendingNotificationEmail[] = [];
  const inquiry = await db().$transaction(async (tx) => {
    await assertInquiryDailyLimits(tx, buyer.companyId, supplier.id, at);
    const inq = await tx.inquiry.create({
      data: {
        id: randomUUID(),
        buyerCompanyId: buyer.companyId,
        supplierId: supplier.id,
        productId: product?.id ?? null,
        createdById: ctx.user.id,
        quantity: input.quantity ?? null,
        unit: input.unit ?? null,
        quoteRequested: input.quoteRequested === true && flags.FF_PDP_REQUEST_QUOTE,
        shareBusinessCard: input.shareBusinessCard,
        status,
        lastMessageAt: at,
      },
      select: { id: true, publicId: true, createdAt: true, status: true },
    });
    const message = await tx.message.create({
      data: {
        id: randomUUID(),
        threadType: "inquiry",
        threadId: inq.id,
        senderId: ctx.user.id,
        body: input.message,
        attachmentFileIds: uploadIds,
      },
      select: { id: true },
    });
    await attachInquiryUploads(tx, ctx.user.id, uploadIds, message.id);
    const hits = await recordInquiryHits(
      tx,
      {
        id: inq.id,
        publicId: inq.publicId,
        facts: {
          message: input.message,
          unit: input.unit ?? null,
          productId: input.productId ?? null,
          quantity: input.quantity ?? null,
          attachments: uploadIds.length,
        },
      },
      { tradeHold: flags.FF_TRADE_HOLD },
    );
    // ADR-008 §8 (FF_TRADE_HOLD on only; off, a stored hold rule was recorded as `flag` above).
    const holdHit = hits.find((h) => h.action === "hold");
    if (holdHit) await tx.inquiry.update({ where: { id: inq.id }, data: { heldAt: at, holdFlagHitId: holdHit.id } });
    await audit(tx, {
      actor: actorOf(ctx, "buyer"),
      action: "inquiry.created",
      entityType: "Inquiry",
      entityId: inq.id,
      entityPublicId: inq.publicId,
      after: {
        status,
        buyerCompanyId: buyer.companyPublicId,
        supplierId: supplier.publicId,
        productId: product?.publicId ?? null,
        quantity: input.quantity ?? null,
        unit: input.unit ?? null,
        attachmentCount: uploadIds.length,
        shareBusinessCard: input.shareBusinessCard,
        quoteRequested: input.quoteRequested === true && flags.FF_PDP_REQUEST_QUOTE,
      },
      metadata: { messageId: message.id, flagHits: hits.map((h) => h.ruleId), ...(holdHit ? { held: true } : {}) },
      meta,
    });
    // A held inquiry is not notified until staff release it (ADR-008 §8).
    if (holdHit) return inq;
    // BR-NOT-01: supplier members holding supplier.inquiries.view, active accounts only.
    const members = await tx.membership.findMany({
      where: { companyKind: "supplier", supplierCompanyId: supplier.id, user: { status: "active" } },
      select: { role: true, user: { select: { id: true, email: true } } },
    });
    const recipients = members
      .filter((m) => roleGrants(`supplier.${m.role}` as RoleCode, "supplier.inquiries.view"))
      .map((m) => ({ userId: m.user.id, email: m.user.email }));
    emails = await dispatchNotification(
      tx,
      "inquiry.received",
      recipients,
      { inquiryPublicId: inq.publicId, buyerCompanyName: buyer.companyName, productName: product?.name ?? null },
      { inquiryId: inq.publicId },
    );
    return inq;
  });
  await flushNotificationEmails(emails);

  return {
    id: inquiry.publicId,
    status: inquiry.status,
    supplier: { id: supplier.publicId, slug: supplier.slug, name: supplierName },
    product: product ? { id: product.publicId, slug: product.slug, name: product.name, category: product.category } : null,
    // The buyer inquiry thread (WF-019, D1, scope C9); unconditional since the M3 release switch was removed (T5-00).
    threadPath: `/buyer/inquiries/${inquiry.publicId}`,
    createdAt: inquiry.createdAt.toISOString(),
  };
}
