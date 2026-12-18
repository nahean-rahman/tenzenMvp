import type { LegalText } from "./types";

/** /legal/refund: refunds are dispute outcomes recorded by Finance and paid by the supplier (D-06, BR-PAY-07/12). */
export const REFUND: LegalText = {
  summary:
    "Tenzen does not take, hold or pay money, so Tenzen does not issue refunds and cannot promise that a refund will be paid. Refunds are paid by the supplier to the buyer. Tenzen decides refund outcomes in disputes and records refunds on the order.",
  sections: [
    {
      id: "principles",
      heading: "How refunds work on Tenzen",
      blocks: [
        {
          list: [
            "Buyers pay suppliers directly. Any refund is therefore owed and paid by the supplier, under the sales contract and this policy.",
            "Tenzen staff can decide, in a dispute, that a full or partial refund is due, and record it. Tenzen does not pay refunds itself and is not liable if a supplier does not pay one.",
            "There is no separate returns service on the Platform. Returns of goods, if any, are arranged between the buyer and the supplier.",
          ],
        },
      ],
    },
    {
      id: "when",
      heading: "When a refund can arise",
      blocks: [
        {
          rows: [
            {
              term: "Dispute outcome",
              detail:
                "A dispute is resolved with Full refund or Partial refund. The amount claimed in a dispute cannot exceed the order total, and Finance can record a refund only up to the decided amount and the amount recorded as paid.",
            },
            {
              term: "Order cancelled or rejected after payment",
              detail:
                "If the buyer has already paid (for example a 30% advance) and the order is then cancelled or rejected, the supplier must return what it received unless the parties agree otherwise in writing. Finance closes the order's payment record and notes the refund reference.",
            },
            {
              term: "Agreement between the parties",
              detail:
                "The buyer and supplier may agree a refund themselves, for example as a Mutual agreement outcome of a dispute.",
            },
          ],
        },
        "A buyer who cancels an order before the supplier accepts it should not have paid anything yet. If money was paid early, the supplier must return it.",
      ],
    },
    {
      id: "paying",
      heading: "How a refund is paid",
      blocks: [
        {
          list: [
            "The supplier pays the refund directly to the buyer, by bank transfer to the account the buyer gives, within the time set in the dispute outcome or agreed by the parties.",
            "Bank charges and exchange-rate differences are borne as set out in the outcome or agreed by the parties.",
            "The buyer should confirm receipt on the order or in the dispute. Either party can upload the bank confirmation.",
          ],
        },
      ],
    },
    {
      id: "recording",
      heading: "How Tenzen records a refund",
      blocks: [
        "Tenzen Finance records the refund on the order's payment record from the evidence:",
        {
          list: [
            "Refunded: the full amount paid was returned. A fully refunded order is completed without clearance.",
            "Partially Refunded: part of the amount was returned. The remaining amount continues through the normal payment-status steps.",
          ],
        },
        "These statuses are records on the Platform. They do not mean that Tenzen has moved or holds any money.",
      ],
    },
    {
      id: "non-payment",
      heading: "If a supplier does not pay a refund",
      blocks: [
        "Tell us in the dispute or at [contact e-mail]. We record the non-payment, may restrict or suspend the supplier under the [Supplier Terms](/legal/supplier-terms), and can provide the order and dispute records to help you enforce your rights. Tenzen cannot force a supplier to pay. Your legal remedies against the supplier, and any remedies available through your bank under a letter of credit or documentary collection, are not affected.",
      ],
    },
    {
      id: "replacements",
      heading: "Replacements",
      blocks: [
        "A dispute may be resolved with Replacement instead of a refund. The supplier then ships replacement goods, and the shipment is recorded on the order like any other.",
      ],
    },
    {
      id: "related",
      heading: "Related policies",
      blocks: [
        "See the [Dispute Policy](/legal/dispute-resolution) for how disputes are opened and decided, and the [Buyer Terms](/legal/buyer-terms) and [Supplier Terms](/legal/supplier-terms) for each party's obligations.",
      ],
    },
  ],
};
