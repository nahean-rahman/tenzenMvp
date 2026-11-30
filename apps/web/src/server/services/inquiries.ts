// INQ-01 POST /api/v1/buyer/inquiries: send an inquiry to a supplier (CTO decision D1; WF-001, WF-005…009).
// Permission `buyer.inquiries.write` (buyer Owner / Manager; the route checks it). Ownership: the inquiry belongs to
// the caller's buyer company; the supplier must be listable and the product public and owned by that supplier
// (BR-DISC-05, through the visibility module). In one transaction: Inquiry in the machine's initial state `Sent`
// (BR-INQ-02), the first Message with the attachments (uploads become `attached`), the audit row `inquiry.created`,
// D-09 inquiry flag rules (D11b) and the in-app BR-NOT-01 notification; emails are sent after commit (BR-NOT-17/18).
import { randomUUID } from "node:crypto";
import { inquiryMachine, roleGrants, type InquiryCreateInput, type RoleCode } from "@tenzen/shared";
import { actorOf, audit, type RequestMeta } from "../audit";
import { isProductPublic, isSupplierListable, loadVisibility } from "../catalog/visibility";
import { now } from "../clock";
import { db } from "../db";
import { getFlags } from "../flags";
import { conflict, forbidden, validationFailed } from "../http/errors";
import { dispatchNotification, flushNotificationEmails, type PendingNotificationEmail } from "../notify/registry";
import type { SessionContext } from "../session";
import { recordInquiryHits } from "./flag-rules";

export const INQUIRY_ATTACH_TYPE = "Message";

const unavailable = (path: "supplierId" | "productId", what: string) =>
  validationFailed([{ path, code: "unavailable", message: `This ${what} is not available for inquiries.` }]);
const invalidUpload = (index: number) =>
  validationFailed([
    { path: `attachmentUploadIds.${index}`, code: "invalid_upload", message: "Attach your own completed PDF, JPG or XLSX file." },
  ]);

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
  if (uploadIds.length) {
    const files = await db().fileObject.findMany({
      where: { id: { in: uploadIds } },
      select: { id: true, ownerId: true, purpose: true, status: true, deletedAt: true, attachedId: true },
    });
    const byId = new Map(files.map((f) => [f.id, f]));
    uploadIds.forEach((id, i) => {
      const f = byId.get(id);
      if (!f || f.deletedAt || f.ownerId !== ctx.user.id || f.purpose !== "inquiry_attachment") throw invalidUpload(i);
    });
    uploadIds.forEach((id) => {
      const f = byId.get(id)!;
      if (f.status === "attached" || f.attachedId) throw conflict("upload_in_use", "A file is already attached elsewhere.");
    });
    uploadIds.forEach((id, i) => {
      if (byId.get(id)!.status !== "ready") throw invalidUpload(i);
    });
  }

  const status = inquiryMachine.initial[0]!; // `sent` (BR-INQ-02)
  const at = now();
  const supplierName = supplier.brandName?.trim() || supplier.legalName;
  let emails: PendingNotificationEmail[] = [];
  const inquiry = await db().$transaction(async (tx) => {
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
    if (uploadIds.length) {
      const attached = await tx.fileObject.updateMany({
        where: { id: { in: uploadIds }, ownerId: ctx.user.id, status: "ready", attachedId: null, deletedAt: null },
        data: { attachedType: INQUIRY_ATTACH_TYPE, attachedId: message.id, status: "attached" },
      });
      if (attached.count !== uploadIds.length) throw conflict("upload_in_use", "A file is already attached elsewhere.");
    }
    const hits = await recordInquiryHits(tx, {
      id: inq.id,
      publicId: inq.publicId,
      facts: {
        message: input.message,
        unit: input.unit ?? null,
        productId: input.productId ?? null,
        quantity: input.quantity ?? null,
        attachments: uploadIds.length,
      },
    });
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
      metadata: { messageId: message.id, flagHits: hits.map((h) => h.ruleId) },
      meta,
    });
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
    // The buyer inquiry thread ships with WF-019 in M3 (D1); until then the UI links to the supplier profile.
    threadPath: null,
    createdAt: inquiry.createdAt.toISOString(),
  };
}
