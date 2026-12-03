import type { Prisma } from "../src/generated/client";
import { addDays, d, insertMany, uid, type Db } from "./helpers";
import { userId } from "./identity";
import { SAMPLE_DOC_ID } from "./catalog";

// FICTIONAL trade records from docs/spec/11-sample-data.md. All amounts are minor units (cents / paisa).
const u = (email: string) => userId(`${email}@example.test`);
const emma = u("emma.schneider");
const nusrat = u("nusrat.jahan");
const superAdmin = u("super.admin");
const sabbir = u("sabbir.rahman");

interface QuoteDef {
  id: string;
  supplier: string;
  buyer: string;
  rfq?: string;
  inquiry?: string;
  product?: string;
  qty: number;
  unit: string;
  price: number;
  cur?: string;
  moq: number;
  lead: number;
  incoterm: string;
  port: string;
  terms: string;
  valid: string;
  status: Prisma.QuotationCreateManyInput["status"];
  shortlisted?: boolean;
  submitted: string;
  note?: string;
  createdBy: string;
}

const QUOTES: QuoteDef[] = [
  // quotations behind the sample orders (accepted)
  {
    id: "QT-1030",
    supplier: "SUP-1002",
    buyer: "BUY-2002",
    product: "PRD-5201",
    qty: 8000,
    unit: "pc",
    price: 280,
    moq: 3000,
    lead: 55,
    incoterm: "FOB",
    port: "Chattogram",
    terms: "30/70 T/T",
    valid: "2026-11-05",
    status: "accepted",
    submitted: "2026-10-28",
    createdBy: u("rezaul.karim"),
  },
  {
    id: "QT-1031",
    supplier: "SUP-1005",
    buyer: "BUY-2005",
    product: "PRD-5501",
    qty: 1200,
    unit: "pair",
    price: 1650,
    moq: 600,
    lead: 75,
    incoterm: "FOB",
    port: "Chattogram",
    terms: "L/C at sight",
    valid: "2026-09-22",
    status: "accepted",
    submitted: "2026-09-10",
    createdBy: u("imran.chowdhury"),
  },
  {
    id: "QT-1032",
    supplier: "SUP-1006",
    buyer: "BUY-2006",
    product: "PRD-5601",
    qty: 1500,
    unit: "set",
    price: 1090,
    moq: 1000,
    lead: 45,
    incoterm: "FOB",
    port: "Chattogram",
    terms: "50/50 T/T",
    valid: "2026-08-30",
    status: "accepted",
    submitted: "2026-08-14",
    createdBy: u("tahmina.rahman"),
  },
  {
    id: "QT-1033",
    supplier: "SUP-1012",
    buyer: "BUY-2008",
    product: "PRD-6201",
    qty: 6000,
    unit: "kg",
    price: 1210,
    moq: 5000,
    lead: 30,
    incoterm: "CIF",
    port: "Mongla",
    terms: "L/C at sight",
    valid: "2026-07-20",
    status: "accepted",
    submitted: "2026-07-03",
    createdBy: u("sohel.rana"),
  },
  {
    id: "QT-1034",
    supplier: "SUP-1007",
    buyer: "BUY-2003",
    inquiry: "INQ-3302",
    product: "PRD-5701",
    qty: 300,
    unit: "set",
    price: 640,
    moq: 300,
    lead: 30,
    incoterm: "FOB",
    port: "Chattogram",
    terms: "T/T in advance",
    valid: "2026-10-05",
    status: "accepted",
    submitted: "2026-09-22",
    createdBy: u("sadia.islam"),
  },
  {
    id: "QT-1035",
    supplier: "SUP-1010",
    buyer: "BUY-2007",
    product: "PRD-6001",
    qty: 100,
    unit: "set",
    price: 240000,
    cur: "BDT",
    moq: 100,
    lead: 14,
    incoterm: "DAP",
    port: "Dhaka",
    terms: "T/T in advance",
    valid: "2026-12-10",
    status: "accepted",
    submitted: "2026-11-25",
    createdBy: u("rubina.yasmin"),
  },
  {
    id: "QT-1039",
    supplier: "SUP-1001",
    buyer: "BUY-2001",
    inquiry: "INQ-3301",
    product: "PRD-5101",
    qty: 12000,
    unit: "pc",
    price: 138,
    moq: 5000,
    lead: 30,
    incoterm: "FOB",
    port: "Chattogram",
    terms: "30/70 T/T",
    valid: "2026-10-20",
    status: "accepted",
    submitted: "2026-09-30",
    createdBy: u("kamal.hossain"),
  },
  // RFQ-8821: 7 quotations
  {
    id: "QT-1040",
    supplier: "SUP-1001",
    buyer: "BUY-2001",
    rfq: "RFQ-8821",
    qty: 12000,
    unit: "pc",
    price: 138,
    moq: 5000,
    lead: 30,
    incoterm: "FOB",
    port: "Chattogram",
    terms: "FOB CTG, 30/70 T/T",
    valid: "2026-12-15",
    status: "submitted",
    shortlisted: true,
    submitted: "2026-11-15",
    createdBy: u("kamal.hossain"),
  },
  {
    id: "QT-1041",
    supplier: "SUP-1011",
    buyer: "BUY-2001",
    rfq: "RFQ-8821",
    qty: 12000,
    unit: "pc",
    price: 152,
    moq: 10000,
    lead: 25,
    incoterm: "FOB",
    port: "Chattogram",
    terms: "FOB CTG, L/C at sight",
    valid: "2026-12-10",
    status: "submitted",
    submitted: "2026-11-16",
    createdBy: u("alamgir.kabir"),
  },
  {
    id: "QT-1042",
    supplier: "SUP-1007",
    buyer: "BUY-2001",
    rfq: "RFQ-8821",
    qty: 12000,
    unit: "pc",
    price: 169,
    moq: 3000,
    lead: 35,
    incoterm: "FOB",
    port: "Chattogram",
    terms: "FOB CTG, 50/50 T/T",
    valid: "2026-12-12",
    status: "revision_requested",
    submitted: "2026-11-17",
    note: "Please confirm 2-colour print on both sides and add a price break at 20,000 pcs.",
    createdBy: u("sadia.islam"),
  },
  {
    id: "QT-1043",
    supplier: "SUP-1006",
    buyer: "BUY-2001",
    rfq: "RFQ-8821",
    qty: 12000,
    unit: "pc",
    price: 174,
    moq: 6000,
    lead: 40,
    incoterm: "FOB",
    port: "Chattogram",
    terms: "FOB CTG, 30/70 T/T",
    valid: "2026-12-14",
    status: "submitted",
    submitted: "2026-11-18",
    createdBy: u("tahmina.rahman"),
  },
  {
    id: "QT-1044",
    supplier: "SUP-1004",
    buyer: "BUY-2001",
    rfq: "RFQ-8821",
    qty: 12000,
    unit: "pc",
    price: 195,
    moq: 2000,
    lead: 45,
    incoterm: "FOB",
    port: "Chattogram",
    terms: "FOB CTG, 50/50 T/T",
    valid: "2026-12-11",
    status: "submitted",
    submitted: "2026-11-19",
    createdBy: u("nasreen.akter"),
  },
  {
    id: "QT-1045",
    supplier: "SUP-1003",
    buyer: "BUY-2001",
    rfq: "RFQ-8821",
    qty: 12000,
    unit: "pc",
    price: 181,
    moq: 5000,
    lead: 38,
    incoterm: "FOB",
    port: "Chattogram",
    terms: "FOB CTG, L/C at sight",
    valid: "2026-12-13",
    status: "submitted",
    submitted: "2026-11-21",
    createdBy: u("shamim.ahmed"),
  },
  {
    id: "QT-1046",
    supplier: "SUP-1005",
    buyer: "BUY-2001",
    rfq: "RFQ-8821",
    qty: 12000,
    unit: "pc",
    price: 205,
    moq: 4000,
    lead: 42,
    incoterm: "FOB",
    port: "Chattogram",
    terms: "FOB CTG, 30/70 T/T",
    valid: "2026-12-09",
    status: "submitted",
    submitted: "2026-11-24",
    createdBy: u("imran.chowdhury"),
  },
];

export interface OrderDef {
  id: string;
  buyer: string;
  supplier: string;
  quote: string;
  status: Prisma.OrderCreateManyInput["status"];
  product: string;
  item: string;
  qty: number;
  unit: string;
  price: number;
  cur?: string;
  fx?: string;
  incoterm: string;
  terms: string;
  to: { city: string; country: string };
  submitted: string;
  accepted?: string;
  delivered?: string;
  confirmed?: string;
  eligible?: string;
  cleared?: string;
  completed?: string;
  changed: string;
  dispute?: boolean;
  po?: string;
}

export const ORDERS: OrderDef[] = [
  {
    id: "ORD-24018",
    buyer: "BUY-2001",
    supplier: "SUP-1001",
    quote: "QT-1039",
    status: "in_transit",
    product: "PRD-5101",
    item: "Laminated jute tote bag, custom 2-colour print",
    qty: 12000,
    unit: "pc",
    price: 138,
    incoterm: "FOB",
    terms: "30% advance, 70% against B/L copy",
    to: { city: "Hamburg", country: "DE" },
    submitted: "2026-10-06",
    accepted: "2026-10-07",
    changed: "2026-11-18T10:00:00Z",
    po: "HH-PO-5521",
  },
  {
    id: "ORD-24011",
    buyer: "BUY-2002",
    supplier: "SUP-1002",
    quote: "QT-1030",
    status: "processing",
    product: "PRD-5201",
    item: "100% Organic Cotton Crew Neck T-Shirt 180 GSM",
    qty: 8000,
    unit: "pc",
    price: 280,
    incoterm: "FOB",
    terms: "30/70 T/T",
    to: { city: "New York", country: "US" },
    submitted: "2026-11-02",
    accepted: "2026-11-03",
    changed: "2026-11-05T08:30:00Z",
  },
  {
    id: "ORD-23987",
    buyer: "BUY-2005",
    supplier: "SUP-1005",
    quote: "QT-1031",
    status: "delivered",
    product: "PRD-5501",
    item: "Men's Leather Derby Shoe",
    qty: 1200,
    unit: "pair",
    price: 1650,
    incoterm: "FOB",
    terms: "L/C at sight",
    to: { city: "Genoa", country: "IT" },
    submitted: "2026-09-15",
    accepted: "2026-09-16",
    delivered: "2026-11-27T10:00:00Z",
    changed: "2026-11-27T10:00:00Z",
  },
  {
    id: "ORD-23950",
    buyer: "BUY-2006",
    supplier: "SUP-1006",
    quote: "QT-1032",
    status: "payment_cleared",
    product: "PRD-5601",
    item: "300TC Cotton Percale Bed Sheet Set (Queen)",
    qty: 1500,
    unit: "set",
    price: 1090,
    incoterm: "FOB",
    terms: "50/50 T/T",
    to: { city: "Aarhus", country: "DK" },
    submitted: "2026-08-20",
    accepted: "2026-08-21",
    delivered: "2026-10-24T09:00:00Z",
    confirmed: "2026-10-26T12:00:00Z",
    eligible: "2026-10-29T12:00:00Z",
    cleared: "2026-11-02T08:00:00Z",
    changed: "2026-11-02T08:00:00Z",
  },
  {
    id: "ORD-23902",
    buyer: "BUY-2008",
    supplier: "SUP-1012",
    quote: "QT-1033",
    status: "completed",
    product: "PRD-6201",
    item: "Frozen Black Tiger Shrimp HOSO 16/20",
    qty: 6000,
    unit: "kg",
    price: 1210,
    incoterm: "CIF",
    terms: "L/C at sight",
    to: { city: "Yokohama", country: "JP" },
    submitted: "2026-07-10",
    accepted: "2026-07-11",
    delivered: "2026-09-28T09:00:00Z",
    confirmed: "2026-10-01T09:00:00Z",
    eligible: "2026-10-04T09:00:00Z",
    cleared: "2026-10-06T08:00:00Z",
    completed: "2026-11-20T10:00:00Z",
    changed: "2026-11-20T10:00:00Z",
  },
  {
    id: "ORD-23871",
    buyer: "BUY-2003",
    supplier: "SUP-1007",
    quote: "QT-1034",
    status: "delivered",
    product: "PRD-5701",
    item: "Handwoven Seagrass Storage Basket (Set of 3)",
    qty: 300,
    unit: "set",
    price: 640,
    incoterm: "FOB",
    terms: "T/T in advance",
    to: { city: "Lyon", country: "FR" },
    submitted: "2026-09-25",
    accepted: "2026-09-26",
    delivered: "2026-11-12T09:00:00Z",
    changed: "2026-11-12T09:00:00Z",
    dispute: true,
  },
  {
    id: "ORD-24002",
    buyer: "BUY-2007",
    supplier: "SUP-1010",
    quote: "QT-1035",
    status: "pending_supplier_acceptance",
    product: "PRD-6001",
    item: "16-pc Porcelain Dinner Set",
    qty: 100,
    unit: "set",
    price: 240000,
    cur: "BDT",
    fx: "0.00816327",
    incoterm: "DAP",
    terms: "T/T in advance",
    to: { city: "Dhaka", country: "BD" },
    submitted: "2026-11-27T11:00:00Z",
    changed: "2026-11-27T11:00:00Z",
  },
];

const emailOfBuyer: Record<string, string> = {
  "BUY-2001": "emma.schneider",
  "BUY-2002": "daniel.brooks",
  "BUY-2003": "sophie.laurent",
  "BUY-2004": "james.whitaker",
  "BUY-2005": "marco.rossi",
  "BUY-2006": "lars.jensen",
  "BUY-2007": "ayesha.siddiqua",
  "BUY-2008": "kenji.tanaka",
};
const emailOfSupplier: Record<string, string> = {
  "SUP-1001": "kamal.hossain",
  "SUP-1002": "rezaul.karim",
  "SUP-1003": "shamim.ahmed",
  "SUP-1004": "nasreen.akter",
  "SUP-1005": "imran.chowdhury",
  "SUP-1006": "tahmina.rahman",
  "SUP-1007": "sadia.islam",
  "SUP-1008": "mahbub.alam",
  "SUP-1009": "faruk.mia",
  "SUP-1010": "rubina.yasmin",
  "SUP-1011": "alamgir.kabir",
  "SUP-1012": "sohel.rana",
  "SUP-1013": "monir.uddin",
  "SUP-1014": "hasina.begum",
};
// ---- shipments + events -------------------------------------------------------------------------
// Every shipment starts in `ready` (CTO D4, ADR-010 item 1: SSHP-02 creates it when the order is Ready for Shipment) and
// moves only along shipmentMachine rows. Events are recorded by the supplier (or Operations for an evidenced delivery,
// ASHP-05); there is no carrier feed in V1 (D-02, CTO D2). Event ids are `evt:<SHP>:<index>`, so events added later are
// appended (never inserted in the middle) and the old SHP-7731 `preparing` row is skipped below and removed by the M4
// seed (packages/db/seed/fulfilment.ts) on databases seeded before.
export type SeedShipmentEvent = [
  Prisma.ShipmentEventCreateManyInput["status"],
  string,
  string,
  "supplier" | "admin" | "carrier" | "system",
  string?,
];
export const SEED_SHIPS: {
  id: string;
  order: string;
  method: Prisma.ShipmentCreateManyInput["method"];
  carrier: string;
  tracking: string | null;
  container: string | null;
  origin: string;
  dest: string;
  etd: string;
  eta: string;
  status: Prisma.ShipmentCreateManyInput["status"];
  delivered?: string;
  cond?: "good" | "short";
  events: SeedShipmentEvent[];
}[] = [
  {
    id: "SHP-7731",
    order: "ORD-24018",
    method: "sea_fcl",
    carrier: "Maersk",
    tracking: "MSKU7731902",
    container: "MSKU 7731902 (1x40'HC)",
    origin: "Chattogram (CTG)",
    dest: "Hamburg",
    etd: "2026-11-18",
    eta: "2026-12-12",
    status: "in_transit",
    events: [
      ["preparing", "Khulna factory", "2026-10-20T08:00:00Z", "supplier"],
      [
        "ready",
        "Khulna factory",
        "2026-11-08T08:00:00Z",
        "supplier",
        "Cartons sealed, ready for pickup",
      ],
      ["booked", "Chattogram", "2026-11-10T08:00:00Z", "supplier", "Maersk booking confirmed"],
      ["picked_up", "Khulna", "2026-11-14T08:00:00Z", "supplier"],
      ["at_origin_port", "Chattogram (CTG)", "2026-11-16T08:00:00Z", "supplier"],
      ["departed", "Chattogram (CTG)", "2026-11-18T10:00:00Z", "supplier", "Vessel departed"],
      ["in_transit", "At sea", "2026-11-25T06:00:00Z", "supplier", "Transshipment at Colombo"],
    ],
  },
  {
    id: "SHP-7732",
    order: "ORD-23987",
    method: "sea_lcl",
    carrier: "MSC",
    tracking: "MSCU4410872",
    container: null,
    origin: "Chattogram (CTG)",
    dest: "Genoa",
    etd: "2026-10-20",
    eta: "2026-11-26",
    status: "delivered",
    delivered: "2026-11-27T10:00:00Z",
    cond: "good",
    events: [
      ["ready", "Chattogram", "2026-10-15T08:00:00Z", "supplier"],
      ["departed", "Chattogram (CTG)", "2026-10-20T10:00:00Z", "supplier"],
      ["arrived", "Genoa", "2026-11-24T10:00:00Z", "supplier"],
      ["customs_cleared", "Genoa", "2026-11-25T10:00:00Z", "supplier"],
      [
        "delivered",
        "Genoa",
        "2026-11-27T10:00:00Z",
        "admin", // Operations marked it delivered with evidence (ASHP-05, BR-ORD-15)
        "Delivered to consignee warehouse",
      ],
      // M4 (T4-05): the steps the machine requires between the recorded ones (ready -> picked_up -> departed ->
      // in_transit -> arrived), appended so the existing event ids stay put.
      ["picked_up", "Chattogram EPZ", "2026-10-18T08:00:00Z", "supplier"],
      ["in_transit", "At sea", "2026-10-22T08:00:00Z", "supplier"],
    ],
  },
  {
    id: "SHP-7733",
    order: "ORD-23950",
    method: "sea_fcl",
    carrier: "Hapag-Lloyd",
    tracking: "HLCU2208731",
    container: "HLXU 2208731 (1x40'HC)",
    origin: "Chattogram (CTG)",
    dest: "Rotterdam",
    etd: "2026-09-18",
    eta: "2026-10-22",
    status: "delivered",
    delivered: "2026-10-24T09:00:00Z",
    cond: "good",
    events: [
      ["departed", "Chattogram (CTG)", "2026-09-18T10:00:00Z", "supplier"],
      ["arrived", "Rotterdam", "2026-10-21T10:00:00Z", "supplier"],
      ["delivered", "Aarhus", "2026-10-24T09:00:00Z", "supplier"],
      // M4 (T4-05): created in `ready` (D4) and the machine steps before departure / after it, appended.
      ["ready", "Narsingdi factory", "2026-09-12T08:00:00Z", "supplier"],
      ["picked_up", "Narsingdi", "2026-09-15T08:00:00Z", "supplier"],
      ["in_transit", "At sea", "2026-09-20T08:00:00Z", "supplier"],
    ],
  },
  {
    id: "SHP-7734",
    order: "ORD-23902",
    method: "sea_fcl",
    carrier: "CMA CGM",
    tracking: "CMAU6601554",
    container: "CMAU 6601554 (1x20' reefer)",
    origin: "Mongla",
    dest: "Yokohama",
    etd: "2026-09-02",
    eta: "2026-09-27",
    status: "delivered",
    delivered: "2026-09-28T09:00:00Z",
    cond: "good",
    events: [
      ["departed", "Mongla", "2026-09-02T10:00:00Z", "supplier"],
      ["arrived", "Yokohama", "2026-09-26T10:00:00Z", "supplier"],
      ["delivered", "Yokohama", "2026-09-28T09:00:00Z", "supplier"],
      // M4 (T4-05): created in `ready` (D4) and the machine steps before departure / after it, appended.
      ["ready", "Khulna processing plant", "2026-08-28T08:00:00Z", "supplier"],
      ["picked_up", "Khulna", "2026-08-30T08:00:00Z", "supplier"],
      ["in_transit", "At sea", "2026-09-04T08:00:00Z", "supplier"],
    ],
  },
  {
    id: "SHP-7735",
    order: "ORD-23871",
    method: "sea_lcl",
    carrier: "MSC",
    tracking: "MSCU9915046",
    container: null,
    origin: "Chattogram (CTG)",
    dest: "Antwerp",
    etd: "2026-10-12",
    eta: "2026-11-10",
    status: "delivered",
    delivered: "2026-11-12T09:00:00Z",
    cond: "short",
    events: [
      ["departed", "Chattogram (CTG)", "2026-10-12T10:00:00Z", "supplier"],
      ["arrived", "Antwerp", "2026-11-09T10:00:00Z", "supplier"],
      [
        "delivered",
        "Lyon",
        "2026-11-12T09:00:00Z",
        "supplier",
        "Delivered; consignee reports shortage",
      ],
      // M4 (T4-05): created in `ready` (D4) and the machine steps before departure / after it, appended.
      ["ready", "Dhaka (Mirpur) warehouse", "2026-10-08T08:00:00Z", "supplier"],
      ["picked_up", "Dhaka (Mirpur)", "2026-10-10T08:00:00Z", "supplier"],
      ["in_transit", "At sea", "2026-10-14T08:00:00Z", "supplier"],
    ],
  },
];

export const buyerUser = (b: string): string => u(emailOfBuyer[b]!);
export const supplierUser = (s: string): string => u(emailOfSupplier[s]!);

/** A seed shipment's events in time order without the pre-M4 `preparing` step (shipments start in `ready`, D4). */
export const liveEvents = (s: (typeof SEED_SHIPS)[number]): SeedShipmentEvent[] =>
  s.events.filter((e) => e[0] !== "preparing").sort((a, b) => a[2].localeCompare(b[2]));

/** Who recorded a seed shipment event: SUP-1001's logistics user, another supplier's owner, Operations, or nobody. */
export function seedEventAuthor(s: (typeof SEED_SHIPS)[number], e: SeedShipmentEvent): string | null {
  if (e[3] === "admin") return u("rafiq.islam");
  if (e[3] !== "supplier") return null;
  const supplier = ORDERS.find((o) => o.id === s.order)!.supplier;
  return supplier === "SUP-1001" ? u("shafiq.ullah") : supplierUser(supplier);
}

export async function seedTrade(db: Db): Promise<void> {
  // ---- inquiries + messages -----------------------------------------------------------------
  const inquiries = [
    {
      id: "INQ-3301",
      buyer: "BUY-2001",
      supplier: "SUP-1001",
      product: "PRD-5101",
      qty: 12000,
      unit: "pc",
      status: "converted_order",
      at: "2026-09-24",
      quote: true,
    },
    {
      id: "INQ-3302",
      buyer: "BUY-2003",
      supplier: "SUP-1007",
      product: "PRD-5701",
      qty: 300,
      unit: "set",
      status: "converted_order",
      at: "2026-09-18",
      quote: true,
    },
    {
      id: "INQ-3303",
      buyer: "BUY-2002",
      supplier: "SUP-1002",
      product: "PRD-5201",
      qty: 8000,
      unit: "pc",
      status: "converted_order",
      at: "2026-10-22",
      quote: true,
    },
    {
      id: "INQ-3304",
      buyer: "BUY-2005",
      supplier: "SUP-1005",
      product: "PRD-5501",
      qty: 600,
      unit: "pair",
      status: "sent",
      at: "2026-11-28",
      quote: false,
    },
    {
      id: "INQ-3305",
      buyer: "BUY-2004",
      supplier: "SUP-1003",
      product: "PRD-5301",
      qty: 1500,
      unit: "pc",
      status: "replied",
      at: "2026-11-24",
      quote: false,
    },
    {
      id: "INQ-3306",
      buyer: "BUY-2008",
      supplier: "SUP-1008",
      product: "PRD-5801",
      qty: 400,
      unit: "bag",
      status: "awaiting_supplier",
      at: "2026-11-26",
      quote: false,
    },
  ] as const;
  await insertMany("inquiries", [...inquiries], (rows) =>
    db.inquiry.createMany({
      skipDuplicates: true,
      data: rows.map((q) => ({
        id: uid(q.id),
        publicId: q.id,
        buyerCompanyId: uid(q.buyer),
        supplierId: uid(q.supplier),
        productId: uid(q.product),
        createdById: buyerUser(q.buyer),
        quantity: q.qty,
        unit: q.unit,
        quoteRequested: q.quote,
        status: q.status,
        assignedToId: q.status === "sent" ? null : supplierUser(q.supplier),
        lastMessageAt: d(`${q.at}T12:00:00Z`),
        createdAt: d(`${q.at}T09:00:00Z`),
        updatedAt: d(`${q.at}T12:00:00Z`),
      })),
    }),
  );

  type Msg = {
    k: string;
    type: "inquiry" | "order" | "dispute";
    thread: string;
    from: string;
    body: string;
    at: string;
    internal?: boolean;
  };
  const msgs: Msg[] = [
    {
      k: "1",
      type: "inquiry",
      thread: "INQ-3301",
      from: emma,
      body: "We plan 12,000 laminated jute totes with a 2-colour logo print for spring. Could you quote FOB Chattogram and confirm the lead time?",
      at: "2026-09-24T09:00:00Z",
    },
    {
      k: "2",
      type: "inquiry",
      thread: "INQ-3301",
      from: supplierUser("SUP-1001"),
      body: "Yes, 30 days after artwork approval. We will send a formal quotation today with MOQ 5,000 pcs.",
      at: "2026-09-24T15:20:00Z",
    },
    {
      k: "3",
      type: "inquiry",
      thread: "INQ-3302",
      from: buyerUser("BUY-2003"),
      body: "Do you have 300 sets of the three-piece seagrass baskets in natural colour ready to ship?",
      at: "2026-09-18T08:00:00Z",
    },
    {
      k: "4",
      type: "inquiry",
      thread: "INQ-3302",
      from: supplierUser("SUP-1007"),
      body: "Yes, 900 sets in stock. Quotation follows.",
      at: "2026-09-18T10:00:00Z",
    },
    {
      k: "5",
      type: "inquiry",
      thread: "INQ-3305",
      from: buyerUser("BUY-2004"),
      body: "Interested in the slim fit stretch jeans for a UK client. Can you share wash options and a sample lead time?",
      at: "2026-11-24T10:00:00Z",
    },
    {
      k: "6",
      type: "inquiry",
      thread: "INQ-3305",
      from: supplierUser("SUP-1003"),
      body: "We offer stone, enzyme and rinse washes. Samples take 12 days. Please share your tech pack.",
      at: "2026-11-25T07:30:00Z",
    },
    {
      k: "7",
      type: "inquiry",
      thread: "INQ-3306",
      from: buyerUser("BUY-2008"),
      body: "Please advise the price for 400 bags of Kalijira rice delivered to Yokohama (CIF).",
      at: "2026-11-26T09:00:00Z",
    },
    {
      k: "8",
      type: "order",
      thread: "ORD-24011",
      from: supplierUser("SUP-1002"),
      body: "Update: cutting is 60% complete. Sewing starts on 2 Dec.",
      at: "2026-11-27T06:00:00Z",
    },
    {
      k: "9",
      type: "order",
      thread: "ORD-24018",
      from: supplierUser("SUP-1001"),
      body: "The container left Chattogram on 18 Nov. B/L copy is uploaded to the order.",
      at: "2026-11-19T08:00:00Z",
    },
    {
      k: "10",
      type: "order",
      thread: "ORD-24018",
      from: emma,
      body: "Thank you. We will release the 70% balance against the B/L copy.",
      at: "2026-11-19T13:00:00Z",
    },
    {
      k: "11",
      type: "dispute",
      thread: "DSP-0107",
      from: buyerUser("BUY-2003"),
      body: "On unpacking we counted only 260 sets. 40 sets are missing. Photos attached.",
      at: "2026-11-13T09:00:00Z",
    },
    {
      k: "12",
      type: "dispute",
      thread: "DSP-0107",
      from: supplierUser("SUP-1007"),
      body: "We packed 300 sets per the packing list. We are checking with the forwarder about a possible split shipment.",
      at: "2026-11-14T08:00:00Z",
    },
    {
      k: "13",
      type: "dispute",
      thread: "DSP-0107",
      from: sabbir,
      body: "Opening an investigation. Please both upload the packing list and the container seal record.",
      at: "2026-11-15T10:00:00Z",
    },
    {
      k: "14",
      type: "dispute",
      thread: "DSP-0107",
      from: sabbir,
      body: "Internal: forwarder confirms one pallet was left at the origin warehouse. Ask supplier for proof of dispatch.",
      at: "2026-11-18T10:00:00Z",
      internal: true,
    },
  ];
  await insertMany("messages", msgs, (rows) =>
    db.message.createMany({
      skipDuplicates: true,
      data: rows.map((m) => ({
        id: uid(`msg:${m.thread}:${m.k}`),
        threadType: m.type,
        threadId: uid(m.thread),
        senderId: m.from,
        body: m.body,
        isInternal: m.internal ?? false,
        attachmentFileIds: [],
        createdAt: d(m.at),
        updatedAt: d(m.at),
      })),
    }),
  );

  // ---- RFQ-8821 ----------------------------------------------------------------------------
  await db.rfq.createMany({
    skipDuplicates: true,
    data: [
      {
        id: uid("RFQ-8821"),
        publicId: "RFQ-8821",
        buyerCompanyId: uid("BUY-2001"),
        createdById: emma,
        title: "Laminated jute tote bags with custom 2-color print",
        categoryId: uid("cat:jute-bags"),
        description:
          "12,000 laminated jute tote bags, approx. 40x35x15 cm, with cotton web handles and a custom 2-colour logo print on both sides. Packed in cartons of 100.",
        attachmentFileIds: [],
        quantity: 12000,
        unit: "pc",
        targetPriceMinor: 145n,
        currency: "USD",
        frequency: "one_time",
        destinationCountry: "DE",
        destinationPort: "Hamburg",
        incoterm: "FOB",
        shippingMethod: "sea_fcl",
        requiredBy: d("2027-02-20"),
        packaging: "100 pcs per carton",
        paymentPreference: "30/70 T/T or L/C at sight",
        certificationsRequired: [],
        visibility: "all_verified",
        deadline: d("2026-12-05T17:00:00Z"),
        status: "shortlisted",
        publishedAt: d("2026-11-12T09:00:00Z"),
        quoteCount: 7,
        createdAt: d("2026-11-11T14:00:00Z"),
        updatedAt: d("2026-11-24T09:00:00Z"),
      },
    ],
  });

  // ---- quotations -----------------------------------------------------------------------------
  await insertMany("quotations", QUOTES, (rows) =>
    db.quotation.createMany({
      skipDuplicates: true,
      data: rows.map((q) => {
        const unitPrice = BigInt(q.price);
        const total = BigInt(q.qty) * unitPrice;
        return {
          id: uid(q.id),
          publicId: q.id,
          supplierId: uid(q.supplier),
          buyerCompanyId: uid(q.buyer),
          rfqId: q.rfq ? uid(q.rfq) : null,
          inquiryId: q.inquiry ? uid(q.inquiry) : null,
          productId: q.product ? uid(q.product) : null,
          createdById: q.createdBy,
          version: 1,
          items: [
            {
              description: "As per request",
              quantity: q.qty,
              unit: q.unit,
              unitPriceMinor: q.price,
            },
          ],
          quantity: q.qty,
          unit: q.unit,
          unitPriceMinor: unitPrice,
          freightMinor: 0n,
          totalMinor: total,
          currency: q.cur ?? "USD",
          moq: q.moq,
          leadTimeDays: q.lead,
          incoterm: q.incoterm,
          port: q.port,
          paymentTerms: q.terms,
          validUntil: d(q.valid),
          sampleTerms: "Samples at cost, refunded against the first order.",
          attachmentFileIds: [],
          status: q.status,
          shortlisted: q.shortlisted ?? false,
          shortlistedAt: q.shortlisted ? d("2026-11-22T10:00:00Z") : null,
          submittedAt: d(`${q.submitted}T09:00:00Z`),
          decidedAt: q.status === "accepted" ? addDays(d(q.submitted), 4) : null,
          revisionRequestNote: q.note ?? null,
          createdAt: d(`${q.submitted}T08:00:00Z`),
          updatedAt: d(`${q.submitted}T09:00:00Z`),
        };
      }),
    }),
  );

  // ---- orders ---------------------------------------------------------------------------------
  const accOrder = (o: OrderDef) => ({
    acceptedAt: o.accepted
      ? d(o.accepted.length === 10 ? `${o.accepted}T10:00:00Z` : o.accepted)
      : null,
  });
  await insertMany("orders", ORDERS, (rows) =>
    db.order.createMany({
      skipDuplicates: true,
      data: rows.map((o) => {
        const total = BigInt(o.qty) * BigInt(o.price);
        const sub = d(o.submitted.length === 10 ? `${o.submitted}T09:00:00Z` : o.submitted);
        return {
          id: uid(o.id),
          publicId: o.id,
          buyerCompanyId: uid(o.buyer),
          supplierId: uid(o.supplier),
          quotationId: uid(o.quote),
          createdById: buyerUser(o.buyer),
          placedByUserId: buyerUser(o.buyer), // M4 T4-02 contract: the buyer user who placed it (SORD-02, D5)
          status: o.status,
          subtotalMinor: total,
          shippingCostMinor: 0n,
          totalMinor: total,
          currency: o.cur ?? "USD",
          fxRateToUsd: o.fx ?? "1",
          incoterm: o.incoterm,
          paymentTerms: o.terms,
          shipTo: { city: o.to.city, country: o.to.country, note: "Fictional sample address" },
          buyerPoNumber: o.po ?? null,
          hasOpenDispute: o.dispute ?? false,
          statusChangedAt: d(o.changed),
          submittedAt: sub,
          acceptanceDeadline: addDays(sub, 5),
          ...accOrder(o),
          deliveredAt: o.delivered ? d(o.delivered) : null,
          deliveryConfirmedAt: o.confirmed ? d(o.confirmed) : null,
          clearanceEligibleAt: o.eligible ? d(o.eligible) : null,
          clearedAt: o.cleared ? d(o.cleared) : null,
          completedAt: o.completed ? d(o.completed) : null,
          createdAt: addDays(sub, -1),
          updatedAt: d(o.changed),
        };
      }),
    }),
  );
  await insertMany("order items", ORDERS, (rows) =>
    db.orderItem.createMany({
      skipDuplicates: true,
      data: rows.map((o) => ({
        id: uid(`item:${o.id}:1`),
        orderId: uid(o.id),
        productId: uid(o.product),
        position: 0,
        name: o.item,
        specs: { note: "Per accepted quotation" },
        quantity: o.qty,
        unit: o.unit,
        unitPriceMinor: BigInt(o.price),
        lineTotalMinor: BigInt(o.qty) * BigInt(o.price),
      })),
    }),
  );

  // ---- shipments + events (SEED_SHIPS, module scope: the M4 seed builds their order timeline) ----------------
  const ships = SEED_SHIPS;
  await insertMany("shipments", ships, (rows) =>
    db.shipment.createMany({
      skipDuplicates: true,
      data: rows.map((s) => ({
        id: uid(s.id),
        publicId: s.id,
        orderId: uid(s.order),
        method: s.method,
        carrier: s.carrier,
        trackingNumber: s.tracking,
        containerNo: s.container,
        origin: s.origin,
        destination: s.dest,
        etd: d(s.etd),
        dispatchDate: d(s.etd),
        eta: d(s.eta),
        status: s.status,
        deliveredAt: s.delivered ? d(s.delivered) : null,
        deliveryCondition: s.cond ?? null,
        createdAt: d(liveEvents(s)[0]![2]),
        updatedAt: d(liveEvents(s).at(-1)![2]),
      })),
    }),
  );
  const events = ships.flatMap((s) =>
    s.events
      .map((e, i) => ({
        id: uid(`evt:${s.id}:${i}`),
        shipmentId: uid(s.id),
        status: e[0],
        location: e[1],
        occurredAt: d(e[2]),
        source: e[3],
        note: e[4] ?? null,
        createdById: seedEventAuthor(s, e),
        createdAt: d(e[2]),
        updatedAt: d(e[2]),
      }))
      .filter((e) => e.status !== "preparing"), // shipments start in `ready` (D4)
  );
  await insertMany("shipment events", events, (rows) =>
    db.shipmentEvent.createMany({ skipDuplicates: true, data: rows }),
  );

  // ---- payments -------------------------------------------------------------------------------
  const pay = (
    o: string,
    status: Prisma.PaymentCreateManyInput["status"],
    received: bigint,
    extra: Partial<Prisma.PaymentCreateManyInput> = {},
  ) => {
    const ord = ORDERS.find((x) => x.id === o)!;
    return {
      id: uid(`pay:${o}`),
      orderId: uid(o),
      amountMinor: BigInt(ord.qty) * BigInt(ord.price),
      receivedAmountMinor: received,
      currency: ord.cur ?? "USD",
      status,
      createdAt: d(ord.submitted.length === 10 ? ord.submitted : ord.submitted.slice(0, 10)),
      ...extra,
    } as Prisma.PaymentCreateManyInput;
  };
  const payments: Prisma.PaymentCreateManyInput[] = [
    pay("ORD-24018", "awaiting", 496800n, {
      label: "30% advance received",
      methodNote: "30% advance received 10 Oct; 70% balance against B/L copy",
      receivedAt: d("2026-10-10T09:00:00Z"),
    }),
    pay("ORD-24011", "awaiting", 0n, { methodNote: "30/70 T/T; advance not yet received" }),
    pay("ORD-23987", "received", 1980000n, {
      methodNote: "L/C at sight, paid",
      receivedAt: d("2026-10-18T09:00:00Z"),
    }),
    pay("ORD-23950", "cleared", 1635000n, {
      methodNote: "50/50 T/T",
      receivedAt: d("2026-10-27T09:00:00Z"),
      clearanceEligibleAt: d("2026-10-29T12:00:00Z"),
      clearedAt: d("2026-11-02T08:00:00Z"),
      clearedById: nusrat,
    }),
    pay("ORD-23902", "settled", 7260000n, {
      methodNote: "L/C at sight",
      receivedAt: d("2026-10-02T09:00:00Z"),
      clearanceEligibleAt: d("2026-10-04T09:00:00Z"),
      clearedAt: d("2026-10-06T08:00:00Z"),
      clearedById: nusrat,
    }),
    pay("ORD-23871", "on_hold", 192000n, {
      methodNote: "T/T in advance; clearance held by open dispute DSP-0107",
      receivedAt: d("2026-09-27T09:00:00Z"),
      // M5 S1 (ADR-011 item 3, CHECK payments_hold_ck): held by the dispute opened 13 Nov, released to Received.
      onHoldFromStatus: "received",
      holdSource: "dispute",
      heldAt: d("2026-11-13T09:00:00Z"),
    }),
    // ORD-24002 is Pending Supplier Acceptance: no payment record until the supplier accepts (CTO D1). The row earlier
    // seeds wrote is removed by the M4 seed (fulfilment.ts) while it is still the untouched seed row.
  ];
  await insertMany("payments", payments, (rows) =>
    db.payment.createMany({ skipDuplicates: true, data: rows }),
  );

  // ---- settlements ------------------------------------------------------------------------------
  await db.settlement.createMany({
    skipDuplicates: true,
    data: [
      {
        id: uid("STL-0412"),
        publicId: "STL-0412",
        supplierId: uid("SUP-1006"),
        periodStart: d("2026-11-01"),
        periodEnd: d("2026-11-30"),
        grossMinor: 1635000n,
        feesMinor: 0n,
        netMinor: 1635000n,
        currency: "USD",
        netUsdMinor: 1635000n,
        bankLast4: "5390",
        status: "processing",
        createdById: nusrat,
        firstApprovedById: nusrat,
        firstApprovedAt: d("2026-11-03T09:00:00Z"),
        createdAt: d("2026-11-03T08:00:00Z"),
        updatedAt: d("2026-11-03T09:00:00Z"),
      },
      {
        id: uid("STL-0409"),
        publicId: "STL-0409",
        supplierId: uid("SUP-1012"),
        periodStart: d("2026-10-01"),
        periodEnd: d("2026-10-31"),
        grossMinor: 7260000n,
        feesMinor: 0n,
        netMinor: 7260000n,
        currency: "USD",
        netUsdMinor: 7260000n,
        payoutReference: "BATCH-0409",
        bankLast4: "7744",
        status: "paid",
        paidAt: d("2026-11-20T10:00:00Z"),
        requiresSecondApproval: true,
        createdById: nusrat,
        firstApprovedById: nusrat,
        firstApprovedAt: d("2026-11-17T09:00:00Z"),
        secondApprovedById: superAdmin,
        secondApprovedAt: d("2026-11-18T09:00:00Z"),
        createdAt: d("2026-11-17T08:00:00Z"),
        updatedAt: d("2026-11-20T10:00:00Z"),
      },
    ],
  });
  await db.settlementItem.createMany({
    skipDuplicates: true,
    data: [
      {
        id: uid("stlitem:0412:23950"),
        settlementId: uid("STL-0412"),
        orderId: uid("ORD-23950"),
        paymentId: uid("pay:ORD-23950"),
        grossMinor: 1635000n,
        feeMinor: 0n,
        netMinor: 1635000n,
      },
      {
        id: uid("stlitem:0409:23902"),
        settlementId: uid("STL-0409"),
        orderId: uid("ORD-23902"),
        paymentId: uid("pay:ORD-23902"),
        grossMinor: 7260000n,
        feeMinor: 0n,
        netMinor: 7260000n,
      },
    ],
  });

  // ---- invoices (supplier-uploaded PI/CI, B-19) --------------------------------------------------
  const inv: [string, string, "proforma" | "commercial", string, string][] = [
    ["INV-4401", "ORD-24018", "proforma", "PI-RJM-2610-014", "2026-10-07"],
    ["INV-4402", "ORD-24018", "commercial", "CI-RJM-2611-031", "2026-11-14"],
    ["INV-4403", "ORD-24011", "proforma", "PI-AA-2611-007", "2026-11-03"],
    ["INV-4404", "ORD-23987", "commercial", "CI-SFI-2610-052", "2026-10-19"],
    ["INV-4405", "ORD-23950", "commercial", "CI-NHT-2609-019", "2026-09-16"],
    ["INV-4406", "ORD-23902", "commercial", "CI-SSE-2609-044", "2026-08-30"],
  ];
  await insertMany("invoices", inv, (rows) =>
    db.invoice.createMany({
      skipDuplicates: true,
      data: rows.map(([id, order, type, number, at]) => {
        const o = ORDERS.find((x) => x.id === order)!;
        return {
          id: uid(id),
          publicId: id,
          orderId: uid(order),
          type,
          number,
          amountMinor: BigInt(o.qty) * BigInt(o.price),
          currency: o.cur ?? "USD",
          fileObjectId: SAMPLE_DOC_ID,
          issuedAt: d(`${at}T09:00:00Z`),
          issuedById: supplierUser(o.supplier),
          createdAt: d(`${at}T09:00:00Z`),
          updatedAt: d(`${at}T09:00:00Z`),
        };
      }),
    }),
  );
}
