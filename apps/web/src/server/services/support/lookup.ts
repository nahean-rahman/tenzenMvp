// TKT-14 customer / record lookup (`/support/search`, 07 "Customer lookup"; F-SUPP-11). Super Admin and Support
// (`support.lookup`). At most 5 results per group; labels, statuses and the console path of the quick view only:
// no amounts (BR-TKT-11), no bank details, e-mail addresses only for users. Not audited (read).
import type { LookupResult, LookupType } from "@tenzen/shared";
import { LOOKUP_TYPE_VALUES } from "@tenzen/shared";
import { db } from "../../db";

const PER_GROUP = 5;

const link = (type: LookupType, id: string) => (type === "ticket" ? `/support/tickets/${id}` : `/support/search?type=${type}&id=${encodeURIComponent(id)}`);

export async function supportLookup(q: { q: string; types?: LookupType[] }): Promise<LookupResult> {
  const text = q.q.trim();
  const id = text.toUpperCase();
  const ci = { contains: text, mode: "insensitive" as const };
  const idMatch = { contains: id, mode: "insensitive" as const };
  const types = q.types?.length ? LOOKUP_TYPE_VALUES.filter((t) => q.types!.includes(t)) : [...LOOKUP_TYPE_VALUES];
  const run: Record<LookupType, () => Promise<LookupResult["groups"][number]["items"]>> = {
    buyer: async () =>
      (
        await db().buyerCompany.findMany({
          where: { deletedAt: null, OR: [{ publicId: idMatch }, { name: ci }] },
          select: { publicId: true, name: true, country: true },
          orderBy: [{ name: "asc" }, { id: "asc" }],
          take: PER_GROUP,
        })
      ).map((b) => ({ id: b.publicId, label: b.name, sublabel: `${b.publicId} · ${b.country}`, status: null, link: link("buyer", b.publicId) })),
    supplier: async () =>
      (
        await db().supplierCompany.findMany({
          where: { deletedAt: null, OR: [{ publicId: idMatch }, { legalName: ci }, { brandName: ci }] },
          select: { publicId: true, legalName: true, brandName: true, country: true, status: true },
          orderBy: [{ legalName: "asc" }, { id: "asc" }],
          take: PER_GROUP,
        })
      ).map((s) => ({ id: s.publicId, label: s.brandName || s.legalName, sublabel: `${s.publicId} · ${s.country}`, status: s.status, link: link("supplier", s.publicId) })),
    user: async () =>
      (
        await db().user.findMany({
          where: { deletedAt: null, OR: [{ name: ci }, { email: ci }] },
          select: { id: true, name: true, email: true, status: true },
          orderBy: [{ name: "asc" }, { id: "asc" }],
          take: PER_GROUP,
        })
      ).map((u) => ({ id: u.id, label: u.name, sublabel: u.email, status: u.status, link: link("user", u.id) })),
    order: async () =>
      (
        await db().order.findMany({
          where: { deletedAt: null, publicId: idMatch },
          select: { publicId: true, status: true },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: PER_GROUP,
        })
      ).map((o) => ({ id: o.publicId, label: `Order ${o.publicId}`, sublabel: null, status: o.status, link: link("order", o.publicId) })),
    rfq: async () =>
      (
        await db().rfq.findMany({
          where: { deletedAt: null, OR: [{ publicId: idMatch }, { title: ci }] },
          select: { publicId: true, title: true, status: true },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: PER_GROUP,
        })
      ).map((r) => ({ id: r.publicId, label: r.title, sublabel: r.publicId, status: r.status, link: link("rfq", r.publicId) })),
    inquiry: async () =>
      (
        await db().inquiry.findMany({
          where: { deletedAt: null, publicId: idMatch },
          select: { publicId: true, status: true },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: PER_GROUP,
        })
      ).map((i) => ({ id: i.publicId, label: `Inquiry ${i.publicId}`, sublabel: null, status: i.status, link: link("inquiry", i.publicId) })),
    shipment: async () =>
      (
        await db().shipment.findMany({
          where: { OR: [{ publicId: idMatch }, { trackingNumber: ci }] },
          select: { publicId: true, status: true, trackingNumber: true },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: PER_GROUP,
        })
      ).map((s) => ({ id: s.publicId, label: `Shipment ${s.publicId}`, sublabel: s.trackingNumber, status: s.status, link: link("shipment", s.publicId) })),
    ticket: async () =>
      (
        await db().ticket.findMany({
          where: { OR: [{ publicId: idMatch }, { subject: ci }] },
          select: { publicId: true, subject: true, status: true },
          orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
          take: PER_GROUP,
        })
      ).map((t) => ({ id: t.publicId, label: t.subject, sublabel: t.publicId, status: t.status, link: link("ticket", t.publicId) })),
  };
  const groups = await Promise.all(types.map(async (type) => ({ type, items: await run[type]() })));
  return { groups };
}
