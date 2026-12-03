// M5 money, trust and support seed data (T5-05; scope §6 "Seed", spec 11, D-20). FICTIONAL: invented companies and
// people (spec 11 parties only), e-mail on example.test, money in minor units with an ISO currency. Times are relative
// to the seed clock NOW = 2026-11-29T09:00Z (seed/helpers.ts).
//
// Wireframe-only IDs are not used (D-20): DSP-0112/0114, SHP-7752, TKT-8826/8830, STL-33xx, INV-10xxx, PAY-1xxx and
// the wireframe companies. New IDs: orders ORD-24060..24069, shipments SHP-7744..7751 / 7753 / 7754, disputes
// DSP-0109/0110/0111/0113/0115/0116, settlements STL-0414..0416, invoices INV-4407..4411, tickets TKT-8822..8825,
// 8827..8829, 8831, KB-0114/0115.
//
// Every history follows the machines in @tenzen/shared status-machines.ts and the M5 decisions:
// - payment (D1, D2, D3, D4): `awaiting` on acceptance, `received` on a recorded receipt, `pending_clearance` on the
//   delivery confirmation (eligible 3 days later), `on_hold` from Received / Pending Clearance by Finance (reason) or by
//   a dispute (prior status stored), released to the stored status, `cleared` by Finance (order → Payment Cleared →
//   Completed at once while FF_COMPLETE_ON_SETTLEMENT is off), `settled` when its settlement is paid, refunds recorded
//   by Finance after a refund decision (PAY-08);
// - settlement (D5, B-15): one supplier, one currency, fees 0 (B-17), the two-person bar on USD minor units frozen at
//   creation, a failed batch keeps its payments `cleared`;
// - dispute (D7): Open → Investigating → (Waiting for Information → Investigating) → Resolved → Closed after 7 days
//   (CRON-08, system); resolving the last open dispute releases dispute holds only (BR-DSP-11);
// - ticket (D8, BR-TKT-02/03/04/05): due times per priority on the B-30 calendar; Resolved auto-closes after 5 days.
import type { M4OrderDef } from "./fulfilment";

// ---- orders (written by fulfilment.ts with every other order; payments by money-support.ts) -----------------------

export const M5_ORDERS: M4OrderDef[] = [
  // Pending Clearance 2 days after confirmation: eligible tomorrow (30 Nov 09:00). Receipt recorded with a reference.
  {
    id: "ORD-24060",
    buyer: "BUY-2003",
    supplier: "SUP-1006",
    product: "PRD-5601",
    item: "300TC Cotton Percale Bed Sheet Set (Queen)",
    qty: 1200,
    unit: "set",
    price: 1060,
    incoterm: "FCA",
    terms: "T/T in advance",
    to: { city: "Lyon", country: "FR" },
    status: "delivered",
    submittedAt: "2026-10-19T09:00:00Z",
    acceptedAt: "2026-10-20T10:00:00Z",
    processingAt: "2026-10-21T08:00:00Z",
    readyAt: "2026-11-18T07:00:00Z",
    shipment: {
      id: "SHP-7744",
      method: "air",
      carrierCode: "emirates-skycargo",
      carrier: "Emirates SkyCargo",
      tracking: "17644207715",
      trackingAt: "2026-11-20T09:00:00Z",
      origin: "Dhaka HSIA",
      dest: "Lyon",
      etd: "2026-11-21",
      eta: "2026-11-23",
      events: [
        ["ready", "2026-11-18T08:00:00Z", "Narsingdi factory", "supplier"],
        ["picked_up", "2026-11-20T08:00:00Z", "Narsingdi", "supplier"],
        ["departed", "2026-11-21T10:00:00Z", "Dhaka HSIA", "supplier"],
        ["in_transit", "2026-11-21T20:00:00Z", "Dubai (transit)", "supplier"],
        ["arrived", "2026-11-22T09:00:00Z", "Paris CDG", "supplier"],
        ["customs_cleared", "2026-11-24T10:00:00Z", "Paris CDG", "supplier"],
        ["out_for_delivery", "2026-11-25T08:00:00Z", "Lyon", "supplier"],
        ["delivered", "2026-11-25T14:00:00Z", "Lyon", "supplier"],
      ],
    },
    confirm: { at: "2026-11-27T09:00:00Z", auto: false, condition: "good" },
    m5Payment: true,
  },
  // Held by Finance (PAY-06, reason) while Pending Clearance; eligible since 20 Nov but blocked by the hold (D2).
  {
    id: "ORD-24061",
    buyer: "BUY-2001",
    supplier: "SUP-1001",
    product: "PRD-5102",
    item: 'Natural Hessian Cloth 10oz, 40" width',
    qty: 20000,
    unit: "m",
    price: 70,
    incoterm: "FOB",
    terms: "30/70 T/T",
    to: { city: "Hamburg", country: "DE" },
    status: "delivered",
    submittedAt: "2026-09-14T09:00:00Z",
    acceptedAt: "2026-09-15T10:00:00Z",
    processingAt: "2026-09-16T08:00:00Z",
    readyAt: "2026-10-08T07:00:00Z",
    shipment: {
      id: "SHP-7745",
      method: "sea_fcl",
      carrierCode: "maersk",
      carrier: "Maersk",
      tracking: "MSKU7745310",
      trackingAt: "2026-10-10T09:00:00Z",
      container: "MSKU 7745310 (1x20')",
      origin: "Chattogram (CTG)",
      dest: "Hamburg",
      etd: "2026-10-12",
      eta: "2026-11-12",
      events: [
        ["ready", "2026-10-08T08:00:00Z", "Khulna mill", "supplier"],
        ["picked_up", "2026-10-10T08:00:00Z", "Khulna", "supplier"],
        ["departed", "2026-10-12T10:00:00Z", "Chattogram (CTG)", "supplier"],
        ["in_transit", "2026-10-14T06:00:00Z", "At sea", "supplier"],
        ["arrived", "2026-11-11T10:00:00Z", "Hamburg", "supplier"],
        ["customs_cleared", "2026-11-13T10:00:00Z", "Hamburg", "supplier"],
        ["delivered", "2026-11-15T09:00:00Z", "Hamburg", "supplier"],
      ],
    },
    confirm: { at: "2026-11-17T10:00:00Z", auto: false, condition: "good" },
    m5Payment: true,
  },
  // Cleared and Completed (D4); in the Scheduled settlement STL-0415 above USD 50,000 with one approval (B-15).
  {
    id: "ORD-24062",
    buyer: "BUY-2002",
    supplier: "SUP-1002",
    product: "PRD-5202",
    item: "Men's Fleece Pullover Hoodie 320 GSM",
    qty: 8000,
    unit: "pc",
    price: 740,
    incoterm: "FOB",
    terms: "30/70 T/T",
    to: { city: "New York", country: "US" },
    status: "completed",
    submittedAt: "2026-07-20T09:00:00Z",
    acceptedAt: "2026-07-21T10:00:00Z",
    processingAt: "2026-07-23T08:00:00Z",
    readyAt: "2026-09-18T07:00:00Z",
    shipment: {
      id: "SHP-7746",
      method: "sea_fcl",
      carrierCode: "hapag-lloyd",
      carrier: "Hapag-Lloyd",
      tracking: "HLXU7746021",
      trackingAt: "2026-09-20T09:00:00Z",
      container: "HLXU 7746021 (1x40'HC)",
      origin: "Chattogram (CTG)",
      dest: "New York/New Jersey",
      etd: "2026-09-22",
      eta: "2026-10-20",
      events: [
        ["ready", "2026-09-18T08:00:00Z", "Gazipur factory", "supplier"],
        ["picked_up", "2026-09-20T08:00:00Z", "Gazipur", "supplier"],
        ["departed", "2026-09-22T10:00:00Z", "Chattogram (CTG)", "supplier"],
        ["in_transit", "2026-09-24T06:00:00Z", "At sea", "supplier"],
        ["arrived", "2026-10-21T10:00:00Z", "New York/New Jersey", "supplier"],
        ["customs_cleared", "2026-10-23T10:00:00Z", "New York/New Jersey", "supplier"],
        ["out_for_delivery", "2026-10-27T08:00:00Z", "Secaucus", "supplier"],
        ["delivered", "2026-10-28T09:00:00Z", "New York", "supplier"],
      ],
    },
    confirm: { at: "2026-10-30T09:00:00Z", auto: false, condition: "good" },
    cleared: { at: "2026-11-04T08:00:00Z" },
    completed: { at: "2026-11-04T08:00:00Z" },
    m5Payment: true,
  },
  // Cleared and Completed after a rejected claim (DSP-0113); its settlement STL-0416 Failed (bank returned it).
  {
    id: "ORD-24063",
    buyer: "BUY-2005",
    supplier: "SUP-1004",
    product: "PRD-5401",
    item: "Full-Grain Leather Bifold Wallet",
    qty: 2000,
    unit: "pc",
    price: 480,
    incoterm: "FOB",
    terms: "50/50 T/T",
    to: { city: "Genoa", country: "IT" },
    status: "completed",
    submittedAt: "2026-08-25T09:00:00Z",
    acceptedAt: "2026-08-26T10:00:00Z",
    processingAt: "2026-08-27T08:00:00Z",
    readyAt: "2026-09-24T07:00:00Z",
    shipment: {
      id: "SHP-7747",
      method: "sea_lcl",
      carrierCode: "msc",
      carrier: "MSC",
      tracking: "MSCU7747193",
      trackingAt: "2026-09-26T09:00:00Z",
      origin: "Chattogram (CTG)",
      dest: "Genoa",
      etd: "2026-09-28",
      eta: "2026-10-18",
      events: [
        ["ready", "2026-09-24T08:00:00Z", "Savar (Hemayetpur) workshop", "supplier"],
        ["picked_up", "2026-09-26T08:00:00Z", "Savar (Hemayetpur)", "supplier"],
        ["departed", "2026-09-28T10:00:00Z", "Chattogram (CTG)", "supplier"],
        ["in_transit", "2026-09-30T06:00:00Z", "At sea", "supplier"],
        ["arrived", "2026-10-17T10:00:00Z", "Genoa", "supplier"],
        ["customs_cleared", "2026-10-19T10:00:00Z", "Genoa", "supplier"],
        ["delivered", "2026-10-20T09:00:00Z", "Genoa", "supplier"],
      ],
    },
    confirm: { at: "2026-10-22T09:00:00Z", auto: false, condition: "good" },
    cleared: { at: "2026-10-28T08:00:00Z" },
    completed: { at: "2026-10-28T08:00:00Z" },
    m5Payment: true,
  },
  // Domestic BDT order, Cleared and Completed; in the Scheduled BDT settlement STL-0414 (one approval, FX-03 rate).
  {
    id: "ORD-24064",
    buyer: "BUY-2007",
    supplier: "SUP-1011",
    product: "PRD-6101",
    item: "5-Ply Corrugated Export Carton",
    qty: 40000,
    unit: "pc",
    price: 5200,
    cur: "BDT",
    fx: "0.00816327",
    incoterm: "DAP",
    terms: "T/T in advance",
    to: { city: "Dhaka", country: "BD" },
    status: "completed",
    submittedAt: "2026-10-12T09:00:00Z",
    acceptedAt: "2026-10-13T10:00:00Z",
    processingAt: "2026-10-14T08:00:00Z",
    readyAt: "2026-10-30T07:00:00Z",
    shipment: {
      id: "SHP-7748",
      method: "road",
      carrierCode: null,
      carrier: "Supplier's own covered van",
      tracking: "CHALLAN-GPB-2610-0188",
      trackingAt: "2026-10-31T08:00:00Z",
      origin: "Cumilla",
      dest: "Dhaka",
      etd: "2026-10-31",
      eta: "2026-11-01",
      events: [
        ["ready", "2026-10-30T08:00:00Z", "Cumilla factory", "supplier"],
        ["picked_up", "2026-10-31T08:00:00Z", "Cumilla", "supplier"],
        ["departed", "2026-10-31T09:00:00Z", "Cumilla", "supplier"],
        ["in_transit", "2026-10-31T12:00:00Z", "Dhaka–Chattogram highway", "supplier"],
        ["delivered", "2026-11-01T10:00:00Z", "Dhaka", "supplier"],
      ],
    },
    confirm: { at: "2026-11-02T10:00:00Z", auto: false, condition: "good" },
    cleared: { at: "2026-11-09T08:00:00Z" },
    completed: { at: "2026-11-09T08:00:00Z" },
    m5Payment: true,
  },
  // Cleared and Completed, in no settlement yet (STL-02 can batch it). The supplier's payment claim DSP-0116 ended in a
  // mutual agreement before clearance; the balance arrived USD 120.00 short.
  {
    id: "ORD-24065",
    buyer: "BUY-2008",
    supplier: "SUP-1005",
    product: "PRD-5501",
    item: "Men's Leather Derby Shoe",
    qty: 900,
    unit: "pair",
    price: 1620,
    incoterm: "FOB",
    terms: "30/70 T/T",
    to: { city: "Yokohama", country: "JP" },
    status: "completed",
    submittedAt: "2026-08-10T09:00:00Z",
    acceptedAt: "2026-08-11T10:00:00Z",
    processingAt: "2026-08-12T08:00:00Z",
    readyAt: "2026-10-02T07:00:00Z",
    shipment: {
      id: "SHP-7749",
      method: "sea_fcl",
      carrierCode: "one",
      carrier: "ONE",
      tracking: "ONEU7749552",
      trackingAt: "2026-10-04T09:00:00Z",
      container: "ONEU 7749552 (1x20')",
      origin: "Chattogram (CTG)",
      dest: "Yokohama",
      etd: "2026-10-06",
      eta: "2026-10-30",
      events: [
        ["ready", "2026-10-02T08:00:00Z", "Chattogram EPZ factory", "supplier"],
        ["picked_up", "2026-10-04T08:00:00Z", "Chattogram EPZ", "supplier"],
        ["at_origin_port", "2026-10-05T08:00:00Z", "Chattogram (CTG)", "supplier"],
        ["departed", "2026-10-06T10:00:00Z", "Chattogram (CTG)", "supplier"],
        ["in_transit", "2026-10-08T06:00:00Z", "At sea", "supplier"],
        ["arrived", "2026-10-29T10:00:00Z", "Yokohama", "supplier"],
        ["customs_cleared", "2026-10-31T10:00:00Z", "Yokohama", "supplier"],
        ["delivered", "2026-11-03T09:00:00Z", "Yokohama", "supplier"],
      ],
    },
    confirm: { at: "2026-11-04T09:00:00Z", auto: false, condition: "good" },
    cleared: { at: "2026-11-10T08:00:00Z" },
    completed: { at: "2026-11-10T08:00:00Z" },
    m5Payment: true,
  },
  // Confirmed, then disputed (DSP-0109, Waiting for Information from the supplier, escalated): payment held by the
  // dispute from Pending Clearance (D3).
  {
    id: "ORD-24066",
    buyer: "BUY-2004",
    supplier: "SUP-1008",
    product: "PRD-5801",
    item: "Kalijira Aromatic Rice 25kg",
    qty: 400,
    unit: "bag",
    price: 3400,
    incoterm: "CIF",
    terms: "T/T in advance",
    to: { city: "Felixstowe", country: "GB" },
    status: "delivered",
    submittedAt: "2026-09-28T09:00:00Z",
    acceptedAt: "2026-09-29T10:00:00Z",
    processingAt: "2026-09-30T08:00:00Z",
    readyAt: "2026-10-12T07:00:00Z",
    shipment: {
      id: "SHP-7750",
      method: "sea_fcl",
      carrierCode: "cma-cgm",
      carrier: "CMA CGM",
      tracking: "CMAU7750448",
      trackingAt: "2026-10-14T09:00:00Z",
      container: "CMAU 7750448 (1x20')",
      origin: "Chattogram (CTG)",
      dest: "Felixstowe",
      etd: "2026-10-16",
      eta: "2026-11-14",
      events: [
        ["ready", "2026-10-12T08:00:00Z", "Bogura mill", "supplier"],
        ["picked_up", "2026-10-14T08:00:00Z", "Bogura", "supplier"],
        ["departed", "2026-10-16T10:00:00Z", "Chattogram (CTG)", "supplier"],
        ["in_transit", "2026-10-18T06:00:00Z", "At sea", "supplier"],
        ["arrived", "2026-11-13T10:00:00Z", "Felixstowe", "supplier"],
        ["customs_cleared", "2026-11-16T10:00:00Z", "Felixstowe", "supplier"],
        ["delivered", "2026-11-18T09:00:00Z", "Felixstowe", "supplier"],
      ],
    },
    confirm: { at: "2026-11-19T09:00:00Z", auto: false, condition: "good" },
    hasOpenDispute: true,
    m5Payment: true,
  },
  // Dispute DSP-0110 Resolved 8 days ago (Replacement): CRON-08 closes it on its next run; the dispute hold was
  // released to Pending Clearance, so the payment is eligible.
  {
    id: "ORD-24067",
    buyer: "BUY-2006",
    supplier: "SUP-1010",
    product: "PRD-6001",
    item: "16-pc Porcelain Dinner Set",
    qty: 800,
    unit: "set",
    price: 2100,
    incoterm: "FOB",
    terms: "30/70 T/T",
    to: { city: "Aarhus", country: "DK" },
    status: "delivered",
    submittedAt: "2026-09-01T09:00:00Z",
    acceptedAt: "2026-09-02T10:00:00Z",
    processingAt: "2026-09-03T08:00:00Z",
    readyAt: "2026-09-30T07:00:00Z",
    shipment: {
      id: "SHP-7751",
      method: "sea_fcl",
      carrierCode: "maersk",
      carrier: "Maersk",
      tracking: "MSKU7751066",
      trackingAt: "2026-10-02T09:00:00Z",
      container: "MSKU 7751066 (1x40')",
      origin: "Chattogram (CTG)",
      dest: "Aarhus",
      etd: "2026-10-04",
      eta: "2026-11-03",
      events: [
        ["ready", "2026-09-30T08:00:00Z", "Gazipur factory", "supplier"],
        ["picked_up", "2026-10-02T08:00:00Z", "Gazipur", "supplier"],
        ["departed", "2026-10-04T10:00:00Z", "Chattogram (CTG)", "supplier"],
        ["in_transit", "2026-10-06T06:00:00Z", "At sea", "supplier"],
        ["arrived", "2026-11-02T10:00:00Z", "Aarhus", "supplier"],
        ["customs_cleared", "2026-11-04T10:00:00Z", "Aarhus", "supplier"],
        ["delivered", "2026-11-06T09:00:00Z", "Aarhus", "supplier"],
      ],
    },
    confirm: { at: "2026-11-07T09:00:00Z", auto: false, condition: "damaged", photo: false },
    m5Payment: true,
  },
  // Wrong item (DSP-0111, Closed, Full refund): disputed before confirmation; CRON-05 confirmed the day after the
  // resolution (BR-DSP-02 had held it); Finance recorded the full refund (PAY-08) → Refunded.
  {
    id: "ORD-24068",
    buyer: "BUY-2002",
    supplier: "SUP-1003",
    product: "PRD-5301",
    item: "Men's Slim Fit Stretch Denim Jeans 12oz",
    qty: 1000,
    unit: "pc",
    price: 880,
    incoterm: "FOB",
    terms: "T/T in advance",
    to: { city: "New York", country: "US" },
    status: "delivered",
    submittedAt: "2026-08-28T09:00:00Z",
    acceptedAt: "2026-08-29T10:00:00Z",
    processingAt: "2026-08-30T08:00:00Z",
    readyAt: "2026-09-25T07:00:00Z",
    shipment: {
      id: "SHP-7753",
      method: "sea_fcl",
      carrierCode: "hapag-lloyd",
      carrier: "Hapag-Lloyd",
      tracking: "HLXU7753207",
      trackingAt: "2026-09-27T09:00:00Z",
      container: "HLXU 7753207 (1x20')",
      origin: "Chattogram (CTG)",
      dest: "New York/New Jersey",
      etd: "2026-09-29",
      eta: "2026-10-27",
      events: [
        ["ready", "2026-09-25T08:00:00Z", "Narayanganj factory", "supplier"],
        ["picked_up", "2026-09-27T08:00:00Z", "Narayanganj", "supplier"],
        ["departed", "2026-09-29T10:00:00Z", "Chattogram (CTG)", "supplier"],
        ["in_transit", "2026-10-01T06:00:00Z", "At sea", "supplier"],
        ["arrived", "2026-10-26T10:00:00Z", "New York/New Jersey", "supplier"],
        ["customs_cleared", "2026-10-28T10:00:00Z", "New York/New Jersey", "supplier"],
        ["delivered", "2026-10-30T09:00:00Z", "New York", "supplier"],
      ],
    },
    confirm: { at: "2026-11-11T01:00:00Z", auto: true, condition: "good" },
    m5Payment: true,
  },
  // Partly thawed shrimp (DSP-0115, Closed, Partial refund after an info request to the buyer) → Partially Refunded.
  {
    id: "ORD-24069",
    buyer: "BUY-2008",
    supplier: "SUP-1012",
    product: "PRD-6201",
    item: "Frozen Black Tiger Shrimp HOSO 16/20",
    qty: 2000,
    unit: "kg",
    price: 1260,
    incoterm: "CIF",
    terms: "L/C at sight",
    to: { city: "Yokohama", country: "JP" },
    status: "delivered",
    submittedAt: "2026-09-08T09:00:00Z",
    acceptedAt: "2026-09-09T10:00:00Z",
    processingAt: "2026-09-10T08:00:00Z",
    readyAt: "2026-09-30T07:00:00Z",
    shipment: {
      id: "SHP-7754",
      method: "sea_fcl",
      carrierCode: "one",
      carrier: "ONE",
      tracking: "ONEU7754830",
      trackingAt: "2026-10-02T09:00:00Z",
      container: "ONEU 7754830 (1x40' reefer)",
      origin: "Chattogram (CTG)",
      dest: "Yokohama",
      etd: "2026-10-04",
      eta: "2026-10-24",
      events: [
        ["ready", "2026-09-30T08:00:00Z", "Khulna processing plant", "supplier"],
        ["picked_up", "2026-10-02T08:00:00Z", "Khulna", "supplier"],
        ["departed", "2026-10-04T10:00:00Z", "Chattogram (CTG)", "supplier"],
        ["in_transit", "2026-10-06T06:00:00Z", "At sea", "supplier"],
        ["arrived", "2026-10-23T10:00:00Z", "Yokohama", "supplier"],
        ["customs_cleared", "2026-10-24T10:00:00Z", "Yokohama", "supplier"],
        ["delivered", "2026-10-25T09:00:00Z", "Yokohama", "supplier"],
      ],
    },
    confirm: { at: "2026-11-04T01:00:00Z", auto: true, condition: "good" },
    m5Payment: true,
  },
];

// ---- payments -----------------------------------------------------------------------------------------------------

export type PayStatus =
  | "awaiting"
  | "received"
  | "pending_clearance"
  | "cleared"
  | "settled"
  | "on_hold"
  | "refunded"
  | "partially_refunded";
/** Who moved the payment: Finance (Nusrat Jahan) or the system (acceptance, confirmation, dispute holds, settlement). */
export type PayWho = "finance" | "system";

export interface PayStep {
  to: PayStatus;
  at: string;
  who: PayWho;
  /** Finance hold reason (PAY-06) or a note shown to staff. */
  note?: string;
  /** Dispute behind a dispute hold, release or refund. */
  dispute?: string;
  /** Settlement behind `settled`. */
  settlement?: string;
}

export interface PaymentDef {
  order: string;
  /** Spec 11 payments already exist (trade.ts); only their history is written here. */
  spec11?: boolean;
  /** Received amount when it differs from the order total. */
  receivedMinor?: bigint;
  receivedAt?: string;
  receivedReference?: string;
  refundedMinor?: bigint;
  steps: PayStep[];
}

/** Payment histories. The first step is always `awaiting` at acceptance (D1). */
export const PAYMENT_HISTORY: PaymentDef[] = [
  // ---- spec 11 payments (rows from trade.ts; their history belongs to M5, fulfilment.ts note) ----
  { order: "ORD-24018", spec11: true, steps: [{ to: "awaiting", at: "2026-10-07T10:00:00Z", who: "system" }] },
  { order: "ORD-24011", spec11: true, steps: [{ to: "awaiting", at: "2026-11-03T10:00:00Z", who: "system" }] },
  {
    order: "ORD-23987",
    spec11: true,
    steps: [
      { to: "awaiting", at: "2026-09-16T10:00:00Z", who: "system" },
      { to: "received", at: "2026-10-18T09:00:00Z", who: "finance" },
    ],
  },
  {
    order: "ORD-23950",
    spec11: true,
    steps: [
      { to: "awaiting", at: "2026-08-21T10:00:00Z", who: "system" },
      { to: "pending_clearance", at: "2026-10-26T12:00:00Z", who: "system" },
      { to: "cleared", at: "2026-11-02T08:00:00Z", who: "finance" },
    ],
  },
  {
    order: "ORD-23902",
    spec11: true,
    steps: [
      { to: "awaiting", at: "2026-07-11T10:00:00Z", who: "system" },
      { to: "pending_clearance", at: "2026-10-01T09:00:00Z", who: "system" },
      { to: "cleared", at: "2026-10-06T08:00:00Z", who: "finance" },
      { to: "settled", at: "2026-11-20T10:00:00Z", who: "system", settlement: "STL-0409" },
    ],
  },
  {
    order: "ORD-23871",
    spec11: true,
    steps: [
      { to: "awaiting", at: "2026-09-26T10:00:00Z", who: "system" },
      { to: "received", at: "2026-09-27T09:00:00Z", who: "finance" },
      { to: "on_hold", at: "2026-11-13T09:00:00Z", who: "system", dispute: "DSP-0107" },
    ],
  },
  // ---- M5 orders ----
  {
    order: "ORD-24060",
    receivedAt: "2026-10-22T09:00:00Z",
    receivedReference: "TT-MVS-261022-07",
    steps: [
      { to: "awaiting", at: "2026-10-20T10:00:00Z", who: "system" },
      { to: "received", at: "2026-10-22T09:00:00Z", who: "finance" },
      { to: "pending_clearance", at: "2026-11-27T09:00:00Z", who: "system" },
    ],
  },
  {
    order: "ORD-24061",
    receivedAt: "2026-11-14T09:00:00Z",
    receivedReference: "TT-HHG-261114-02",
    steps: [
      { to: "awaiting", at: "2026-09-15T10:00:00Z", who: "system" },
      { to: "received", at: "2026-11-14T09:00:00Z", who: "finance" },
      { to: "pending_clearance", at: "2026-11-17T10:00:00Z", who: "system" },
      {
        to: "on_hold",
        at: "2026-11-19T11:00:00Z",
        who: "finance",
        note: "The remitting bank asked to re-confirm the beneficiary details of the 14 Nov balance transfer. Hold until the bank confirms in writing.",
      },
    ],
  },
  {
    order: "ORD-24062",
    receivedAt: "2026-10-25T09:00:00Z",
    receivedReference: "TT-NAC-261025-11",
    steps: [
      { to: "awaiting", at: "2026-07-21T10:00:00Z", who: "system" },
      { to: "received", at: "2026-10-25T09:00:00Z", who: "finance" },
      { to: "pending_clearance", at: "2026-10-30T09:00:00Z", who: "system" },
      { to: "cleared", at: "2026-11-04T08:00:00Z", who: "finance" },
    ],
  },
  {
    order: "ORD-24063",
    receivedAt: "2026-10-19T09:00:00Z",
    receivedReference: "TT-RCS-261019-04",
    steps: [
      { to: "awaiting", at: "2026-08-26T10:00:00Z", who: "system" },
      { to: "received", at: "2026-10-19T09:00:00Z", who: "finance" },
      { to: "pending_clearance", at: "2026-10-22T09:00:00Z", who: "system" },
      { to: "on_hold", at: "2026-10-23T10:00:00Z", who: "system", dispute: "DSP-0113" },
      { to: "pending_clearance", at: "2026-10-26T10:00:00Z", who: "system", dispute: "DSP-0113" },
      { to: "cleared", at: "2026-10-28T08:00:00Z", who: "finance" },
    ],
  },
  {
    order: "ORD-24064",
    receivedAt: "2026-10-14T09:00:00Z",
    receivedReference: "DBL-TT-261014-3391",
    steps: [
      { to: "awaiting", at: "2026-10-13T10:00:00Z", who: "system" },
      { to: "received", at: "2026-10-14T09:00:00Z", who: "finance" },
      { to: "pending_clearance", at: "2026-11-02T10:00:00Z", who: "system" },
      { to: "cleared", at: "2026-11-09T08:00:00Z", who: "finance" },
    ],
  },
  {
    order: "ORD-24065",
    receivedMinor: 1_446_000n, // USD 14,580.00 less USD 120.00 intermediary bank charges (DSP-0116)
    receivedAt: "2026-10-28T09:00:00Z",
    receivedReference: "TT-STK-261028-09",
    steps: [
      { to: "awaiting", at: "2026-08-11T10:00:00Z", who: "system" },
      { to: "received", at: "2026-10-28T09:00:00Z", who: "finance" },
      { to: "pending_clearance", at: "2026-11-04T09:00:00Z", who: "system" },
      { to: "on_hold", at: "2026-11-05T09:00:00Z", who: "system", dispute: "DSP-0116" },
      { to: "pending_clearance", at: "2026-11-07T11:00:00Z", who: "system", dispute: "DSP-0116" },
      { to: "cleared", at: "2026-11-10T08:00:00Z", who: "finance" },
    ],
  },
  {
    order: "ORD-24066",
    receivedAt: "2026-09-30T09:00:00Z",
    receivedReference: "TT-WSL-260930-05",
    steps: [
      { to: "awaiting", at: "2026-09-29T10:00:00Z", who: "system" },
      { to: "received", at: "2026-09-30T09:00:00Z", who: "finance" },
      { to: "pending_clearance", at: "2026-11-19T09:00:00Z", who: "system" },
      { to: "on_hold", at: "2026-11-21T10:00:00Z", who: "system", dispute: "DSP-0109" },
    ],
  },
  {
    order: "ORD-24067",
    receivedAt: "2026-11-05T09:00:00Z",
    receivedReference: "TT-NLA-261105-03",
    steps: [
      { to: "awaiting", at: "2026-09-02T10:00:00Z", who: "system" },
      { to: "received", at: "2026-11-05T09:00:00Z", who: "finance" },
      { to: "pending_clearance", at: "2026-11-07T09:00:00Z", who: "system" },
      { to: "on_hold", at: "2026-11-09T10:00:00Z", who: "system", dispute: "DSP-0110" },
      { to: "pending_clearance", at: "2026-11-21T09:00:00Z", who: "system", dispute: "DSP-0110" },
    ],
  },
  {
    order: "ORD-24068",
    receivedAt: "2026-08-31T09:00:00Z",
    receivedReference: "TT-NAC-260831-02",
    refundedMinor: 880_000n,
    steps: [
      { to: "awaiting", at: "2026-08-29T10:00:00Z", who: "system" },
      { to: "received", at: "2026-08-31T09:00:00Z", who: "finance" },
      { to: "on_hold", at: "2026-10-31T10:00:00Z", who: "system", dispute: "DSP-0111" },
      { to: "received", at: "2026-11-10T09:00:00Z", who: "system", dispute: "DSP-0111" },
      { to: "pending_clearance", at: "2026-11-11T01:00:00Z", who: "system" },
      { to: "refunded", at: "2026-11-13T10:00:00Z", who: "finance", dispute: "DSP-0111" },
    ],
  },
  {
    order: "ORD-24069",
    receivedAt: "2026-10-05T09:00:00Z",
    receivedReference: "LC-SKK-0925-114",
    refundedMinor: 201_600n,
    steps: [
      { to: "awaiting", at: "2026-09-09T10:00:00Z", who: "system" },
      { to: "received", at: "2026-10-05T09:00:00Z", who: "finance" },
      { to: "on_hold", at: "2026-10-26T10:00:00Z", who: "system", dispute: "DSP-0115" },
      { to: "received", at: "2026-11-03T09:00:00Z", who: "system", dispute: "DSP-0115" },
      { to: "pending_clearance", at: "2026-11-04T01:00:00Z", who: "system" },
      { to: "partially_refunded", at: "2026-11-06T10:00:00Z", who: "finance", dispute: "DSP-0115" },
    ],
  },
];

// ---- settlements ----------------------------------------------------------------------------------------------------

export interface SettlementDef {
  id: string;
  supplier: string;
  orders: string[];
  currency: "USD" | "BDT";
  period: [string, string];
  bankLast4: string;
  status: "scheduled" | "processing" | "paid" | "failed";
  createdAt: string;
  /** FX-03 USD/BDT row used for a BDT batch (fx_rates seeded by ops.ts): its effective time and rate. */
  fx?: { effectiveAt: string; bdtPerUsd: string };
  firstApprovedAt?: string;
  /** Second approver = the second Finance user (B-15: a different `admin.finance.settle` holder). */
  secondApprovedAt?: string;
  failedAt?: string;
  failedReason?: string;
}

/** New settlements (STL-0409 Paid and STL-0412 Processing are spec 11 rows in trade.ts). */
export const M5_SETTLEMENTS: SettlementDef[] = [
  {
    id: "STL-0414",
    supplier: "SUP-1011",
    orders: ["ORD-24064"],
    currency: "BDT",
    period: ["2026-11-01", "2026-11-30"],
    bankLast4: "0931",
    status: "scheduled",
    createdAt: "2026-11-26T08:00:00Z",
    fx: { effectiveAt: "2026-11-20T00:00:00Z", bdtPerUsd: "122.20000000" },
  },
  {
    id: "STL-0415",
    supplier: "SUP-1002",
    orders: ["ORD-24062"],
    currency: "USD",
    period: ["2026-11-01", "2026-11-30"],
    bankLast4: "4471",
    status: "scheduled",
    createdAt: "2026-11-25T08:00:00Z",
    firstApprovedAt: "2026-11-25T09:00:00Z", // above USD 50,000: waits for the second Finance approval (BR-FIN-04)
  },
  {
    id: "STL-0416",
    supplier: "SUP-1004",
    orders: ["ORD-24063"],
    currency: "USD",
    period: ["2026-10-01", "2026-10-31"],
    bankLast4: "2218",
    status: "failed",
    createdAt: "2026-11-05T08:00:00Z",
    firstApprovedAt: "2026-11-05T09:00:00Z",
    failedAt: "2026-11-12T10:00:00Z",
    failedReason: "The beneficiary bank returned the transfer: the account name does not match the bank's records.",
  },
];

// ---- invoices (D6: Finance records the supplier's PI / CI with a PDF) --------------------------------------------------

export const M5_INVOICES: { id: string; order: string; type: "proforma" | "commercial"; number: string; at: string }[] = [
  { id: "INV-4407", order: "ORD-24060", type: "proforma", number: "PI-NHT-2610-021", at: "2026-10-19T11:00:00Z" },
  { id: "INV-4408", order: "ORD-24060", type: "commercial", number: "CI-NHT-2611-037", at: "2026-11-19T11:00:00Z" },
  { id: "INV-4409", order: "ORD-24062", type: "commercial", number: "CI-AA-2609-088", at: "2026-09-21T11:00:00Z" },
  { id: "INV-4410", order: "ORD-24064", type: "commercial", number: "CI-GPB-2610-112", at: "2026-10-30T11:00:00Z" },
  { id: "INV-4411", order: "ORD-24066", type: "proforma", number: "PI-SAF-2609-015", at: "2026-09-28T11:00:00Z" },
];

// ---- disputes -------------------------------------------------------------------------------------------------------

export type DisputeStatus = "open" | "investigating" | "waiting_info" | "resolved" | "closed";
export type DisputeDecision = "full_refund" | "partial_refund" | "replacement" | "claim_rejected" | "mutual_agreement";
export type Party = "buyer" | "supplier";

export interface DisputeStep {
  to: DisputeStatus;
  at: string;
  /** `staff` = the dispute manager (Sabbir Rahman); `system` = CRON-08. */
  who: "staff" | "system";
  /** Waiting for Information: the party asked and the request text (BR-DSP-08). */
  from?: Party;
  note?: string;
}

export interface DisputeDef {
  id: string;
  order: string;
  /** Rows written by earlier seeds (DSP-0107 ops.ts, DSP-0108 fulfilment.ts): only timeline, evidence and audit. */
  existing?: boolean;
  openedBy: Party;
  at: string;
  category: string; // BR-DSP-06 label
  description: string;
  claimedMinor: bigint;
  priority: "low" | "medium" | "high";
  assignedAt?: string;
  steps: DisputeStep[];
  decision?: { decision: DisputeDecision; notes: string; refundMinor?: bigint };
  escalation?: { at: string; reason: string };
  evidence: { k: string; by: Party; at: string; note: string; photo?: boolean }[];
  messages: { k: string; by: Party | "staff"; at: string; body: string; internal?: boolean }[];
}

export const DISPUTES: DisputeDef[] = [
  {
    id: "DSP-0107",
    order: "ORD-23871",
    existing: true,
    openedBy: "buyer",
    at: "2026-11-13T09:00:00Z",
    category: "Short shipment",
    description: "Short shipment: 40 of 300 basket sets missing.",
    claimedMinor: 25_600n,
    priority: "medium",
    assignedAt: "2026-11-15T10:00:00Z",
    steps: [{ to: "investigating", at: "2026-11-15T10:00:00Z", who: "staff" }],
    evidence: [], // evid:0107:1 (buyer) and evid:0107:2 (supplier) are spec 11 rows (ops.ts)
    messages: [], // msg:DSP-0107:11..14 are spec 11 rows (trade.ts)
  },
  {
    id: "DSP-0108",
    order: "ORD-24047",
    existing: true,
    openedBy: "buyer",
    at: "2026-11-22T10:00:00Z",
    category: "Damaged",
    description: "Corroded crank arms in 6 of 40 cartons (about 120 sets). Photos of the cartons and the arms attached.",
    claimedMinor: 44_400n,
    priority: "medium",
    steps: [],
    evidence: [{ k: "1", by: "buyer", at: "2026-11-22T10:05:00Z", note: "Photos of the six corroded cartons and the crank arms.", photo: true }],
    messages: [
      { k: "1", by: "buyer", at: "2026-11-22T10:00:00Z", body: "Six of 40 cartons arrived with corroded crank arms. Photos are attached; we ask for a credit for about 120 sets." },
    ],
  },
  {
    id: "DSP-0109",
    order: "ORD-24066",
    openedBy: "buyer",
    at: "2026-11-21T10:00:00Z",
    category: "Quality not as described",
    description: "35 of 400 bags show moisture damage and clumping on arrival.",
    claimedMinor: 119_000n,
    priority: "medium",
    assignedAt: "2026-11-21T14:00:00Z",
    steps: [
      { to: "investigating", at: "2026-11-22T09:00:00Z", who: "staff" },
      {
        to: "waiting_info",
        at: "2026-11-25T10:00:00Z",
        who: "staff",
        from: "supplier",
        note: "Please upload the pre-shipment moisture test report and the container humidity log.",
      },
    ],
    escalation: {
      at: "2026-11-26T11:00:00Z",
      reason: "The parties disagree on where the moisture entered. An independent survey may be needed; asking a Super Admin to decide who bears its cost.",
    },
    evidence: [
      { k: "1", by: "buyer", at: "2026-11-21T10:10:00Z", note: "Photos of the clumped bags at the Felixstowe warehouse.", photo: true },
      { k: "2", by: "supplier", at: "2026-11-23T08:00:00Z", note: "Mill quality certificate for the lot, dated 10 Oct." },
    ],
    messages: [
      { k: "1", by: "buyer", at: "2026-11-21T10:00:00Z", body: "35 bags are damp and clumped. We cannot sell them. Photos are attached." },
      { k: "2", by: "supplier", at: "2026-11-23T08:05:00Z", body: "The lot left our mill dry; the quality certificate is attached. We suspect condensation in the container." },
      { k: "3", by: "staff", at: "2026-11-25T10:00:00Z", body: "Thank you both. We need the moisture test report and the container humidity log before we can decide." },
      { k: "4", by: "staff", at: "2026-11-26T11:05:00Z", body: "Internal: escalated for a decision on an independent survey.", internal: true },
    ],
  },
  {
    id: "DSP-0110",
    order: "ORD-24067",
    openedBy: "buyer",
    at: "2026-11-09T10:00:00Z",
    category: "Damaged",
    description: "12 sets arrived with broken plates. Photos of the cartons and the plates attached.",
    claimedMinor: 25_200n,
    priority: "medium",
    assignedAt: "2026-11-09T13:00:00Z",
    steps: [
      { to: "investigating", at: "2026-11-10T09:00:00Z", who: "staff" },
      { to: "resolved", at: "2026-11-21T09:00:00Z", who: "staff" },
    ],
    decision: {
      decision: "replacement",
      notes: "The supplier ships 12 replacement sets with the buyer's next order at its own cost. No refund.",
    },
    evidence: [
      { k: "1", by: "buyer", at: "2026-11-09T10:10:00Z", note: "Photos of the 12 damaged sets.", photo: true },
      { k: "2", by: "supplier", at: "2026-11-11T07:00:00Z", note: "Packing specification with the drop-test result." },
    ],
    messages: [
      { k: "1", by: "buyer", at: "2026-11-09T10:00:00Z", body: "Twelve sets have broken plates. Please see the photos." },
      { k: "2", by: "supplier", at: "2026-11-11T07:05:00Z", body: "We are sorry. We can send 12 replacement sets with your next order at our cost." },
      { k: "3", by: "buyer", at: "2026-11-12T09:00:00Z", body: "Replacement with the next order works for us." },
    ],
  },
  {
    id: "DSP-0111",
    order: "ORD-24068",
    openedBy: "buyer",
    at: "2026-10-31T10:00:00Z",
    category: "Wrong item",
    description: "We ordered a rinse wash; all 1,000 pairs arrived stone-washed and cannot be sold this season.",
    claimedMinor: 880_000n,
    priority: "high",
    assignedAt: "2026-10-31T12:00:00Z",
    steps: [
      { to: "investigating", at: "2026-11-01T09:00:00Z", who: "staff" },
      { to: "resolved", at: "2026-11-10T09:00:00Z", who: "staff" },
      { to: "closed", at: "2026-11-17T09:00:00Z", who: "system" },
    ],
    decision: {
      decision: "full_refund",
      notes: "The supplier confirmed a wash-code mix-up at the laundry. Full refund of USD 8,800.00; the buyer keeps the goods.",
      refundMinor: 880_000n,
    },
    evidence: [
      { k: "1", by: "buyer", at: "2026-10-31T10:10:00Z", note: "Photos comparing the approved rinse-wash sample with the delivered jeans.", photo: true },
      { k: "2", by: "supplier", at: "2026-11-02T08:00:00Z", note: "Laundry job card showing the wash code used." },
    ],
    messages: [
      { k: "1", by: "buyer", at: "2026-10-31T10:00:00Z", body: "Every pair is stone-washed instead of rinse-washed. The approved sample is in the photos." },
      { k: "2", by: "supplier", at: "2026-11-02T08:05:00Z", body: "Our laundry used the wrong wash code. We accept the claim." },
      { k: "3", by: "staff", at: "2026-11-10T09:00:00Z", body: "Resolved with a full refund of USD 8,800.00. Finance will record the refund." },
    ],
  },
  {
    id: "DSP-0113",
    order: "ORD-24063",
    openedBy: "buyer",
    at: "2026-10-23T10:00:00Z",
    category: "Quality not as described",
    description: "Stitching on about 150 wallets is uneven. We ask for a 10% price reduction.",
    claimedMinor: 96_000n,
    priority: "low",
    assignedAt: "2026-10-23T12:00:00Z",
    steps: [
      { to: "investigating", at: "2026-10-23T12:00:00Z", who: "staff" },
      { to: "resolved", at: "2026-10-26T10:00:00Z", who: "staff" },
      { to: "closed", at: "2026-11-02T10:00:00Z", who: "system" },
    ],
    decision: {
      decision: "claim_rejected",
      notes: "The pre-shipment inspection report and the sample the buyer approved show the stitching within the agreed tolerance. Claim rejected.",
    },
    evidence: [
      { k: "1", by: "buyer", at: "2026-10-23T10:10:00Z", note: "Close-up photos of the stitching on five wallets.", photo: true },
      { k: "2", by: "supplier", at: "2026-10-24T08:00:00Z", note: "Pre-shipment inspection report (AQL 2.5, passed)." },
    ],
    messages: [
      { k: "1", by: "buyer", at: "2026-10-23T10:00:00Z", body: "The stitching is uneven on many wallets. Photos attached." },
      { k: "2", by: "supplier", at: "2026-10-24T08:05:00Z", body: "The lot passed inspection at AQL 2.5 and matches the approved sample. The report is attached." },
      { k: "3", by: "staff", at: "2026-10-25T09:00:00Z", body: "Internal: inspection report checked against the approved sample; within tolerance.", internal: true },
    ],
  },
  {
    id: "DSP-0115",
    order: "ORD-24069",
    openedBy: "buyer",
    at: "2026-10-26T10:00:00Z",
    category: "Damaged",
    description: "The reefer log shows the container above -18 °C for 14 hours; 160 kg arrived partly thawed.",
    claimedMinor: 201_600n,
    priority: "high",
    assignedAt: "2026-10-26T12:00:00Z",
    steps: [
      { to: "investigating", at: "2026-10-27T09:00:00Z", who: "staff" },
      {
        to: "waiting_info",
        at: "2026-10-28T09:00:00Z",
        who: "staff",
        from: "buyer",
        note: "Please upload the reefer temperature log printout and the surveyor's report.",
      },
      { to: "investigating", at: "2026-10-30T09:00:00Z", who: "staff" },
      { to: "resolved", at: "2026-11-03T09:00:00Z", who: "staff" },
      { to: "closed", at: "2026-11-10T09:00:00Z", who: "system" },
    ],
    decision: {
      decision: "partial_refund",
      notes: "The survey confirms 160 kg affected. Partial refund of USD 2,016.00 for the affected weight.",
      refundMinor: 201_600n,
    },
    evidence: [
      { k: "1", by: "buyer", at: "2026-10-29T08:00:00Z", note: "Reefer temperature log printout and the surveyor's report." },
      { k: "2", by: "supplier", at: "2026-10-27T08:00:00Z", note: "Loading temperature record at the Khulna plant (-22 °C)." },
    ],
    messages: [
      { k: "1", by: "buyer", at: "2026-10-26T10:00:00Z", body: "160 kg arrived partly thawed. The reefer showed a 14-hour excursion." },
      { k: "2", by: "supplier", at: "2026-10-27T08:05:00Z", body: "The cargo was loaded at -22 °C; our loading record is attached." },
      { k: "3", by: "buyer", at: "2026-10-29T08:05:00Z", body: "The temperature log and the survey report are uploaded." },
    ],
  },
  {
    id: "DSP-0116",
    order: "ORD-24065",
    openedBy: "supplier",
    at: "2026-11-05T09:00:00Z",
    category: "Payment issue",
    description: "The 70% balance arrived USD 120.00 short after intermediary bank charges.",
    claimedMinor: 12_000n,
    priority: "low",
    assignedAt: "2026-11-05T11:00:00Z",
    steps: [
      { to: "investigating", at: "2026-11-05T11:00:00Z", who: "staff" },
      { to: "resolved", at: "2026-11-07T11:00:00Z", who: "staff" },
      { to: "closed", at: "2026-11-14T11:00:00Z", who: "system" },
    ],
    decision: {
      decision: "mutual_agreement",
      notes: "Both parties agreed that the buyer adds USD 120.00 to the advance of its next order. No change to this order's payment.",
    },
    evidence: [
      { k: "1", by: "supplier", at: "2026-11-05T09:10:00Z", note: "Bank credit advice showing the deducted charges." },
      { k: "2", by: "buyer", at: "2026-11-06T02:00:00Z", note: "Our remittance advice for the full balance." },
    ],
    messages: [
      { k: "1", by: "supplier", at: "2026-11-05T09:00:00Z", body: "The balance arrived USD 120.00 short. The bank credit advice is attached." },
      { k: "2", by: "buyer", at: "2026-11-06T02:05:00Z", body: "We sent the full amount; the intermediary bank deducted its charges. We can add USD 120.00 to our next advance." },
      { k: "3", by: "supplier", at: "2026-11-07T10:00:00Z", body: "Agreed." },
    ],
  },
];

// ---- tickets --------------------------------------------------------------------------------------------------------

export type TicketStatus = "open" | "assigned" | "pending" | "resolved" | "closed";
export type TicketPriority = "low" | "medium" | "high" | "urgent";
/** Requester: a buyer or supplier company owner, or a staff member for an internal ticket (BR-TKT-12). */
export type Requester = { kind: "buyer" | "supplier"; company: string } | { kind: "staff"; email: string };

export interface TicketStep {
  to: TicketStatus;
  at: string;
  who: "agent" | "system" | "requester";
}

export interface TicketDef {
  id: string;
  /** Spec 11 rows (ops.ts): only the timeline and repairs are written here. */
  existing?: boolean;
  requester: Requester;
  channel: "web" | "email" | "chat" | "phone" | "internal";
  category: string;
  priority: TicketPriority;
  subject: string;
  description: string;
  related?: { type: "order"; id: string };
  at: string;
  /** Support agent e-mail (mitu.chowdhury / arif.hossain). */
  agent?: string;
  firstRespondedAt?: string;
  steps: TicketStep[];
  resolution?: { type: "answered" | "fixed" | "escalated_resolved" | "duplicate" | "wont_fix"; summary: string };
  mergedInto?: string;
  /** CRON-07 stamps (written once; events by the system). */
  sla?: { atRiskAt?: string; breachedAt?: string; firstResponseBreachedAt?: string };
  escalation?: { at: string; team: "operations" | "finance" | "verification" | "disputes"; reason: string };
  messages: { k: string; by: "requester" | "agent"; at: string; body: string; internal?: boolean; attach?: boolean }[];
}

export const TICKETS: TicketDef[] = [
  {
    id: "TKT-8821",
    existing: true,
    requester: { kind: "buyer", company: "BUY-2004" },
    channel: "web",
    category: "Shipment",
    priority: "high",
    subject: "Bulk shipping defaulting to LCL rates for 45 cbm",
    description: "Our 45 cbm consolidated order is being quoted at LCL rates. Please check the FCL threshold.",
    at: "2026-11-29T06:20:00Z",
    agent: "mitu.chowdhury",
    firstRespondedAt: "2026-11-29T07:50:00Z",
    steps: [{ to: "assigned", at: "2026-11-29T07:50:00Z", who: "agent" }],
    messages: [],
  },
  {
    id: "TKT-8745",
    existing: true,
    requester: { kind: "supplier", company: "SUP-1004" },
    channel: "web",
    category: "Verification",
    priority: "medium",
    subject: "Verified badge not showing after approval",
    description: "Our verification was approved last week but the badge is missing on our profile.",
    at: "2026-11-25T08:00:00Z",
    agent: "arif.hossain",
    firstRespondedAt: "2026-11-25T11:00:00Z",
    steps: [
      { to: "assigned", at: "2026-11-25T10:55:00Z", who: "agent" },
      { to: "pending", at: "2026-11-25T11:00:00Z", who: "agent" },
    ],
    messages: [],
  },
  {
    id: "TKT-8612",
    existing: true,
    requester: { kind: "buyer", company: "BUY-2007" },
    channel: "email",
    category: "Payment",
    priority: "high",
    subject: "Payment failed for ORD-24002",
    description: "My payment attempt for ORD-24002 failed twice. Please advise.",
    at: "2026-11-29T05:00:00Z",
    steps: [],
    messages: [],
  },
  // Urgent, assigned, At risk (≤ 25 % of the 8 h target left at NOW; CRON-07 stamped it).
  {
    id: "TKT-8822",
    requester: { kind: "buyer", company: "BUY-2001" },
    channel: "email",
    category: "Payment",
    priority: "urgent",
    subject: "Bank asks for a beneficiary confirmation for ORD-24018",
    description:
      "Our bank is holding the 70% balance for ORD-24018 until it receives a beneficiary confirmation. Can Tenzen help us confirm the supplier's bank details?",
    related: { type: "order", id: "ORD-24018" },
    at: "2026-11-29T02:00:00Z",
    agent: "mitu.chowdhury",
    firstRespondedAt: "2026-11-29T02:40:00Z",
    steps: [{ to: "assigned", at: "2026-11-29T02:20:00Z", who: "agent" }],
    sla: { atRiskAt: "2026-11-29T08:05:00Z" },
    messages: [
      { k: "1", by: "requester", at: "2026-11-29T02:00:00Z", body: "Our bank is holding the 70% balance for ORD-24018 until it receives a beneficiary confirmation. Can you help?" },
      { k: "2", by: "agent", at: "2026-11-29T02:40:00Z", body: "Thank you, Emma. We are asking the supplier to send the confirmation through the order thread and will update you today." },
      { k: "3", by: "agent", at: "2026-11-29T02:45:00Z", body: "Internal: never share bank details in the ticket; the supplier sends them to the buyer directly.", internal: true },
    ],
  },
  // High, assigned, first response late and resolution Breached (CRON-07 stamps).
  {
    id: "TKT-8823",
    requester: { kind: "supplier", company: "SUP-1009" },
    channel: "phone",
    category: "Shipment",
    priority: "high",
    subject: "Packing list upload fails on SHP-7740",
    description: "We tried three times to upload the corrected packing list for SHP-7740 and get an error each time.",
    related: { type: "order", id: "ORD-24047" },
    at: "2026-11-27T06:00:00Z",
    agent: "arif.hossain",
    firstRespondedAt: "2026-11-27T11:30:00Z",
    steps: [{ to: "assigned", at: "2026-11-27T09:00:00Z", who: "agent" }],
    sla: { firstResponseBreachedAt: "2026-11-27T10:05:00Z", atRiskAt: "2026-11-28T00:05:00Z", breachedAt: "2026-11-28T06:05:00Z" },
    messages: [
      { k: "1", by: "requester", at: "2026-11-27T06:00:00Z", body: "Called in: the packing list upload for SHP-7740 fails every time.", attach: true },
      { k: "2", by: "agent", at: "2026-11-27T11:30:00Z", body: "Sorry for the wait. Could you tell us the file size? The limit for documents is 20 MB." },
    ],
  },
  // Low, open, unassigned (WF-077 "Unassigned").
  {
    id: "TKT-8824",
    requester: { kind: "buyer", company: "BUY-2008" },
    channel: "chat",
    category: "Account",
    priority: "low",
    subject: "How do I add a second delivery address?",
    description: "We want to add our Osaka warehouse as a second delivery address.",
    at: "2026-11-29T04:00:00Z",
    steps: [],
    messages: [{ k: "1", by: "requester", at: "2026-11-29T04:00:00Z", body: "How do we add our Osaka warehouse as a second delivery address?" }],
  },
  // Medium, Resolved 6 days ago (Answered): CRON-07 auto-closes it after 5 days (BR-TKT-05).
  {
    id: "TKT-8825",
    requester: { kind: "buyer", company: "BUY-2003" },
    channel: "web",
    category: "Orders",
    priority: "medium",
    subject: "Where do I find the documents for ORD-23871?",
    description: "We need the packing list for ORD-23871 for our insurer.",
    related: { type: "order", id: "ORD-23871" },
    at: "2026-11-19T08:00:00Z",
    agent: "mitu.chowdhury",
    firstRespondedAt: "2026-11-19T10:00:00Z",
    steps: [
      { to: "assigned", at: "2026-11-19T09:00:00Z", who: "agent" },
      { to: "resolved", at: "2026-11-23T09:00:00Z", who: "agent" },
    ],
    resolution: { type: "answered", summary: "Explained where the order documents are listed on the order page." },
    messages: [
      { k: "1", by: "requester", at: "2026-11-19T08:00:00Z", body: "Where can we download the packing list for ORD-23871?" },
      { k: "2", by: "agent", at: "2026-11-19T10:00:00Z", body: "Open the order and choose the Documents tab; the packing list is listed there." },
    ],
  },
  // High, Closed as a duplicate, merged into TKT-8612 (scope §5 M9).
  {
    id: "TKT-8827",
    requester: { kind: "buyer", company: "BUY-2007" },
    channel: "web",
    category: "Payment",
    priority: "high",
    subject: "Payment for ORD-24002 not going through",
    description: "The payment for ORD-24002 does not go through. Please help.",
    related: { type: "order", id: "ORD-24002" },
    at: "2026-11-29T05:20:00Z",
    agent: "mitu.chowdhury",
    steps: [{ to: "closed", at: "2026-11-29T06:30:00Z", who: "agent" }],
    resolution: { type: "duplicate", summary: "Same question as TKT-8612; merged into it." },
    mergedInto: "TKT-8612",
    messages: [{ k: "1", by: "requester", at: "2026-11-29T05:20:00Z", body: "The payment for ORD-24002 does not go through." }],
  },
  // Medium, assigned, escalated to Finance (ticket_escalations row, BR-TKT-07; FF_ESCALATION_ROUTING off, B-96).
  {
    id: "TKT-8828",
    requester: { kind: "supplier", company: "SUP-1004" },
    channel: "email",
    category: "Payment",
    priority: "medium",
    subject: "Settlement STL-0416 failed: when will it be retried?",
    description: "Our settlement STL-0416 shows Failed. We have corrected the account name with our bank. When will it be paid?",
    at: "2026-11-26T05:00:00Z",
    agent: "arif.hossain",
    firstRespondedAt: "2026-11-26T06:00:00Z",
    steps: [{ to: "assigned", at: "2026-11-26T05:30:00Z", who: "agent" }],
    escalation: {
      at: "2026-11-26T06:10:00Z",
      team: "finance",
      reason: "The supplier says the account name is corrected and asks when STL-0416 will be retried. Needs Finance.",
    },
    messages: [
      { k: "1", by: "requester", at: "2026-11-26T05:00:00Z", body: "STL-0416 shows Failed. We corrected the account name with our bank. When will it be paid?" },
      { k: "2", by: "agent", at: "2026-11-26T06:00:00Z", body: "Thank you. We have passed this to our Finance team and will update you here." },
    ],
  },
  // Internal channel (BR-TKT-12): raised by Operations for a staff-side problem.
  {
    id: "TKT-8829",
    requester: { kind: "staff", email: "rafiq.islam" },
    channel: "internal",
    category: "Technical",
    priority: "medium",
    subject: "Tracking link for ONE shipments opens a blank page",
    description: "The carrier tracking link on SHP-7738 opens a blank page for two buyers. Please check the link template.",
    at: "2026-11-28T04:00:00Z",
    agent: "arif.hossain",
    firstRespondedAt: "2026-11-28T05:00:00Z",
    steps: [{ to: "assigned", at: "2026-11-28T04:30:00Z", who: "agent" }],
    messages: [
      { k: "1", by: "requester", at: "2026-11-28T04:00:00Z", body: "The ONE tracking link on SHP-7738 opens a blank page for two buyers." },
      { k: "2", by: "agent", at: "2026-11-28T05:00:00Z", body: "Thanks Rafiq, checking the carrier template now." },
    ],
  },
  // Low, Closed: Resolved (Fixed) and auto-closed by CRON-07 after 5 days.
  {
    id: "TKT-8831",
    requester: { kind: "supplier", company: "SUP-1006" },
    channel: "web",
    category: "Product listing",
    priority: "low",
    subject: "Product images on PRD-5601 appear cropped",
    description: "The images on our bed sheet listing are cut off at the top.",
    at: "2026-11-10T05:00:00Z",
    agent: "mitu.chowdhury",
    firstRespondedAt: "2026-11-10T07:00:00Z",
    steps: [
      { to: "assigned", at: "2026-11-10T06:00:00Z", who: "agent" },
      { to: "resolved", at: "2026-11-12T09:00:00Z", who: "agent" },
      { to: "closed", at: "2026-11-17T09:00:00Z", who: "system" },
    ],
    resolution: { type: "fixed", summary: "Re-processed the images at 4:3; the listing now shows the full images." },
    messages: [
      { k: "1", by: "requester", at: "2026-11-10T05:00:00Z", body: "The images on our bed sheet listing are cut off at the top." },
      { k: "2", by: "agent", at: "2026-11-10T07:00:00Z", body: "Thanks, we are re-processing the images now." },
      { k: "3", by: "agent", at: "2026-11-12T09:00:00Z", body: "Fixed: the listing shows the full images. Please let us know if anything still looks wrong." },
    ],
  },
];

// ---- support content --------------------------------------------------------------------------------------------------

/** Canned responses (07 "canned responses", KB-07/08). Bodies restate approved rules only (CLAUDE.md fixed rules). */
export const CANNED_RESPONSES: { k: string; title: string; category: string; status: "published" | "draft"; body: string }[] = [
  {
    k: "greeting",
    title: "Acknowledge and set expectations",
    category: "General",
    status: "published",
    body: "Thank you for contacting Tenzen.shop support. We have received your request and will reply here as soon as we have checked the details.",
  },
  {
    k: "clearance",
    title: "When a payment becomes eligible for clearance",
    category: "Payment",
    status: "published",
    body: "A payment becomes eligible for clearance 3 days after the buyer confirms delivery. An open dispute on the order holds clearance until the dispute is resolved.",
  },
  {
    k: "auto-confirm",
    title: "Delivery auto-confirmation",
    category: "Orders",
    status: "published",
    body: "If the buyer does not confirm delivery, the order is confirmed automatically 7 days after it was marked Delivered, unless a dispute is open.",
  },
  {
    k: "acceptance",
    title: "Supplier acceptance window",
    category: "Orders",
    status: "published",
    body: "A supplier has 5 days to accept an order. An order that is not accepted within 5 days is cancelled automatically.",
  },
  {
    k: "dispute-howto",
    title: "How to report a problem with an order",
    category: "Disputes",
    status: "published",
    body: "Open the order and choose Report a problem. Describe the issue, choose a category and attach photos or documents. Our dispute team will review both sides.",
  },
  {
    k: "settlement-status",
    title: "Settlement status update",
    category: "Payment",
    status: "draft",
    body: "Your settlement is being processed by our Finance team. We will update this ticket when its status changes.",
  },
];

/** KB drafts (KB-03…06 editor, FF_KB_EDITOR): labelled DRAFT like the M2 Help Center articles (data/help.ts). */
export const KB_DRAFTS: { id: string; slug: string; title: string; category: string; tags: string[]; body: string }[] = [
  {
    id: "KB-0114",
    slug: "how-payment-clearance-works",
    title: "How payment clearance works",
    category: "Orders & order requests",
    tags: ["payments"],
    body: "A payment becomes eligible for clearance 3 days after delivery is confirmed. If the buyer does not confirm, delivery is confirmed automatically 7 days after the order is marked Delivered. An open dispute holds clearance.",
  },
  {
    id: "KB-0115",
    slug: "reporting-a-problem-with-an-order",
    title: "Reporting a problem with an order",
    category: "Orders & order requests",
    tags: ["disputes"],
    body: "Buyers can report a problem when an order is In Transit or Delivered. Both sides can upload evidence, and the dispute team may ask either party for more information. A resolved dispute closes after 7 days.",
  },
];

/** Notification event keys with a template row per channel (S7; ADR-011 item 7 adds payment.status, dispute.status). */
export const NOTIFICATION_EVENT_KEYS = [
  "inquiry.received",
  "inquiry.replied",
  "rfq.matching",
  "quotation.received",
  "quotation.decision",
  "order.status",
  "order.rejected",
  "order.delivery_confirmed",
  "shipment.status",
  "shipment.delay",
  "saved_search.alert",
  "ticket.status",
  "product.moderation",
  "verification.status",
  "system.alert",
  "payment.status",
  "dispute.status",
] as const;
