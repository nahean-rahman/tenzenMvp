// SINQ-08 Convert to order (T4-19; WF-045; 05 §7; BR-INQ-07; CTO D7). The supplier creates a Draft order for the
// buyer from an open inquiry; the buyer then edits, submits (ORD-03) or deletes it (ORD-04).
//
// - Who: `supplier.inquiries.write` (owner, manager, sales); the inquiry must be readable by the caller as its
//   supplier (trade-access) and writable for that company, else 404. A member of a suspended supplier company gets 403
//   `supplier_suspended` (ROLES "Suspended supplier company", B-25 off-behaviour, as SINQ-04/06/07).
// - The state change and the order insert run ONLY through order-state `convertInquiryToDraft` (T4-09) in one
//   runTradeTransaction: inquiry → `converted_order` (audit `inquiry.converted_to_order`), the Draft (audit
//   `order.created`), the buyer notice (BR-NOT-06). A second conversion finds the inquiry converted → 409.
// - Lines are the supplier's (D7): a product of the caller's company that is not archived or deleted, or a custom line
//   (null product); unit prices in the body currency, ≥ 1 minor unit. `quotation_id` links the latest non-draft head
//   quotation of the inquiry (linkage only; its status is unchanged), unless that quotation already has a live order
//   (then null: `orders_one_live_per_quotation`). `placed_by_user_id` stays null until the buyer submits (ORD-03).
// - The optional `message` becomes the first message of the order thread, in the same transaction.
import type { InquiryConvertToOrderInput } from "@tenzen/shared";
import { MONEY_MINOR_MAX, can } from "@tenzen/shared";
import type { RequestMeta } from "../audit";
import { db } from "../db";
import { getFlags } from "../flags";
import { forbidden, notFound, validationFailed, type ValidationIssue } from "../http/errors";
import type { SessionContext } from "../session";
import { inquiryParam } from "./buyer-inquiries";
import { assertNotSelfOrder } from "./order-access";
import { convertInquiryToDraft, orderCaller, type DraftLineInput } from "./order-state";
import { supplierOrderDto } from "./supplier-orders";
import { inquiryAccessSelect, supplierCanReadInquiry } from "./trade-access";
import { runTradeTransaction } from "./trade-state";

/** The caller's supplier membership and company status; 403 without one, 403 `supplier_suspended` when suspended. */
async function supplierWriter(ctx: SessionContext) {
  const m = ctx.memberships.find((x) => x.companyKind === "supplier");
  if (!m) throw forbidden("missing_permission");
  const company = await db().supplierCompany.findUnique({ where: { id: m.companyId }, select: { status: true } });
  if (!company) throw forbidden("missing_permission");
  if (company.status === "suspended") throw forbidden("supplier_suspended", "Your company is suspended, so inquiries can't be converted.");
  return m;
}

/** Body lines → order-state lines; 422 on a product that is not the caller's live product or a currency mismatch. */
async function draftLines(supplierId: string, input: InquiryConvertToOrderInput): Promise<DraftLineInput[]> {
  const issues: ValidationIssue[] = [];
  const productIds = [...new Set(input.lines.map((l) => l.productId).filter((x): x is string => !!x))];
  const products = productIds.length
    ? await db().product.findMany({
        where: { publicId: { in: productIds } },
        select: { id: true, publicId: true, supplierId: true, status: true, archivedAt: true, deletedAt: true },
      })
    : [];
  const byPublic = new Map(products.map((p) => [p.publicId, p]));
  const lines = input.lines.map((l, i) => {
    let productId: string | null = null;
    if (l.productId) {
      const p = byPublic.get(l.productId);
      if (!p || p.supplierId !== supplierId || p.deletedAt || p.archivedAt || p.status === "archived") {
        issues.push({ path: `lines.${i}.productId`, code: "invalid_product", message: "Choose one of your company's active products, or leave it empty for a custom item." });
      } else {
        productId = p.id;
      }
    }
    if (l.unitPrice.currency !== input.currency) {
      issues.push({ path: `lines.${i}.unitPrice.currency`, code: "currency_mismatch", message: `Price every line in ${input.currency}.` });
    }
    if (l.unitPrice.amountMinor < 1n) {
      issues.push({ path: `lines.${i}.unitPrice.amountMinor`, code: "too_small", message: "Enter a unit price above zero." });
    } else if (l.unitPrice.amountMinor > MONEY_MINOR_MAX) {
      // Security M4 L-5: the same bound as quotation prices (M3 L-2); line and order totals are checked by order-state.
      issues.push({ path: `lines.${i}.unitPrice.amountMinor`, code: "too_big", message: "Enter a smaller unit price." });
    }
    return {
      productId,
      name: l.name,
      specs: l.specs ? { description: l.specs } : null,
      quantity: l.quantity,
      unit: l.unit,
      unitPriceMinor: l.unitPrice.amountMinor,
    };
  });
  if (issues.length) throw validationFailed(issues);
  return lines;
}

/** D7 linkage: the latest non-draft head quotation of the inquiry by this supplier with no live order, else null. */
async function linkedQuotationId(inquiryId: string, supplierId: string): Promise<string | null> {
  const q = await db().quotation.findFirst({
    where: { inquiryId, supplierId, parentQuotationId: null, status: { not: "draft" } },
    orderBy: [{ submittedAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }, { id: "desc" }],
    select: { id: true },
  });
  if (!q) return null;
  const live = await db().order.count({ where: { quotationId: q.id, status: { notIn: ["cancelled", "rejected"] } } });
  return live ? null : q.id;
}

/** SINQ-08: 201 with the Draft (SupplierOrder) and the inquiry (`converted_order`). */
export async function convertInquiryToOrder(ctx: SessionContext, inquiryPublicId: string | undefined, input: InquiryConvertToOrderInput, meta: RequestMeta) {
  const m = await supplierWriter(ctx);
  const publicId = inquiryParam(inquiryPublicId);
  const inquiry = await db().inquiry.findUnique({ where: { publicId }, select: inquiryAccessSelect });
  if (!inquiry || !supplierCanReadInquiry(ctx, inquiry)) throw notFound("Inquiry");
  if (!can(ctx.principal, "supplier.inquiries.write", { supplierCompanyId: inquiry.supplierId }) || inquiry.supplierId !== m.companyId) {
    throw notFound("Inquiry");
  }
  const lines = await draftLines(inquiry.supplierId, input);
  const quotationId = await linkedQuotationId(inquiry.id, inquiry.supplierId);
  const caller = orderCaller(ctx, "supplier", "supplier.inquiries.write", inquiry.supplierId, meta);
  const flags = await getFlags();
  assertNotSelfOrder(ctx, inquiry.buyerCompanyId, inquiry.supplierId, flags);
  const order = await runTradeTransaction(async (t) => {
    const created = await convertInquiryToDraft(t, inquiry.id, caller, {
      currency: input.currency,
      incoterm: input.incoterm ?? null,
      paymentTerms: input.paymentTerms ?? null,
      lines,
      quotationId,
    });
    const text = input.message?.trim();
    if (text) {
      await t.tx.message.create({ data: { threadType: "order", threadId: created.id, senderId: ctx.user.id, body: text, createdAt: t.at } });
    }
    return created;
  }, { flags });
  const [dto, inq] = await Promise.all([
    supplierOrderDto(ctx, order.id),
    db().inquiry.findUniqueOrThrow({ where: { id: inquiry.id }, select: { publicId: true, status: true } }),
  ]);
  if (!dto) throw new Error("inquiry-conversion: the converted Draft must be readable by its supplier (D7)");
  return { order: dto, inquiry: { id: inq.publicId, status: inq.status } };
}
