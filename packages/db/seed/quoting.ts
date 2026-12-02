// M3 quoting seed (T3-05, docs/reviews/M3/scope.md §5, spec 11, D-20). FICTIONAL inquiries, RFQs, quotations, one
// order created on accept, one open manual trade flag, and the audit rows for every seeded state change.
//
// Every status below is reachable through docs/WORKFLOWS.md with the M3 flags off (ADR-008), and the entities agree
// with each other: an RFQ with a submitted quotation is at least Quotes Received; the Awarded RFQ has exactly one
// Accepted quotation, its other open quotation is Not Selected, and the order created from it is Pending Supplier
// Acceptance; quotation revisions are a head row (`QT-<n>`, current version, live status) plus a frozen snapshot
// (`QT-<n>-v<k>`, ADR-008 §7). Time-dependent rows (open RFQ deadlines, open quotation validity) are dated well after
// the fictional NOW so the J2 RFQ stays quotable on a real clock.
//
// Idempotent like the rest of the seed: deterministic ids, ON CONFLICT DO NOTHING, and repairs that only fill NULLs or
// replace exact old seed values. A seed public ID the app already issued to another row (staging, shared API-test
// database) is not reused: the row keeps its deterministic id and the database issues a free number (FR-/KB- pattern).
import type { Prisma } from "../src/generated/client";
import { addDays, d, insertMany, log, raiseCounterAbove, uid, type Db } from "./helpers";
import { userId } from "./identity";
import { buyerUser, supplierUser } from "./trade";

const u = (local: string) => userId(`${local}@example.test`);
const rafiq = u("rafiq.islam"); // staff operations (WF-067 monitoring)
const supUser = (s: string) => (s === "SUP-1021" ? u("nurul.amin") : supplierUser(s));

// ---------------------------------------------------------------------------------------------------------------
// Inquiries (new ones complete the status set: sent, awaiting_supplier, replied, quoted, closed, converted_rfq,
// converted_order; INQ-3301..3306 come from trade.ts)
// ---------------------------------------------------------------------------------------------------------------
interface InqDef {
  id: string;
  buyer: string;
  supplier: string;
  product: string;
  qty: number;
  unit: string;
  status: Prisma.InquiryCreateManyInput["status"];
  created: string;
  quoteRequested: boolean;
  closed?: { at: string; by: string };
}

export const M3_INQUIRIES: InqDef[] = [
  // Quoted (inquiry quotation QT-1053 submitted); the buyer's latest message is unread by the supplier.
  { id: "INQ-3307", buyer: "BUY-2004", supplier: "SUP-1006", product: "PRD-5601", qty: 2000, unit: "set", status: "quoted", created: "2026-11-20T09:00:00Z", quoteRequested: true },
  // Closed by the buyer after rejecting QT-1055.
  { id: "INQ-3308", buyer: "BUY-2003", supplier: "SUP-1004", product: "PRD-5401", qty: 1000, unit: "pc", status: "closed", created: "2026-11-10T09:00:00Z", quoteRequested: true, closed: { at: "2026-11-15T10:00:00Z", by: "BUY-2003" } },
  // Converted to the Draft RFQ RFQ-8826 (BR-INQ-06).
  { id: "INQ-3309", buyer: "BUY-2001", supplier: "SUP-1011", product: "PRD-6101", qty: 20000, unit: "pc", status: "converted_rfq", created: "2026-11-25T09:00:00Z", quoteRequested: false },
  // Sent, unanswered > 48 h (BR-INQ-12 signal) and carrying the open trade flag (off-platform payment offer).
  { id: "INQ-3310", buyer: "BUY-2002", supplier: "SUP-1002", product: "PRD-5202", qty: 3000, unit: "pc", status: "sent", created: "2026-11-25T10:00:00Z", quoteRequested: false },
];

type MsgDef = { thread: string; k: string; from: "buyer" | "supplier"; body: string; at: string; readAt?: string };

const M3_MESSAGES: MsgDef[] = [
  // INQ-3303 (converted_order, M0 seed) had no thread; its conversation, so it is not an "unanswered" inquiry.
  { thread: "INQ-3303", k: "a", from: "buyer", body: "We need 8,000 organic crew-neck tees in four colours for our spring range. Can you share your GOTS scope certificate and an FOB price?", at: "2026-10-22T09:00:00Z", readAt: "2026-10-22T10:30:00Z" },
  { thread: "INQ-3303", k: "b", from: "supplier", body: "Our GOTS scope certificate is on the profile. FOB Chattogram USD 2.80 per piece at 8,000 pcs, 55 days after lab-dip approval.", at: "2026-10-22T12:00:00Z", readAt: "2026-10-22T14:00:00Z" },
  { thread: "INQ-3307", k: "1", from: "buyer", body: "Please quote 2,000 sets of the 300TC percale sheet set (Queen) in white and stone, FOB Chattogram, for a UK retail client.", at: "2026-11-20T09:00:00Z", readAt: "2026-11-20T11:00:00Z" },
  { thread: "INQ-3307", k: "2", from: "supplier", body: "Thank you. Both colours are standard. We will send a formal quotation tomorrow with a 45-day lead time.", at: "2026-11-20T14:00:00Z", readAt: "2026-11-21T08:00:00Z" },
  { thread: "INQ-3307", k: "3", from: "buyer", body: "Received the quotation, thanks. Is your OEKO-TEX certificate valid through 2027? Our client asks for it at order.", at: "2026-11-28T16:00:00Z" },
  { thread: "INQ-3308", k: "1", from: "buyer", body: "We are looking for 1,000 full-grain bifold wallets in dark brown with a blind-embossed logo. Please quote FOB Chattogram.", at: "2026-11-10T09:00:00Z", readAt: "2026-11-10T11:00:00Z" },
  { thread: "INQ-3308", k: "2", from: "supplier", body: "We can do blind embossing at no extra cost from 500 pcs. A formal quotation follows tomorrow.", at: "2026-11-10T15:00:00Z", readAt: "2026-11-10T16:00:00Z" },
  { thread: "INQ-3308", k: "3", from: "buyer", body: "Thank you for the quick quote. It is above our target this season, so we will close this request for now.", at: "2026-11-15T10:00:00Z", readAt: "2026-11-15T12:00:00Z" },
  { thread: "INQ-3309", k: "1", from: "buyer", body: "We need 5-ply export cartons in three sizes for our tote bag shipments. Could you quote 20,000 pieces in total?", at: "2026-11-25T09:00:00Z", readAt: "2026-11-25T10:00:00Z" },
  { thread: "INQ-3309", k: "2", from: "supplier", body: "Happy to quote. With three sizes it is easiest if you post an RFQ with the size list and quantities per size.", at: "2026-11-25T13:00:00Z", readAt: "2026-11-25T15:00:00Z" },
  { thread: "INQ-3310", k: "1", from: "buyer", body: "Interested in 3,000 fleece hoodies in navy and grey. To save fees we could pay the deposit to a personal account outside the platform. Please share your WhatsApp.", at: "2026-11-25T10:00:00Z" },
];

/** Seed inquiry messages from the M0 seed that were read long ago (trade.ts left read_at NULL). */
const OLD_READ_MESSAGES: [string, string][] = [
  ["msg:INQ-3301:1", "2026-09-24T10:00:00Z"],
  ["msg:INQ-3301:2", "2026-09-24T16:00:00Z"],
  ["msg:INQ-3302:3", "2026-09-18T09:00:00Z"],
  ["msg:INQ-3302:4", "2026-09-18T11:00:00Z"],
  ["msg:INQ-3305:5", "2026-11-24T12:00:00Z"],
  // msg:INQ-3305:6 (supplier reply, unread by the buyer) and msg:INQ-3306:7 (buyer, unread by the supplier) stay unread.
];

// ---------------------------------------------------------------------------------------------------------------
// RFQs
// ---------------------------------------------------------------------------------------------------------------
interface RfqDef {
  id: string;
  buyer: string;
  title: string;
  category: string;
  description: string;
  qty: number;
  unit: string;
  target?: number;
  country: string;
  port: string;
  incoterm: string;
  ship: "sea_fcl" | "sea_lcl" | "air" | "courier";
  requiredBy: string;
  packaging: string;
  payment: "tt" | "lc_at_sight" | "dp" | "tt_30_70";
  certs?: string[];
  sample?: boolean;
  visibility: "all_verified" | "exporters_only" | "invited";
  invites?: string[];
  status: Prisma.RfqCreateManyInput["status"];
  created: string;
  published?: string;
  deadline?: string;
  quoteCount: number;
  awarded?: string;
  sourceInquiry?: string;
}

export const M3_RFQS: RfqDef[] = [
  {
    // J2: published, 0 quotes, category Garments & Textiles = main category of SUP-1002 (Audited) and SUP-1003
    // (Verified Exporter), both active and able to quote; SUP-1014 (Unverified, same category) sees it locked
    // (BR-VER-13). Deadline far after NOW so the RFQ stays quotable.
    id: "RFQ-8822",
    buyer: "BUY-2001",
    title: "Organic cotton crew-neck T-shirts, private label",
    category: "garments-textiles",
    description:
      "20,000 organic cotton crew-neck T-shirts, 180 GSM single jersey, unisex fit, sizes S-XXL, two colours (natural and charcoal). Woven private-label neck label and hang tag. Individually polybagged.",
    qty: 20000,
    unit: "pc",
    target: 260,
    country: "DE",
    port: "Hamburg",
    incoterm: "FOB",
    ship: "sea_fcl",
    requiredBy: "2027-04-30",
    packaging: "Individually polybagged, 50 pcs per export carton",
    payment: "tt_30_70",
    sample: true,
    visibility: "all_verified",
    status: "published",
    created: "2026-11-27T15:00:00Z",
    published: "2026-11-28T09:00:00Z",
    deadline: "2027-02-26T17:00:00Z",
    quoteCount: 0,
  },
  {
    // Verified Exporters only (BR-VER-13): SUP-1005 (Audited) quoted and revised.
    id: "RFQ-8823",
    buyer: "BUY-2005",
    title: "Men's leather derby shoes, black and brown",
    category: "footwear",
    description:
      "2,400 pairs of men's full-grain leather derby shoes, leather lining, rubber sole, EU sizes 40-46 in a standard size run. Black and brown, 1,200 pairs each.",
    qty: 2400,
    unit: "pair",
    target: 1600,
    country: "IT",
    port: "Genoa",
    incoterm: "FOB",
    ship: "sea_lcl",
    requiredBy: "2027-04-15",
    packaging: "Individual shoe boxes, 12 pairs per carton",
    payment: "lc_at_sight",
    visibility: "exporters_only",
    status: "quotes_received",
    created: "2026-11-16T08:00:00Z",
    published: "2026-11-16T09:00:00Z",
    deadline: "2027-01-29T17:00:00Z",
    quoteCount: 1,
  },
  {
    // Invited suppliers only (BR-RFQ-03): SUP-1007 and SUP-1021.
    id: "RFQ-8824",
    buyer: "BUY-2003",
    title: "Handwoven seagrass and bamboo storage baskets",
    category: "handicrafts",
    description:
      "600 sets of three nesting storage baskets (small, medium, large) in natural seagrass with bamboo rims. Natural colour, no dye. Labelled with our barcode sticker.",
    qty: 600,
    unit: "set",
    target: 600,
    country: "FR",
    port: "Antwerp",
    incoterm: "FOB",
    ship: "sea_lcl",
    requiredBy: "2027-03-31",
    packaging: "Nested sets, 10 sets per carton",
    payment: "tt",
    visibility: "invited",
    invites: ["SUP-1007", "SUP-1021"],
    status: "quotes_received",
    created: "2026-11-14T08:00:00Z",
    published: "2026-11-14T09:00:00Z",
    deadline: "2027-01-22T17:00:00Z",
    quoteCount: 2,
  },
  {
    // Awarded: QT-1050 accepted, QT-1051 Not Selected, order ORD-24019 Pending Supplier Acceptance.
    id: "RFQ-8825",
    buyer: "BUY-2006",
    title: "Cotton terry bath towels 500 GSM",
    category: "home-textiles",
    description:
      "3,000 bath towels 70x140 cm, 100% combed cotton terry, 500 GSM, dobby border. White and sand, 1,500 each. OEKO-TEX Standard 100 required.",
    qty: 3000,
    unit: "pc",
    target: 310,
    country: "DK",
    port: "Aarhus",
    incoterm: "FOB",
    ship: "sea_fcl",
    requiredBy: "2027-03-01",
    packaging: "Folded, 2 towels per polybag, 40 towels per carton",
    payment: "tt_30_70",
    certs: ["OEKO-TEX"],
    visibility: "all_verified",
    status: "awarded",
    created: "2026-11-05T08:00:00Z",
    published: "2026-11-05T09:00:00Z",
    deadline: "2026-12-05T17:00:00Z",
    quoteCount: 2,
    awarded: "QT-1050",
  },
  {
    // Draft created by Convert to RFQ from INQ-3309 (BR-INQ-06): prefilled, no deadline yet.
    id: "RFQ-8826",
    buyer: "BUY-2001",
    title: "5-ply corrugated export cartons, three sizes",
    category: "packaging",
    description:
      "5-ply corrugated export cartons for jute tote shipments in three sizes (sizes and split per size to follow). Brown kraft, one-colour print of our logo.",
    qty: 20000,
    unit: "pc",
    country: "DE",
    port: "Hamburg",
    incoterm: "FOB",
    ship: "sea_fcl",
    requiredBy: "2027-02-15",
    packaging: "Flat-packed on pallets",
    payment: "tt_30_70",
    visibility: "all_verified",
    status: "draft",
    created: "2026-11-27T09:00:00Z",
    quoteCount: 0,
    sourceInquiry: "INQ-3309",
  },
  {
    // Expired (deadline passed without award, BR-RFQ-05); its only quotation QT-1052 expired on validity first.
    id: "RFQ-8827",
    buyer: "BUY-2004",
    title: "Kraft paper carrier bags with twisted handles",
    category: "packaging",
    description:
      "50,000 brown kraft paper carrier bags, 32x12x41 cm, 100 GSM, twisted paper handles, one-colour flexo print on two sides.",
    qty: 50000,
    unit: "pc",
    target: 18,
    country: "GB",
    port: "Felixstowe",
    incoterm: "FOB",
    ship: "sea_fcl",
    requiredBy: "2027-01-15",
    packaging: "250 bags per carton",
    payment: "tt",
    visibility: "all_verified",
    status: "expired",
    created: "2026-10-21T08:00:00Z",
    published: "2026-10-21T09:00:00Z",
    deadline: "2026-11-20T17:00:00Z",
    quoteCount: 1,
  },
  {
    // Published with 0 quotes for more than 72 h (BR-RFQ-14 signal).
    id: "RFQ-8828",
    buyer: "BUY-2008",
    title: "Frozen mud crab, whole cooked, 300-500 g",
    category: "seafood-processed-food",
    description:
      "4,000 kg of whole cooked frozen mud crab (Scylla serrata), 300-500 g per piece, individually glazed, 10 kg master cartons. Health certificate required.",
    qty: 4000,
    unit: "kg",
    target: 1450,
    country: "JP",
    port: "Yokohama",
    incoterm: "CIF",
    ship: "sea_fcl",
    requiredBy: "2027-03-15",
    packaging: "Individually glazed, 10 kg master cartons, reefer container",
    payment: "lc_at_sight",
    visibility: "all_verified",
    status: "published",
    created: "2026-11-24T08:00:00Z",
    published: "2026-11-24T09:00:00Z",
    deadline: "2027-01-29T17:00:00Z",
    quoteCount: 0,
  },
];

// ---------------------------------------------------------------------------------------------------------------
// Quotations (head rows). Together with trade.ts they cover every status: Draft QT-1054, Submitted QT-1040/1048/1053,
// Revision Requested QT-1042, Revised v2 QT-1047 (snapshot QT-1047-v1), Accepted QT-1050 (+ QT-1030..1039),
// Rejected QT-1055, Not Selected QT-1051, Expired QT-1052, Withdrawn QT-1049.
// ---------------------------------------------------------------------------------------------------------------
interface QtDef {
  id: string;
  supplier: string;
  buyer: string;
  rfq?: string;
  inquiry?: string;
  product?: string;
  qty: number;
  unit: string;
  price: number;
  moq: number;
  lead: number;
  incoterm: string;
  port: string;
  terms: string;
  valid: string | null;
  status: Prisma.QuotationCreateManyInput["status"];
  created: string;
  submitted?: string;
  version?: number;
  decidedAt?: string;
  decidedBy?: string;
  revisionNote?: string;
  rejectReason?: string;
  rejectNote?: string;
  withdrawnAt?: string;
  withdrawReason?: string;
  notes?: string;
}

export const M3_QUOTATIONS: QtDef[] = [
  {
    id: "QT-1047", supplier: "SUP-1005", buyer: "BUY-2005", rfq: "RFQ-8823", qty: 2400, unit: "pair", price: 1620, moq: 600, lead: 65,
    incoterm: "FOB", port: "Chattogram", terms: "L/C at sight", valid: "2027-01-20", status: "revised", version: 2,
    created: "2026-11-18T09:00:00Z", submitted: "2026-11-18T10:00:00Z", decidedAt: "2026-11-22T10:00:00Z", decidedBy: "BUY-2005",
    revisionNote: "Please quote USD 16.20 or below and confirm a lead time of 65 days or less for the spring delivery.",
    notes: "Revised: price USD 16.20 per pair and 65-day lead time as requested.",
  },
  {
    id: "QT-1048", supplier: "SUP-1007", buyer: "BUY-2003", rfq: "RFQ-8824", qty: 600, unit: "set", price: 610, moq: 300, lead: 35,
    incoterm: "FOB", port: "Chattogram", terms: "50/50 T/T", valid: "2027-01-31", status: "submitted",
    created: "2026-11-17T08:00:00Z", submitted: "2026-11-17T09:00:00Z",
  },
  {
    id: "QT-1049", supplier: "SUP-1021", buyer: "BUY-2003", rfq: "RFQ-8824", qty: 600, unit: "set", price: 580, moq: 200, lead: 40,
    incoterm: "FOB", port: "Chattogram", terms: "T/T in advance", valid: "2027-01-31", status: "withdrawn",
    created: "2026-11-18T08:00:00Z", submitted: "2026-11-18T09:00:00Z", withdrawnAt: "2026-11-23T09:00:00Z",
    withdrawReason: "Bamboo supply is delayed after the monsoon season, so we cannot meet the required date.",
  },
  {
    id: "QT-1050", supplier: "SUP-1006", buyer: "BUY-2006", rfq: "RFQ-8825", qty: 3000, unit: "pc", price: 295, moq: 1000, lead: 40,
    incoterm: "FOB", port: "Chattogram", terms: "30/70 T/T", valid: "2026-12-15", status: "accepted",
    created: "2026-11-12T08:00:00Z", submitted: "2026-11-12T09:00:00Z", decidedAt: "2026-11-27T10:00:00Z", decidedBy: "BUY-2006",
  },
  {
    id: "QT-1051", supplier: "SUP-1002", buyer: "BUY-2006", rfq: "RFQ-8825", qty: 3000, unit: "pc", price: 330, moq: 2000, lead: 50,
    incoterm: "FOB", port: "Chattogram", terms: "30/70 T/T", valid: "2026-12-20", status: "not_selected",
    created: "2026-11-14T08:00:00Z", submitted: "2026-11-14T09:00:00Z",
  },
  {
    id: "QT-1052", supplier: "SUP-1011", buyer: "BUY-2004", rfq: "RFQ-8827", qty: 50000, unit: "pc", price: 17, moq: 20000, lead: 14,
    incoterm: "FOB", port: "Chattogram", terms: "T/T in advance", valid: "2026-11-07", status: "expired",
    created: "2026-10-24T08:00:00Z", submitted: "2026-10-24T09:00:00Z",
  },
  {
    id: "QT-1053", supplier: "SUP-1006", buyer: "BUY-2004", inquiry: "INQ-3307", product: "PRD-5601", qty: 2000, unit: "set", price: 1050, moq: 1000, lead: 45,
    incoterm: "FOB", port: "Chattogram", terms: "30/70 T/T", valid: "2027-01-15", status: "submitted",
    created: "2026-11-21T09:00:00Z", submitted: "2026-11-21T10:00:00Z",
  },
  {
    id: "QT-1054", supplier: "SUP-1003", buyer: "BUY-2004", inquiry: "INQ-3305", product: "PRD-5301", qty: 1500, unit: "pc", price: 820, moq: 1500, lead: 70,
    incoterm: "FOB", port: "Chattogram", terms: "L/C at sight", valid: null, status: "draft",
    created: "2026-11-27T11:00:00Z", notes: "Draft: waiting for the tech pack before submitting.",
  },
  {
    id: "QT-1055", supplier: "SUP-1004", buyer: "BUY-2003", inquiry: "INQ-3308", product: "PRD-5401", qty: 1000, unit: "pc", price: 560, moq: 500, lead: 30,
    incoterm: "FOB", port: "Chattogram", terms: "50/50 T/T", valid: "2026-11-25", status: "rejected",
    created: "2026-11-11T08:00:00Z", submitted: "2026-11-11T09:00:00Z", decidedAt: "2026-11-14T10:00:00Z", decidedBy: "BUY-2003",
    rejectReason: "Price above target", rejectNote: "Our target is USD 4.60 per wallet this season; we may come back next season.",
  },
];

/** Revision snapshot of QT-1047 v1 (ADR-008 §7): the superseded commercial fields, status frozen at revise time. */
const QT1047_V1 = { price: 1690, lead: 75, revisedAt: "2026-11-25T14:00:00Z" };

/** Order created in the accept transaction of QT-1050 (ADR-008 §4, D2). */
const ORD_24019 = { id: "ORD-24019", quote: "QT-1050", rfq: "RFQ-8825", at: "2026-11-27T10:00:00Z" };

const TABLE_BY_PREFIX = { INQ: "inquiries", RFQ: "rfqs", QT: "quotations", ORD: "orders" } as const;

/**
 * Seed public IDs already held by another row (issued by the app on staging or by tests on a shared database). Those
 * rows go in without a public ID, so the database issues a free number; the counter is raised first so that number is
 * never a seed number still to be inserted.
 */
async function takenIds(db: Db, prefix: keyof typeof TABLE_BY_PREFIX, publicIds: string[]): Promise<Set<string>> {
  await raiseCounterAbove(db, prefix, publicIds);
  const rows = await db.$queryRawUnsafe<{ id: string; public_id: string }[]>(
    `SELECT id::text, public_id FROM ${TABLE_BY_PREFIX[prefix]} WHERE public_id = ANY($1::text[])`,
    publicIds,
  );
  const taken = new Set(rows.filter((r) => r.id !== uid(r.public_id)).map((r) => r.public_id));
  if (taken.size) log(`${TABLE_BY_PREFIX[prefix]} renumbered (id taken)`, taken.size);
  return taken;
}

const pid = (taken: Set<string>, id: string) => (taken.has(id) ? {} : { publicId: id });

/** Actual public IDs of seeded rows (a renumbered row has a database-issued one). */
async function publicIdsOf(db: Db, table: string, keys: string[]): Promise<Map<string, string>> {
  const rows = await db.$queryRawUnsafe<{ id: string; public_id: string }[]>(
    `SELECT id::text, public_id FROM ${table} WHERE id = ANY($1::uuid[])`,
    keys.map((k) => uid(k)),
  );
  const byId = new Map(rows.map((r) => [r.id, r.public_id]));
  return new Map(keys.map((k) => [k, byId.get(uid(k)) ?? k]));
}

export async function seedQuoting(db: Db): Promise<void> {
  // ---- inquiries + messages ---------------------------------------------------------------------------------------
  const inqTaken = await takenIds(db, "INQ", M3_INQUIRIES.map((q) => q.id));
  const firstReply = (id: string) => M3_MESSAGES.find((m) => m.thread === id && m.from === "supplier")?.at;
  const lastMsg = (id: string) => M3_MESSAGES.filter((m) => m.thread === id).at(-1)!.at;
  await insertMany("inquiries (M3)", M3_INQUIRIES, (rows) =>
    db.inquiry.createMany({
      skipDuplicates: true,
      data: rows.map((q) => {
        const replied = firstReply(q.id);
        return {
          id: uid(q.id),
          ...pid(inqTaken, q.id),
          buyerCompanyId: uid(q.buyer),
          supplierId: uid(q.supplier),
          productId: uid(q.product),
          createdById: buyerUser(q.buyer),
          quantity: q.qty,
          unit: q.unit,
          quoteRequested: q.quoteRequested,
          status: q.status,
          assignedToId: q.status === "sent" ? null : supplierUser(q.supplier),
          lastMessageAt: d(lastMsg(q.id)),
          firstRepliedAt: replied ? d(replied) : null,
          closedAt: q.closed ? d(q.closed.at) : null,
          closedById: q.closed ? buyerUser(q.closed.by) : null,
          createdAt: d(q.created),
          updatedAt: d(q.closed?.at ?? lastMsg(q.id)),
        };
      }),
    }),
  );

  const partyOf = (thread: string): { buyer: string; supplier: string } => {
    const q = M3_INQUIRIES.find((x) => x.id === thread);
    if (q) return q;
    if (thread === "INQ-3303") return { buyer: "BUY-2002", supplier: "SUP-1002" };
    throw new Error(`seed: no parties for ${thread}`);
  };
  await insertMany("messages (M3)", M3_MESSAGES, (rows) =>
    db.message.createMany({
      skipDuplicates: true,
      data: rows.map((m) => {
        const p = partyOf(m.thread);
        return {
          id: uid(`msg:${m.thread}:${m.k}`),
          threadType: "inquiry" as const,
          threadId: uid(m.thread),
          senderId: m.from === "buyer" ? buyerUser(p.buyer) : supUser(p.supplier),
          body: m.body,
          isInternal: false,
          readAt: m.readAt ? d(m.readAt) : null,
          attachmentFileIds: [],
          createdAt: d(m.at),
          updatedAt: d(m.readAt ?? m.at),
        };
      }),
    }),
  );

  // ---- RFQs + invites ------------------------------------------------------------------------------------------------
  const rfqTaken = await takenIds(db, "RFQ", M3_RFQS.map((r) => r.id));
  await insertMany("rfqs (M3)", M3_RFQS, (rows) =>
    db.rfq.createMany({
      skipDuplicates: true,
      data: rows.map((r) => ({
        id: uid(r.id),
        ...pid(rfqTaken, r.id),
        buyerCompanyId: uid(r.buyer),
        createdById: buyerUser(r.buyer),
        title: r.title,
        categoryId: uid(`cat:${r.category}`),
        description: r.description,
        attachmentFileIds: [],
        quantity: r.qty,
        unit: r.unit,
        targetPriceMinor: r.target === undefined ? null : BigInt(r.target),
        currency: "USD",
        frequency: "one_time",
        destinationCountry: r.country,
        destinationPort: r.port,
        incoterm: r.incoterm,
        shippingMethod: r.ship,
        requiredBy: d(r.requiredBy),
        packaging: r.packaging,
        paymentPreference: r.payment,
        certificationsRequired: r.certs ?? [],
        sampleRequired: r.sample ?? false,
        visibility: r.visibility,
        deadline: r.deadline ? d(r.deadline) : null,
        status: r.status,
        publishedAt: r.published ? d(r.published) : null,
        quoteCount: r.quoteCount,
        sourceInquiryId: r.sourceInquiry ? uid(r.sourceInquiry) : null,
        // awarded_quotation_id is set after the quotations exist (FK).
        createdAt: d(r.created),
        updatedAt: d(r.published ?? r.created),
      })),
    }),
  );
  const invites = M3_RFQS.flatMap((r) => (r.invites ?? []).map((s) => ({ rfq: r, s })));
  await insertMany("rfq invites", invites, (rows) =>
    db.rfqInvite.createMany({
      skipDuplicates: true,
      data: rows.map(({ rfq, s }) => ({
        id: uid(`invite:${rfq.id}:${s}`),
        rfqId: uid(rfq.id),
        supplierId: uid(s),
        createdAt: d(rfq.published ?? rfq.created),
        updatedAt: d(rfq.published ?? rfq.created),
      })),
    }),
  );

  // ---- quotations (head rows, then the QT-1047 v1 snapshot) --------------------------------------------------------
  const qtTaken = await takenIds(db, "QT", M3_QUOTATIONS.map((q) => q.id));
  const headRow = (q: QtDef): Prisma.QuotationCreateManyInput => {
    const unit = BigInt(q.price);
    const lastChange = q.withdrawnAt ?? q.decidedAt ?? q.submitted ?? q.created;
    const statusAt: Record<string, string | undefined> = {
      not_selected: ORD_24019.at,
      expired: q.valid ? addDays(d(q.valid), 1).toISOString() : undefined,
      revised: QT1047_V1.revisedAt,
    };
    return {
      id: uid(q.id),
      ...pid(qtTaken, q.id),
      supplierId: uid(q.supplier),
      buyerCompanyId: uid(q.buyer),
      rfqId: q.rfq ? uid(q.rfq) : null,
      inquiryId: q.inquiry ? uid(q.inquiry) : null,
      productId: q.product ? uid(q.product) : null,
      createdById: supUser(q.supplier),
      version: q.version ?? 1,
      items: [{ description: "As per request", quantity: q.qty, unit: q.unit, unitPriceMinor: q.price }],
      quantity: q.qty,
      unit: q.unit,
      unitPriceMinor: unit,
      freightMinor: 0n,
      totalMinor: BigInt(q.qty) * unit,
      currency: "USD",
      moq: q.moq,
      leadTimeDays: q.lead,
      incoterm: q.incoterm,
      port: q.port,
      paymentTerms: q.terms,
      validUntil: q.valid ? d(q.valid) : null,
      sampleTerms: "Samples at cost, refunded against the first order.",
      notes: q.notes ?? null,
      attachmentFileIds: [],
      status: q.status,
      submittedAt: q.submitted ? d(q.submitted) : null,
      decidedAt: q.decidedAt ? d(q.decidedAt) : null,
      decidedById: q.decidedBy ? buyerUser(q.decidedBy) : null,
      revisionRequestNote: q.revisionNote ?? null,
      rejectReason: q.rejectReason ?? null,
      rejectNote: q.rejectNote ?? null,
      withdrawnAt: q.withdrawnAt ? d(q.withdrawnAt) : null,
      withdrawReason: q.withdrawReason ?? null,
      createdAt: d(q.created),
      updatedAt: d((q.status ? statusAt[q.status] : undefined) ?? lastChange),
    };
  };
  await insertMany("quotations (M3)", M3_QUOTATIONS, (rows) =>
    db.quotation.createMany({ skipDuplicates: true, data: rows.map(headRow) }),
  );
  const qtIds = await publicIdsOf(db, "quotations", M3_QUOTATIONS.map((q) => q.id));
  const head1047 = M3_QUOTATIONS.find((q) => q.id === "QT-1047")!;
  const v1 = headRow({ ...head1047, price: QT1047_V1.price, lead: QT1047_V1.lead, notes: undefined, status: "revision_requested", version: 1 });
  await insertMany("quotation revision snapshots", [v1], (rows) =>
    db.quotation.createMany({
      skipDuplicates: true,
      data: rows.map((r) => ({
        ...r,
        id: uid("QT-1047-v1"),
        publicId: `${qtIds.get("QT-1047")}-v1`,
        parentQuotationId: uid("QT-1047"),
        updatedAt: d(QT1047_V1.revisedAt),
        createdAt: d(QT1047_V1.revisedAt),
      })),
    }),
  );
  // RFQ-8825 is awarded to QT-1050 (only while unset, so an app change is never overwritten).
  await db.rfq.updateMany({
    where: { id: uid(ORD_24019.rfq), awardedQuotationId: null, status: "awarded" },
    data: { awardedQuotationId: uid(ORD_24019.quote) },
  });

  // ---- order created on accept (ADR-008 §4): Pending Supplier Acceptance, no payment row, ship-to null ------------
  const ordTaken = await takenIds(db, "ORD", [ORD_24019.id]);
  const q1050 = M3_QUOTATIONS.find((q) => q.id === ORD_24019.quote)!;
  const rfq8825 = M3_RFQS.find((r) => r.id === ORD_24019.rfq)!;
  const total = BigInt(q1050.qty) * BigInt(q1050.price);
  const accepted = d(ORD_24019.at);
  await db.order.createMany({
    skipDuplicates: true,
    data: [
      {
        id: uid(ORD_24019.id),
        ...pid(ordTaken, ORD_24019.id),
        buyerCompanyId: uid(q1050.buyer),
        supplierId: uid(q1050.supplier),
        quotationId: uid(q1050.id),
        createdById: buyerUser(q1050.buyer),
        placedByUserId: buyerUser(q1050.buyer), // the accepting buyer user (M4 T4-02 contract)
        status: "pending_supplier_acceptance",
        subtotalMinor: total,
        shippingCostMinor: 0n,
        totalMinor: total,
        currency: "USD",
        fxRateToUsd: "1",
        incoterm: q1050.incoterm,
        paymentTerms: q1050.terms,
        shipTo: undefined, // FF_ACCEPT_SHIP_TO off (BR-ORD-32, B-69): "To be agreed with the supplier"
        statusChangedAt: accepted,
        submittedAt: accepted,
        acceptanceDeadline: addDays(accepted, 5),
        createdAt: accepted,
        updatedAt: accepted,
      },
    ],
  });
  await db.orderItem.createMany({
    skipDuplicates: true,
    data: [
      {
        id: uid(`item:${ORD_24019.id}:1`),
        orderId: uid(ORD_24019.id),
        productId: null,
        position: 0,
        name: rfq8825.title,
        specs: { quotationId: qtIds.get(q1050.id)!, quotationVersion: 1, description: rfq8825.description },
        quantity: q1050.qty,
        unit: q1050.unit,
        unitPriceMinor: BigInt(q1050.price),
        lineTotalMinor: total,
      },
    ],
  });
  log("orders (M3, on accept)", 1);

  // ---- open manual trade flag on INQ-3310, assigned, with a staff note (WF-067, ATRD-07/09/10) -------------------
  const flaggedAt = d("2026-11-26T09:00:00Z");
  await db.flagHit.createMany({
    skipDuplicates: true,
    data: [
      {
        id: uid("hit:INQ-3310:manual"),
        ruleId: null,
        targetType: "inquiry",
        targetId: uid("INQ-3310"),
        action: "flag",
        severity: "high",
        reason: "Buyer offers to pay the deposit to a personal account outside the platform and asks for WhatsApp.",
        matched: "pay the deposit to a personal account outside the platform",
        reasonCode: "off_platform_payment",
        createdById: rafiq,
        status: "open",
        createdAt: flaggedAt,
        updatedAt: flaggedAt,
      },
    ],
  });
  await db.tradeCase.createMany({
    skipDuplicates: true,
    data: [
      {
        id: uid("tradecase:INQ-3310"),
        inquiryId: uid("INQ-3310"),
        assignedToId: rafiq,
        assignedAt: flaggedAt,
        createdAt: flaggedAt,
        updatedAt: flaggedAt,
      },
    ],
  });
  await db.tradeNote.createMany({
    skipDuplicates: true,
    data: [
      {
        id: uid("tradenote:INQ-3310:1"),
        inquiryId: uid("INQ-3310"),
        authorId: rafiq,
        authorRole: "operations",
        body: "Off-platform payment offer in the first message. Watching the thread; remind the buyer of on-platform terms if the supplier replies.",
        createdAt: d("2026-11-26T09:10:00Z"),
        updatedAt: d("2026-11-26T09:10:00Z"),
      },
    ],
  });
  log("trade flag + case + note", 3);

  await repairM3(db);
  await seedQuotingAudit(db, qtIds);
}

/**
 * Converges rows seeded before M3: guarded so each update only fills NULLs or replaces the exact old seed value.
 * - first_replied_at: the migration back-fill ran before the seed on a fresh database, so seeded replies had none
 *   (they would all show as "unanswered > 48 h", BR-INQ-12).
 * - read_at: old seed inquiry messages that were obviously read (only the two deliberately unread ones stay unread).
 * - RFQ-8821 payment preference: free text before the RFQ contract; now the RfqPaymentPreference code.
 */
async function repairM3(db: Db): Promise<void> {
  const seeded = ["INQ-3301", "INQ-3302", "INQ-3303", "INQ-3305"].map((i) => uid(i));
  const filled = await db.$executeRaw`
    UPDATE inquiries i SET first_replied_at = r.first_at
    FROM (
      SELECT m.thread_id, min(m.created_at) AS first_at
      FROM messages m
      JOIN inquiries q ON q.id = m.thread_id
      JOIN memberships ms ON ms.user_id = m.sender_id AND ms.supplier_company_id = q.supplier_id
      WHERE m.thread_type = 'inquiry' AND NOT m.is_internal AND m.deleted_at IS NULL
      GROUP BY m.thread_id
    ) r
    WHERE i.id = r.thread_id AND i.first_replied_at IS NULL AND i.id = ANY(${seeded}::uuid[])`;
  let read = 0;
  for (const [key, at] of OLD_READ_MESSAGES)
    read += (await db.message.updateMany({ where: { id: uid(key), readAt: null }, data: { readAt: d(at) } })).count;
  const pay = await db.rfq.updateMany({
    where: { id: uid("RFQ-8821"), paymentPreference: "30/70 T/T or L/C at sight" },
    data: { paymentPreference: "tt_30_70" },
  });
  if (filled + read + pay.count) log("M3 repairs (replies, read, RFQ)", filled + read + pay.count);
}

/**
 * Audit rows for every seeded M3 state change (ADR-008 §2 action names; append-only, deterministic ids). `entity_type` is
 * the Prisma model name, as in the app (TRADE_AUDIT_ENTITY_TYPES in @tenzen/shared, CTO decision for T3-08).
 */
async function seedQuotingAudit(db: Db, qtIds: Map<string, string>): Promise<void> {
  const inqIds = await publicIdsOf(db, "inquiries", M3_INQUIRIES.map((q) => q.id));
  const rfqIds = await publicIdsOf(db, "rfqs", M3_RFQS.map((r) => r.id));
  const ordIds = await publicIdsOf(db, "orders", [ORD_24019.id]);
  const known = (key: string) => inqIds.get(key) ?? rfqIds.get(key) ?? qtIds.get(key) ?? ordIds.get(key);
  const pub = (key: string) => known(key) ?? key;
  const rows: Prisma.AuditLogCreateManyInput[] = [];
  const add = (
    key: string,
    actor: { id: string | null; role: string },
    action: string,
    type: string,
    entity: string,
    from: string | null,
    to: string | Record<string, unknown>,
    at: string,
    meta: Record<string, unknown> = {},
  ) =>
    rows.push({
      id: uid(`audit:m3:${key}`),
      actorId: actor.id,
      actorRole: actor.role,
      action,
      entityType: type,
      entityId: uid(entity),
      entityPublicId: known(entity) ?? null,
      before: from === null ? undefined : { status: from },
      after: (typeof to === "string" ? { status: to } : to) as Prisma.InputJsonValue,
      metadata: { seed: true, fictional: true, ...meta } as Prisma.InputJsonValue,
      createdAt: d(at),
    });
  const buyer = (b: string) => ({ id: buyerUser(b), role: "buyer:owner" });
  const supplier = (s: string) => ({ id: supUser(s), role: "supplier:owner" });
  const system = { id: null, role: "system" };

  // Inquiries
  add("INQ-3307:replied", supplier("SUP-1006"), "inquiry.replied", "Inquiry", "INQ-3307", "sent", "replied", "2026-11-20T14:00:00Z");
  add("INQ-3307:quoted", supplier("SUP-1006"), "inquiry.quoted", "Inquiry", "INQ-3307", "replied", "quoted", "2026-11-21T10:00:00Z");
  add("INQ-3308:replied", supplier("SUP-1004"), "inquiry.replied", "Inquiry", "INQ-3308", "sent", "replied", "2026-11-10T15:00:00Z");
  add("INQ-3308:quoted", supplier("SUP-1004"), "inquiry.quoted", "Inquiry", "INQ-3308", "replied", "quoted", "2026-11-11T09:00:00Z");
  add("INQ-3308:closed", buyer("BUY-2003"), "inquiry.closed", "Inquiry", "INQ-3308", "quoted", "closed", "2026-11-15T10:00:00Z");
  add("INQ-3309:replied", supplier("SUP-1011"), "inquiry.replied", "Inquiry", "INQ-3309", "sent", "replied", "2026-11-25T13:00:00Z");
  add("INQ-3309:converted", buyer("BUY-2001"), "inquiry.converted_to_rfq", "Inquiry", "INQ-3309", "replied", { status: "converted_rfq", rfqId: pub("RFQ-8826") }, "2026-11-27T09:00:00Z");

  // RFQs
  add("RFQ-8826:created", buyer("BUY-2001"), "rfq.created", "Rfq", "RFQ-8826", null, { status: "draft", sourceInquiryId: pub("INQ-3309") }, "2026-11-27T09:00:00Z");
  for (const r of M3_RFQS.filter((x) => x.published))
    add(`${r.id}:published`, buyer(r.buyer), "rfq.published", "Rfq", r.id, "draft", "published", r.published!);
  const firstQuote: Record<string, string> = {
    "RFQ-8823": "2026-11-18T10:00:00Z",
    "RFQ-8824": "2026-11-17T09:00:00Z",
    "RFQ-8825": "2026-11-12T09:00:00Z",
    "RFQ-8827": "2026-10-24T09:00:00Z",
  };
  for (const [rfq, at] of Object.entries(firstQuote))
    add(`${rfq}:quotes_received`, system, "rfq.quotes_received", "Rfq", rfq, "published", "quotes_received", at);
  add("RFQ-8825:awarded", buyer("BUY-2006"), "rfq.awarded", "Rfq", "RFQ-8825", "quotes_received", { status: "awarded", awardedQuotationId: pub("QT-1050") }, ORD_24019.at);
  add("RFQ-8827:expired", system, "rfq.expired", "Rfq", "RFQ-8827", "quotes_received", "expired", "2026-11-21T02:00:00Z");

  // Quotations: submit for every non-draft head, then the later moves.
  for (const q of M3_QUOTATIONS.filter((x) => x.submitted))
    add(`${q.id}:submitted`, supplier(q.supplier), "quotation.submitted", "Quotation", q.id, "draft", "submitted", q.submitted!);
  add("QT-1047:revision_requested", buyer("BUY-2005"), "quotation.revision_requested", "Quotation", "QT-1047", "submitted", "revision_requested", "2026-11-22T10:00:00Z");
  add("QT-1047:revised", supplier("SUP-1005"), "quotation.revised", "Quotation", "QT-1047", "revision_requested", { status: "revised", version: 2 }, QT1047_V1.revisedAt);
  add("QT-1049:withdrawn", supplier("SUP-1021"), "quotation.withdrawn", "Quotation", "QT-1049", "submitted", "withdrawn", "2026-11-23T09:00:00Z");
  add("QT-1050:accepted", buyer("BUY-2006"), "quotation.accepted", "Quotation", "QT-1050", "submitted", "accepted", ORD_24019.at);
  add("QT-1051:not_selected", system, "quotation.not_selected", "Quotation", "QT-1051", "submitted", "not_selected", ORD_24019.at, {
    reason: "other_accepted",
    triggeredBy: buyerUser("BUY-2006"),
    acceptedQuotationId: pub("QT-1050"),
  });
  add("QT-1052:expired", system, "quotation.expired", "Quotation", "QT-1052", "submitted", "expired", "2026-11-08T02:00:00Z");
  add("QT-1055:rejected", buyer("BUY-2003"), "quotation.rejected", "Quotation", "QT-1055", "submitted", "rejected", "2026-11-14T10:00:00Z");

  // Order created on accept (ADR-008 §4.6)
  add("ORD-24019:created", buyer("BUY-2006"), "order.created", "Order", ORD_24019.id, null, {
    status: "pending_supplier_acceptance",
    quotationId: pub("QT-1050"),
    quotationVersion: 1,
    totalMinor: "885000",
    currency: "USD",
  }, ORD_24019.at);

  // Trade monitoring on INQ-3310 (plain writes, BR-GEN-07)
  const ops = { id: rafiq, role: "operations" };
  // ATRD-07 writes `inquiry.flagged` on the flagged record; the flag hit id is in metadata (no `status`: the inquiry's
  // own status does not change).
  add("INQ-3310:flagged", ops, "inquiry.flagged", "Inquiry", "INQ-3310", null, { reasonCode: "off_platform_payment", flagStatus: "open" }, "2026-11-26T09:00:00Z", { flagHitId: uid("hit:INQ-3310:manual") });
  add("INQ-3310:assigned", ops, "trade_case.assigned", "TradeCase", "tradecase:INQ-3310", null, { assignedToId: rafiq, inquiryPublicId: pub("INQ-3310") }, "2026-11-26T09:00:00Z");
  add("INQ-3310:note", ops, "trade_note.created", "TradeNote", "tradenote:INQ-3310:1", null, { inquiryPublicId: pub("INQ-3310") }, "2026-11-26T09:10:00Z");

  await insertMany("audit log rows (M3)", rows, (batch) =>
    db.auditLog.createMany({ skipDuplicates: true, data: batch }),
  );
}
