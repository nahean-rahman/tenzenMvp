import { ORDER_ACCEPTANCE_DAYS, ORDER_AUTO_CONFIRM_DAYS } from "@tenzen/shared";
import type { LegalText } from "./types";

/** D-25 J2: an RFQ expires 30 days after it is published. */
export const RFQ_EXPIRY_DAYS = 30;

/** /legal/buyer-terms: the terms for companies that source through the Platform. */
export const BUYER_TERMS: LegalText = {
  summary:
    "These terms apply to companies that buy through Tenzen.shop. Your contract for goods is with the supplier, you pay the supplier directly, and Tenzen records the order, shipment and payment status and mediates disputes.",
  sections: [
    {
      id: "scope",
      heading: "Scope",
      blocks: [
        'These Buyer Terms apply to every company using the Platform as a buyer ("you") and to its team members. They add to the [Terms of Use](/legal/terms), which also apply.',
        "You must be a business buying for resale, production or other business use, for example an importer, brand, retailer, wholesaler, sourcing agent or distributor. The Platform is not for consumers.",
      ],
    },
    {
      id: "account",
      heading: "Your account and team",
      blocks: [
        "You can browse and send inquiries once registered. You need a verified e-mail address to post RFQs and place orders. Your Owner invites team members and gives each one role (Owner, Manager or Viewer); only the Owner can change the company profile and addresses. Your company is responsible for what its team members do on the Platform.",
      ],
    },
    {
      id: "due-diligence",
      heading: "Choosing suppliers",
      blocks: [
        "Verification badges show which documents Tenzen has reviewed, as explained in the [Verification Criteria](/legal/verification-criteria). They are not a guarantee of a supplier's goods or performance. Before ordering, carry out the checks appropriate to the order, such as samples, references, factory audits and pre-shipment inspection, and agree specifications in writing.",
      ],
    },
    {
      id: "inquiries-rfqs",
      heading: "Inquiries, RFQs and quotations",
      blocks: [
        {
          list: [
            "Send inquiries and RFQs only for genuine purchasing needs, with accurate quantities, specifications, destination and timing.",
            `An RFQ is open to suppliers for ${RFQ_EXPIRY_DAYS} days after you publish it, unless you close it earlier. You may shortlist quotations, ask for revisions, reject them with a reason or accept one.`,
            "Accepting a quotation creates an order on the quotation's terms and sends it to the supplier for acceptance. The other open quotations on that RFQ are marked Not Selected.",
          ],
        },
      ],
    },
    {
      id: "orders",
      heading: "Placing orders",
      blocks: [
        {
          list: [
            "You can place an order by accepting a quotation, by converting an inquiry, or by requesting an order directly from a listing at its catalogue price (the quantity must meet the supplier's MOQ).",
            "When you place an order, you choose the payment terms and confirm the ship-to address and incoterm. The order then waits for the supplier's acceptance.",
            `If the supplier does not accept within ${ORDER_ACCEPTANCE_DAYS} days, the order is cancelled automatically. You may cancel an order, with a reason, only while it is a draft or waiting for the supplier's acceptance.`,
            "When the supplier accepts, a contract of sale is formed between you and the supplier on the terms recorded on the order. Tenzen is not a party to it.",
          ],
        },
      ],
    },
    {
      id: "payment",
      heading: "Paying the supplier",
      blocks: [
        "You pay the supplier directly, outside the Platform, under the payment terms recorded on the order. Tenzen does not take payment, does not hold your money and does not pass it on to the supplier.",
        {
          rows: [
            { term: "T/T", detail: "Bank transfer to the supplier, as agreed with them." },
            {
              term: "30/70 T/T",
              detail: "30% in advance by bank transfer, 70% against the shipping documents.",
            },
            {
              term: "L/C at sight",
              detail:
                "Your bank issues a letter of credit to the supplier's bank, which pays on presentation of compliant documents.",
            },
            {
              term: "D/P",
              detail:
                "Documents against payment: the banks release the shipping documents to you when you pay.",
            },
          ],
        },
        {
          list: [
            "Take the supplier's payment instructions from its own documents, such as the proforma invoice on the order, and check them with the supplier through a channel you already know before you pay. Be especially careful if the instructions change. Tenzen will never ask you to pay Tenzen for an order.",
            "Upload proof of each payment (for example the bank's transfer confirmation) to the order, so Tenzen Finance can record it.",
            "Tenzen Finance records the payment status from the evidence. A status such as Payment Received or Cleared is a record on the Platform, not a confirmation from any bank.",
            "Letters of credit and documentary collections are handled by the banks under the rules your banks apply (for example ICC UCP 600 or URC 522); Tenzen has no role in them.",
          ],
        },
        "Tenzen is not responsible for a payment sent to a wrong or fraudulent account, or for a supplier's failure to deliver or refund. Your rights in those cases are against the supplier, under your contract and the law.",
      ],
    },
    {
      id: "delivery",
      heading: "Shipment and delivery",
      blocks: [
        `You can follow each shipment on the order, as described in the [Shipping Policy](/legal/shipping). When the goods arrive, inspect them promptly and confirm delivery, stating whether they arrived in good condition, damaged or short. If you report damaged or short delivery, our Operations team is notified and you can open a dispute. If you do not confirm within ${ORDER_AUTO_CONFIRM_DAYS} days after the order is marked delivered and no dispute is open, delivery is confirmed automatically.`,
        "Unless your incoterm says otherwise, you are responsible for import licences, customs clearance, duties, taxes and compliance with the product rules of your market.",
      ],
    },
    {
      id: "disputes",
      heading: "Problems, disputes and refunds",
      blocks: [
        "If something is wrong with an order, open a dispute under the [Dispute Policy](/legal/dispute-resolution) as soon as you can, and before Tenzen records the payment as cleared. Tenzen staff mediate and record an outcome. A refund decided in a dispute is paid to you by the supplier, not by Tenzen, as explained in the [Refund Policy](/legal/refund).",
      ],
    },
    {
      id: "reviews",
      heading: "Reviews",
      blocks: [
        "After an order is completed, you may leave one review of the supplier (1 to 5 stars and a comment). Reviews must be honest, based on your own experience of that order, and free of personal data and offensive content. We may moderate reviews that break these rules.",
      ],
    },
    {
      id: "conduct",
      heading: "Conduct",
      blocks: [
        {
          list: [
            "Respect suppliers' intellectual property: do not copy their designs, images or documents except as needed for your order.",
            "Do not use the Platform to collect supplier information for purposes other than buying from them.",
            "Do not threaten bad reviews or disputes to obtain concessions, and do not open disputes you know are unfounded.",
          ],
        },
      ],
    },
    {
      id: "suspension",
      heading: "Suspension and ending these terms",
      blocks: [
        "We may restrict or suspend your account or company as described in the [Terms of Use](/legal/terms). Orders already accepted by suppliers remain contracts between you and the supplier. You may stop using the Platform at any time; to close your company account, contact [contact e-mail] once its open orders and disputes are finished.",
      ],
    },
  ],
};
