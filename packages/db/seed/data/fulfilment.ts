// M4 fulfilment seed data (T4-05; scope §6 "Seed", spec 11, D-20). FICTIONAL: invented companies and people,
// e-mail on example.test, money in minor units with an ISO currency. Wireframe-only IDs (ORD-24020/22/25/27/31/33,
// SHP-7741/52/60/65, DSP-0112/0114 …) are deliberately not used: new orders are ORD-24040..24054, new shipments
// SHP-7736..7740 and 7742/7743, the new dispute DSP-0108, the suspended supplier SUP-1022.
//
// Every history below follows the corrected machines (ADR-010, CTO D1/D2/D4): a shipment is created in `ready` once its
// order is Ready for Shipment; the order follows the shipment (BR-ORD-13) and steps through every intermediate status;
// the payment tracking record is created `awaiting` when the supplier accepts and moves to `pending_clearance` on the
// delivery confirmation (buyer or CRON-05). Times are relative to the seed clock NOW = 2026-11-29T09:00Z.

/** Spec 11 carrier reference list (CARR-01, D-02 manual entry). Templates are https and contain `{tracking}`. */
export const SEED_CARRIERS: {
  code: string;
  name: string;
  modes: ("sea_fcl" | "sea_lcl" | "air" | "courier" | "road")[];
  template: string;
}[] = [
  { code: "maersk", name: "Maersk", modes: ["sea_fcl", "sea_lcl"], template: "https://www.maersk.com/tracking/{tracking}" },
  { code: "msc", name: "MSC", modes: ["sea_fcl", "sea_lcl"], template: "https://www.msc.com/en/track-a-shipment?trackingNumber={tracking}" },
  { code: "cma-cgm", name: "CMA CGM", modes: ["sea_fcl", "sea_lcl"], template: "https://www.cma-cgm.com/ebusiness/tracking/search?Reference={tracking}" },
  { code: "hapag-lloyd", name: "Hapag-Lloyd", modes: ["sea_fcl", "sea_lcl"], template: "https://www.hapag-lloyd.com/en/online-business/track/track-by-container-solution.html?container={tracking}" },
  { code: "one", name: "ONE", modes: ["sea_fcl", "sea_lcl"], template: "https://ecomm.one-line.com/one-ecom/manage-shipment/cargo-tracking?trakNoParam={tracking}" },
  { code: "evergreen", name: "Evergreen", modes: ["sea_fcl", "sea_lcl"], template: "https://ct.shipmentlink.com/servlet/TDB1_CargoTracking.do?SEL=s_cntr&NO={tracking}" },
  { code: "dhl", name: "DHL", modes: ["air", "courier"], template: "https://www.dhl.com/global-en/home/tracking/tracking-express.html?tracking-id={tracking}" },
  { code: "fedex", name: "FedEx", modes: ["air", "courier"], template: "https://www.fedex.com/fedextrack/?trknbr={tracking}" },
  { code: "ups", name: "UPS", modes: ["air", "courier"], template: "https://www.ups.com/track?tracknum={tracking}" },
  { code: "emirates-skycargo", name: "Emirates SkyCargo", modes: ["air"], template: "https://www.skycargo.com/track-shipment?awb={tracking}" },
];

/**
 * A supplier suspended after its order was accepted: the order continues (BR-SUP-04; BR-SUP-07 / B-90 stays off,
 * FF_SUSPENDED_SUPPLIER_ORDERS). It has no products, so no public page or listing changes (BR-SUP-01/02).
 */
export const M4_SUSPENDED_SUPPLIER = {
  id: "SUP-1022",
  legalName: "Kushiara Cane & Bamboo Works Ltd.",
  slug: "kushiara-cane-bamboo-works",
  division: "Sylhet",
  district: "Sylhet",
  area: "Tilagarh",
  postcode: "3100",
  since: 2013,
  staff: 140,
  products: ["Cane baskets", "Bamboo storage trays", "Rattan lampshades"],
  markets: ["EU", "UK"],
  categories: ["handicrafts"],
  owner: { name: "Delwar Hossen", email: "delwar.hossen@example.test" },
  verifiedAt: "2026-06-10T09:00:00Z",
  suspendedAt: "2026-11-20T10:00:00Z",
  suspendReason: "Export registration certificate (ERC) lapsed; suspended until a renewed certificate is reviewed.",
} as const;

export type Who = "buyer" | "supplier" | "logistics" | "ops" | "finance" | "system";
export type ShipStatus =
  | "ready"
  | "booked"
  | "picked_up"
  | "at_origin_port"
  | "departed"
  | "in_transit"
  | "arrived"
  | "customs_cleared"
  | "out_for_delivery"
  | "delivered";
/** [status, at, location, recorded by, note?]. `system` = the buyer's confirmation delivered it (ORD-08). */
export type ShipEv = [ShipStatus, string, string, "supplier" | "admin" | "system", string?];

export interface M4ShipmentDef {
  id: string;
  method: "sea_fcl" | "sea_lcl" | "air" | "courier" | "road";
  carrierCode: string | null; // null: free-text carrier, no tracking link (D-02)
  carrier: string;
  tracking: string | null;
  trackingAt?: string; // when the tracking number was added (BR-NOT-07)
  container?: string;
  vessel?: string;
  origin: string;
  dest: string;
  etd: string;
  eta: string;
  delay?: { at: string; reason: string; newEta: string };
  evidence?: boolean; // Ops delivery evidence (ASHP-05, BR-ORD-15)
  buyerReminderAt?: string; // SORD-10 remind buyer to confirm (BR-ORD-17)
  cond?: "good" | "damaged" | "short";
  events: ShipEv[];
}

export interface M4OrderDef {
  id: string;
  buyer: string;
  supplier: string;
  product: string | null;
  item: string;
  qty: number;
  unit: string;
  price: number; // minor units per unit
  cur?: "USD" | "BDT";
  fx?: string;
  incoterm: string;
  terms: string;
  to: { city: string; country: string };
  status:
    | "draft"
    | "pending_supplier_acceptance"
    | "accepted"
    | "processing"
    | "ready_for_shipment"
    | "shipped"
    | "in_transit"
    | "delivered"
    | "payment_cleared"
    | "completed"
    | "cancelled"
    | "rejected"
    | "on_hold";
  draftAt?: string;
  submittedAt?: string;
  extend?: { at: string; to: string; reason: string };
  acceptedAt?: string;
  processingAt?: string;
  readyAt?: string;
  shipment?: M4ShipmentDef;
  confirm?: { at: string; auto: boolean; condition: "good" | "damaged" | "short"; photo?: boolean };
  cancel?: { at: string; by: Who; reason: string };
  reject?: { at: string; reason: string };
  hold?: { at: string; reason: string };
  dispute?: { id: string; at: string; category: string; description: string; claimedMinor: bigint };
  flags?: { type: OrderFlagType; at: string; severity: "low" | "medium" | "high"; reason: string }[];
  progressNote?: { at: string; note: string };
  staffNote?: { at: string; body: string; onShipment?: boolean };
  po?: string;
  // M5 (T5-05, seed/data/money-support.ts): Finance clearance (PAY-05, CTO D4) moves the order to Payment Cleared and,
  // while FF_COMPLETE_ON_SETTLEMENT is off (B-12), to Completed in the same instant (system).
  cleared?: { at: string };
  completed?: { at: string };
  /** An open dispute the M5 seed creates (the M4 `dispute` field is the M4 seed's own DSP-0108). */
  hasOpenDispute?: boolean;
  /** The payment row and its history are written by the M5 seed (money-support.ts), not by the D1 M4 path. */
  m5Payment?: boolean;
}

export type OrderFlagType =
  | "late_acceptance"
  | "production_delay"
  | "shipment_delayed"
  | "document_missing"
  | "payment_exception"
  | "supplier_suspended"
  | "delivery_issue";

export const M4_ORDERS: M4OrderDef[] = [
  // Draft direct order request ("cart", CTO D6): never placed, so no submitted time, deadline or placed-by user.
  {
    id: "ORD-24040",
    buyer: "BUY-2004",
    supplier: "SUP-1004",
    product: "PRD-5401",
    item: "Full-Grain Leather Bifold Wallet",
    qty: 600,
    unit: "pc",
    price: 510,
    incoterm: "FOB",
    terms: "50/50 T/T",
    to: { city: "Felixstowe", country: "GB" },
    status: "draft",
    draftAt: "2026-11-27T14:00:00Z",
  },
  // Pending Supplier Acceptance for 4 days (late acceptance; auto-cancels at 5 days, CRON-04 boundary 30 Nov 09:00).
  {
    id: "ORD-24041",
    buyer: "BUY-2006",
    supplier: "SUP-1006",
    product: "PRD-5601",
    item: "300TC Cotton Percale Bed Sheet Set (Queen)",
    qty: 1000,
    unit: "set",
    price: 1040,
    incoterm: "FOB",
    terms: "30/70 T/T",
    to: { city: "Aarhus", country: "DK" },
    status: "pending_supplier_acceptance",
    draftAt: "2026-11-24T15:00:00Z",
    submittedAt: "2026-11-25T09:00:00Z",
    flags: [
      {
        type: "late_acceptance",
        at: "2026-11-28T10:00:00Z",
        severity: "medium",
        reason: "Four days without a supplier decision; the order auto-cancels tomorrow morning.",
      },
    ],
  },
  // Accepted after an Ops deadline extension (BR-ORD-09); payment record awaiting (D1).
  {
    id: "ORD-24042",
    buyer: "BUY-2002",
    supplier: "SUP-1002",
    product: "PRD-5202",
    item: "Men's Fleece Pullover Hoodie 320 GSM",
    qty: 2000,
    unit: "pc",
    price: 740,
    incoterm: "FOB",
    terms: "30/70 T/T",
    to: { city: "New York", country: "US" },
    status: "accepted",
    draftAt: "2026-11-19T12:00:00Z",
    submittedAt: "2026-11-20T09:00:00Z",
    extend: {
      at: "2026-11-24T11:00:00Z",
      to: "2026-11-27T09:00:00Z",
      reason: "Supplier asked for two more days to confirm fleece fabric availability with the mill.",
    },
    acceptedAt: "2026-11-26T10:00:00Z",
  },
  // Ready for Shipment with its shipment just created in `ready` (D4), no tracking yet.
  {
    id: "ORD-24043",
    buyer: "BUY-2001",
    supplier: "SUP-1011",
    product: "PRD-6101",
    item: "5-Ply Corrugated Export Carton",
    qty: 20000,
    unit: "pc",
    price: 45,
    incoterm: "FOB",
    terms: "T/T in advance",
    to: { city: "Hamburg", country: "DE" },
    status: "ready_for_shipment",
    draftAt: "2026-11-01T15:00:00Z",
    submittedAt: "2026-11-02T09:00:00Z",
    acceptedAt: "2026-11-03T10:00:00Z",
    processingAt: "2026-11-04T08:00:00Z",
    readyAt: "2026-11-26T07:00:00Z",
    shipment: {
      id: "SHP-7736",
      method: "sea_lcl",
      carrierCode: "msc",
      carrier: "MSC",
      tracking: null,
      origin: "Chattogram (CTG)",
      dest: "Hamburg",
      etd: "2026-12-03",
      eta: "2027-01-05",
      events: [["ready", "2026-11-26T08:00:00Z", "Cumilla factory", "supplier", "Palletised and wrapped, awaiting booking"]],
    },
  },
  // Shipped without a tracking number (Missing Tracking, BR-SHP-02).
  {
    id: "ORD-24044",
    buyer: "BUY-2003",
    supplier: "SUP-1007",
    product: "PRD-5701",
    item: "Handwoven Seagrass Storage Basket (Set of 3)",
    qty: 600,
    unit: "set",
    price: 620,
    incoterm: "FOB",
    terms: "50/50 T/T",
    to: { city: "Lyon", country: "FR" },
    status: "shipped",
    draftAt: "2026-10-19T10:00:00Z",
    submittedAt: "2026-10-20T09:00:00Z",
    acceptedAt: "2026-10-21T10:00:00Z",
    processingAt: "2026-10-22T08:00:00Z",
    readyAt: "2026-11-20T07:00:00Z",
    shipment: {
      id: "SHP-7737",
      method: "sea_lcl",
      carrierCode: "evergreen",
      carrier: "Evergreen",
      tracking: null,
      origin: "Chattogram (CTG)",
      dest: "Antwerp",
      etd: "2026-11-27",
      eta: "2026-12-24",
      events: [
        ["ready", "2026-11-20T08:00:00Z", "Dhaka (Mirpur) warehouse", "supplier"],
        ["picked_up", "2026-11-24T08:00:00Z", "Dhaka (Mirpur)", "supplier", "Handed to the forwarder's truck"],
      ],
    },
  },
  // In Transit with a Delayed shipment (reason + new ETA) and an order message thread.
  {
    id: "ORD-24045",
    buyer: "BUY-2008",
    supplier: "SUP-1008",
    product: "PRD-5801",
    item: "Kalijira Aromatic Rice 25kg",
    qty: 800,
    unit: "bag",
    price: 3400,
    incoterm: "CIF",
    terms: "L/C at sight",
    to: { city: "Yokohama", country: "JP" },
    status: "in_transit",
    submittedAt: "2026-10-01T09:00:00Z",
    acceptedAt: "2026-10-02T10:00:00Z",
    processingAt: "2026-10-03T08:00:00Z",
    readyAt: "2026-10-28T07:00:00Z",
    shipment: {
      id: "SHP-7738",
      method: "sea_fcl",
      carrierCode: "one",
      carrier: "ONE",
      tracking: "ONEU4471902",
      trackingAt: "2026-10-30T09:00:00Z",
      container: "ONEU 4471902 (1x20')",
      vessel: "ONE Fortitude (fictional)",
      origin: "Chattogram (CTG)",
      dest: "Yokohama",
      etd: "2026-11-05",
      eta: "2026-11-26",
      delay: {
        at: "2026-11-22T10:00:00Z",
        reason: "Transshipment at Port Klang rolled to the next vessel; the carrier advises about nine days.",
        newEta: "2026-12-05",
      },
      events: [
        ["ready", "2026-10-28T08:00:00Z", "Bogura mill", "supplier"],
        ["booked", "2026-10-30T09:00:00Z", "Chattogram", "supplier", "ONE booking confirmed"],
        ["picked_up", "2026-11-02T08:00:00Z", "Bogura", "supplier"],
        ["at_origin_port", "2026-11-03T08:00:00Z", "Chattogram (CTG)", "supplier"],
        ["departed", "2026-11-05T10:00:00Z", "Chattogram (CTG)", "supplier"],
        ["in_transit", "2026-11-08T06:00:00Z", "At sea", "supplier", "Transshipment via Port Klang"],
      ],
    },
    flags: [
      {
        type: "shipment_delayed",
        at: "2026-11-22T11:00:00Z",
        severity: "medium",
        reason: "Rolled at Port Klang; new ETA 5 Dec. Watch for a second roll before the buyer's season start.",
      },
    ],
    staffNote: {
      at: "2026-11-22T11:10:00Z",
      body: "Checked the carrier notice: next vessel departs Port Klang on 25 Nov. No action needed from the buyer yet.",
      onShipment: true,
    },
  },
  // Delivered 6 days ago, unconfirmed: the CRON-05 boundary is 30 Nov 09:00 (7 days). Buyer reminded after 3 days.
  {
    id: "ORD-24046",
    buyer: "BUY-2002",
    supplier: "SUP-1003",
    product: "PRD-5301",
    item: "Men's Slim Fit Stretch Denim Jeans 12oz",
    qty: 1500,
    unit: "pc",
    price: 860,
    incoterm: "FOB",
    terms: "30/70 T/T",
    to: { city: "New York", country: "US" },
    status: "delivered",
    submittedAt: "2026-09-20T09:00:00Z",
    acceptedAt: "2026-09-21T10:00:00Z",
    processingAt: "2026-09-22T08:00:00Z",
    readyAt: "2026-10-20T07:00:00Z",
    shipment: {
      id: "SHP-7739",
      method: "sea_fcl",
      carrierCode: "hapag-lloyd",
      carrier: "Hapag-Lloyd",
      tracking: "HLXU3390418",
      trackingAt: "2026-10-23T09:00:00Z",
      container: "HLXU 3390418 (1x40')",
      origin: "Chattogram (CTG)",
      dest: "New York/New Jersey",
      etd: "2026-10-25",
      eta: "2026-11-20",
      buyerReminderAt: "2026-11-26T10:00:00Z",
      events: [
        ["ready", "2026-10-20T08:00:00Z", "Narayanganj factory", "supplier"],
        ["picked_up", "2026-10-23T08:00:00Z", "Narayanganj", "supplier"],
        ["departed", "2026-10-25T10:00:00Z", "Chattogram (CTG)", "supplier"],
        ["in_transit", "2026-10-27T06:00:00Z", "At sea", "supplier"],
        ["arrived", "2026-11-19T10:00:00Z", "New York/New Jersey", "supplier"],
        ["customs_cleared", "2026-11-21T10:00:00Z", "New York/New Jersey", "supplier"],
        ["out_for_delivery", "2026-11-22T08:00:00Z", "Newark", "supplier"],
        ["delivered", "2026-11-23T09:00:00Z", "New York", "supplier", "Delivered to the buyer's warehouse"],
      ],
    },
  },
  // Delivered 8 days ago with an open dispute: CRON-05 skips it (BR-DSP-02), the due date has passed.
  {
    id: "ORD-24047",
    buyer: "BUY-2004",
    supplier: "SUP-1009",
    product: "PRD-5901",
    item: "Bicycle Crank Arm Set, Forged Alloy",
    qty: 2000,
    unit: "set",
    price: 370,
    incoterm: "FOB",
    terms: "50/50 T/T",
    to: { city: "Felixstowe", country: "GB" },
    status: "delivered",
    submittedAt: "2026-09-25T09:00:00Z",
    acceptedAt: "2026-09-26T10:00:00Z",
    processingAt: "2026-09-27T08:00:00Z",
    readyAt: "2026-10-22T07:00:00Z",
    shipment: {
      id: "SHP-7740",
      method: "sea_lcl",
      carrierCode: "cma-cgm",
      carrier: "CMA CGM",
      tracking: "CMAU5120774",
      trackingAt: "2026-10-25T09:00:00Z",
      origin: "Chattogram (CTG)",
      dest: "Felixstowe",
      etd: "2026-10-27",
      eta: "2026-11-18",
      cond: "damaged",
      events: [
        ["ready", "2026-10-22T08:00:00Z", "Dhaka (Dholaikhal) workshop", "supplier"],
        ["picked_up", "2026-10-25T08:00:00Z", "Dhaka (Dholaikhal)", "supplier"],
        ["departed", "2026-10-27T10:00:00Z", "Chattogram (CTG)", "supplier"],
        ["in_transit", "2026-10-29T06:00:00Z", "At sea", "supplier"],
        ["arrived", "2026-11-17T10:00:00Z", "Felixstowe", "supplier"],
        ["delivered", "2026-11-21T09:00:00Z", "Felixstowe", "supplier"],
      ],
    },
    dispute: {
      id: "DSP-0108",
      at: "2026-11-22T10:00:00Z",
      category: "Damaged", // BR-DSP-06 label (was "Damaged goods" before M5; money-support.ts repairs old rows)
      description: "Corroded crank arms in 6 of 40 cartons (about 120 sets). Photos of the cartons and the arms attached.",
      claimedMinor: 44_400n,
    },
    flags: [
      {
        type: "delivery_issue",
        at: "2026-11-22T12:00:00Z",
        severity: "high",
        reason: "Buyer reports corrosion on arrival; dispute DSP-0108 opened.",
      },
    ],
  },
  // Delivered and confirmed by the buyer from In Transit (ORD-08, D2): payment awaiting -> pending_clearance (D1). BDT.
  {
    id: "ORD-24048",
    buyer: "BUY-2007",
    supplier: "SUP-1010",
    product: "PRD-6001",
    item: "16-pc Porcelain Dinner Set",
    qty: 500,
    unit: "set",
    price: 235000,
    cur: "BDT",
    fx: "0.00816327",
    incoterm: "DAP",
    terms: "T/T in advance",
    to: { city: "Dhaka", country: "BD" },
    status: "delivered",
    draftAt: "2026-11-09T12:00:00Z",
    submittedAt: "2026-11-10T09:00:00Z",
    acceptedAt: "2026-11-11T10:00:00Z",
    processingAt: "2026-11-12T08:00:00Z",
    readyAt: "2026-11-20T07:00:00Z",
    shipment: {
      id: "SHP-7742",
      method: "road",
      carrierCode: null,
      carrier: "Supplier's own covered van",
      tracking: "CHALLAN-MCL-2611-0412",
      trackingAt: "2026-11-23T08:00:00Z",
      origin: "Gazipur",
      dest: "Dhaka",
      etd: "2026-11-23",
      eta: "2026-11-24",
      cond: "good",
      events: [
        ["ready", "2026-11-20T08:00:00Z", "Gazipur factory", "supplier"],
        ["picked_up", "2026-11-23T08:00:00Z", "Gazipur", "supplier"],
        ["departed", "2026-11-23T10:00:00Z", "Gazipur", "supplier"],
        ["in_transit", "2026-11-23T14:00:00Z", "Dhaka–Gazipur highway", "supplier"],
        ["delivered", "2026-11-24T11:00:00Z", "Dhaka", "system", "Delivery confirmed by the buyer"],
      ],
    },
    confirm: { at: "2026-11-24T11:00:00Z", auto: false, condition: "good", photo: true },
  },
  // Auto-confirmed by CRON-05 seven days after delivery (air shipment, AWB): payment pending_clearance (D1).
  {
    id: "ORD-24049",
    buyer: "BUY-2001",
    supplier: "SUP-1005",
    product: "PRD-5501",
    item: "Men's Leather Derby Shoe",
    qty: 600,
    unit: "pair",
    price: 1590,
    incoterm: "FCA",
    terms: "T/T in advance",
    to: { city: "Hamburg", country: "DE" },
    status: "delivered",
    submittedAt: "2026-10-28T09:00:00Z",
    acceptedAt: "2026-10-29T10:00:00Z",
    processingAt: "2026-10-30T08:00:00Z",
    readyAt: "2026-11-12T07:00:00Z",
    shipment: {
      id: "SHP-7743",
      method: "air",
      carrierCode: "emirates-skycargo",
      carrier: "Emirates SkyCargo",
      tracking: "17644190327",
      trackingAt: "2026-11-13T09:00:00Z",
      origin: "Dhaka HSIA",
      dest: "Hamburg",
      etd: "2026-11-14",
      eta: "2026-11-15",
      events: [
        ["ready", "2026-11-12T08:00:00Z", "Chattogram EPZ factory", "supplier"],
        ["picked_up", "2026-11-13T08:00:00Z", "Chattogram EPZ", "supplier"],
        ["departed", "2026-11-14T10:00:00Z", "Dhaka HSIA", "supplier"],
        ["in_transit", "2026-11-14T20:00:00Z", "Dubai (transit)", "supplier"],
        ["arrived", "2026-11-15T09:00:00Z", "Hamburg", "supplier"],
        ["customs_cleared", "2026-11-17T10:00:00Z", "Hamburg", "supplier"],
        ["out_for_delivery", "2026-11-18T08:00:00Z", "Hamburg", "supplier"],
        ["delivered", "2026-11-19T15:00:00Z", "Hamburg", "supplier"],
      ],
    },
    confirm: { at: "2026-11-26T15:00:00Z", auto: true, condition: "good" },
  },
  // Cancelled by CRON-04: not accepted within 5 days (system actor).
  {
    id: "ORD-24050",
    buyer: "BUY-2005",
    supplier: "SUP-1004",
    product: "PRD-5401",
    item: "Full-Grain Leather Bifold Wallet",
    qty: 800,
    unit: "pc",
    price: 480,
    incoterm: "FOB",
    terms: "50/50 T/T",
    to: { city: "Genoa", country: "IT" },
    status: "cancelled",
    draftAt: "2026-11-17T10:00:00Z",
    submittedAt: "2026-11-18T09:00:00Z",
    cancel: { at: "2026-11-23T09:00:00Z", by: "system", reason: "Not accepted by the supplier within 5 days" },
  },
  // Cancelled by Operations after acceptance: the payment record stays `awaiting` (ADR-010 sign-off point 5).
  {
    id: "ORD-24051",
    buyer: "BUY-2008",
    supplier: "SUP-1012",
    product: "PRD-6201",
    item: "Frozen Black Tiger Shrimp HOSO 16/20",
    qty: 5000,
    unit: "kg",
    price: 1240,
    incoterm: "CIF",
    terms: "L/C at sight",
    to: { city: "Yokohama", country: "JP" },
    status: "cancelled",
    submittedAt: "2026-11-05T09:00:00Z",
    acceptedAt: "2026-11-06T10:00:00Z",
    cancel: {
      at: "2026-11-12T10:00:00Z",
      by: "ops",
      reason: "Both parties asked to cancel: the buyer's import permit for this lot was not renewed.",
    },
  },
  // Rejected by the supplier with a reason (BR-ORD-06).
  {
    id: "ORD-24052",
    buyer: "BUY-2001",
    supplier: "SUP-1002",
    product: "PRD-5201",
    item: "100% Organic Cotton Crew Neck T-Shirt 180 GSM",
    qty: 5000,
    unit: "pc",
    price: 290,
    incoterm: "FOB",
    terms: "30/70 T/T",
    to: { city: "Hamburg", country: "DE" },
    status: "rejected",
    draftAt: "2026-11-14T10:00:00Z",
    submittedAt: "2026-11-15T09:00:00Z",
    reject: {
      at: "2026-11-16T11:00:00Z",
      reason: "Our knitting lines are fully booked until February, so we cannot meet the requested ship date.",
    },
  },
  // On Hold from Processing by Operations (BR-ORD-10), with a staff note.
  {
    id: "ORD-24053",
    buyer: "BUY-2006",
    supplier: "SUP-1013",
    product: "PRD-6301",
    item: "Solid Mahogany Dining Table 6-Seater",
    qty: 60,
    unit: "pc",
    price: 23500,
    incoterm: "FOB",
    terms: "30/70 T/T",
    to: { city: "Aarhus", country: "DK" },
    status: "on_hold",
    submittedAt: "2026-10-25T09:00:00Z",
    acceptedAt: "2026-10-27T10:00:00Z",
    processingAt: "2026-10-29T08:00:00Z",
    hold: {
      at: "2026-11-25T10:00:00Z",
      reason: "Buyer reported a possible duplicate of an earlier order; checking with both parties before production continues.",
    },
    staffNote: {
      at: "2026-11-25T10:15:00Z",
      body: "Called the buyer: they will confirm by 1 Dec whether this order replaces their October request.",
    },
  },
  // Order of a supplier suspended after acceptance: continues (BR-SUP-04), Ops flag supplier_suspended.
  {
    id: "ORD-24054",
    buyer: "BUY-2004",
    supplier: "SUP-1022",
    product: null,
    item: "Bamboo storage trays (set of 4)",
    qty: 500,
    unit: "set",
    price: 450,
    incoterm: "FOB",
    terms: "50/50 T/T",
    to: { city: "Felixstowe", country: "GB" },
    status: "processing",
    submittedAt: "2026-11-03T09:00:00Z",
    acceptedAt: "2026-11-04T10:00:00Z",
    processingAt: "2026-11-06T08:00:00Z",
    flags: [
      {
        type: "supplier_suspended",
        at: "2026-11-20T11:00:00Z",
        severity: "high",
        reason: "SUP-1022 suspended on 20 Nov (ERC lapsed). Accepted order continues; monitor production updates.",
      },
    ],
  },
];

/** Order messages (ORD-10 / SORD-05): a thread on the delayed ORD-24045, one message with an attachment. */
export const M4_ORDER_MESSAGES: { k: string; order: string; from: "buyer" | "supplier"; body: string; at: string; attach?: boolean }[] = [
  { k: "1", order: "ORD-24045", from: "buyer", body: "We see the ETA moved to 5 Dec. Can you confirm the rice will still arrive before our 10 Dec store launch?", at: "2026-11-22T13:00:00Z" },
  { k: "2", order: "ORD-24045", from: "supplier", body: "Yes. The carrier confirmed the next vessel from Port Klang; the updated schedule is attached.", at: "2026-11-23T05:00:00Z", attach: true },
  { k: "3", order: "ORD-24045", from: "buyer", body: "Thank you, that works for us.", at: "2026-11-23T08:30:00Z" },
];

/** Order and shipment documents (SORD-08 / SSHP-07): every OrderDocumentKind, spec 11 certificates as `other` + label. */
export const M4_DOCUMENTS: {
  key: string;
  order: string;
  shipment?: string;
  kind: "pi" | "ci" | "packing_list" | "bl" | "awb" | "coo" | "inspection" | "other";
  label?: string;
  by: "buyer" | "supplier" | "logistics";
  at: string;
  number?: string;
  version?: number;
  supersedes?: string;
}[] = [
  { key: "ORD-24018:pi", order: "ORD-24018", kind: "pi", by: "supplier", at: "2026-10-07T11:00:00Z", number: "PI-RJM-2610-014" },
  { key: "ORD-24018:po", order: "ORD-24018", kind: "other", label: "Buyer purchase order HH-PO-5521", by: "buyer", at: "2026-10-07T12:00:00Z", number: "HH-PO-5521" },
  { key: "ORD-24018:ci", order: "ORD-24018", kind: "ci", by: "supplier", at: "2026-11-14T09:00:00Z", number: "CI-RJM-2611-031" },
  { key: "SHP-7731:packing_list", order: "ORD-24018", shipment: "SHP-7731", kind: "packing_list", by: "logistics", at: "2026-11-08T09:00:00Z" },
  { key: "SHP-7731:packing_list:v2", order: "ORD-24018", shipment: "SHP-7731", kind: "packing_list", by: "logistics", at: "2026-11-10T09:00:00Z", version: 2, supersedes: "SHP-7731:packing_list" },
  { key: "SHP-7731:coo", order: "ORD-24018", shipment: "SHP-7731", kind: "coo", label: "Certificate of Origin (GSP Form A)", by: "logistics", at: "2026-11-16T09:00:00Z" },
  { key: "SHP-7731:bl", order: "ORD-24018", shipment: "SHP-7731", kind: "bl", by: "logistics", at: "2026-11-19T07:30:00Z", number: "MAEU-BL-7731902" },
  { key: "SHP-7734:health", order: "ORD-23902", shipment: "SHP-7734", kind: "other", label: "Health Certificate", by: "supplier", at: "2026-08-31T09:00:00Z" },
  { key: "ORD-24043:pi", order: "ORD-24043", kind: "pi", by: "supplier", at: "2026-11-03T11:00:00Z", number: "PI-GPB-2611-009" },
  { key: "ORD-24044:ci", order: "ORD-24044", kind: "ci", by: "supplier", at: "2026-11-21T09:00:00Z", number: "CI-KRK-2611-022" },
  { key: "SHP-7737:coo", order: "ORD-24044", shipment: "SHP-7737", kind: "coo", label: "Certificate of Origin (EPB)", by: "supplier", at: "2026-11-22T09:00:00Z" },
  { key: "ORD-24045:inspection", order: "ORD-24045", kind: "inspection", label: "Pre-shipment inspection report", by: "supplier", at: "2026-10-27T09:00:00Z" },
  { key: "SHP-7738:phyto", order: "ORD-24045", shipment: "SHP-7738", kind: "other", label: "Phytosanitary Certificate", by: "supplier", at: "2026-11-01T09:00:00Z" },
  { key: "SHP-7738:bl", order: "ORD-24045", shipment: "SHP-7738", kind: "bl", by: "supplier", at: "2026-11-06T09:00:00Z", number: "ONEY-BL-4471902" },
  { key: "ORD-24049:ci", order: "ORD-24049", kind: "ci", by: "supplier", at: "2026-11-12T10:00:00Z", number: "CI-SFI-2611-061" },
  { key: "SHP-7743:awb", order: "ORD-24049", shipment: "SHP-7743", kind: "awb", by: "supplier", at: "2026-11-13T10:00:00Z", number: "176-44190327" },
];
