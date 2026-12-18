import {
  ORDER_ACCEPTANCE_DAYS,
  ORDER_AUTO_CONFIRM_DAYS,
  VERIFICATION_EXPIRY_WARNING_DAYS,
} from "@tenzen/shared";
import type { LegalText } from "./types";

/** BR-VER-12: an expired required document downgrades the level after this grace period. */
export const VERIFICATION_GRACE_DAYS = 30;
/** BR-QT-02 (D-25 J1): default quotation validity. */
export const QUOTATION_VALIDITY_DAYS = 14;

/** /legal/supplier-terms: accepted in supplier registration (consent "supplier_agreement", SONB-04). */
export const SUPPLIER_TERMS: LegalText = {
  summary:
    "These terms apply to companies that sell on Tenzen.shop. They cover verification, listings, quotations, orders, documents, conduct and suspension. Buyers pay you directly; Tenzen records payment status and does not collect or pay out money.",
  sections: [
    {
      id: "scope",
      heading: "Scope",
      blocks: [
        'These Supplier Terms apply to every company registered as a supplier on the Platform ("you") and to its team members. They add to the [Terms of Use](/legal/terms), which also apply. Terms not defined here have the meaning given in the Terms of Use.',
        "A supplier must be a business established in Bangladesh (a manufacturer, trader, manufacturer and exporter, or buying house) that is legally allowed to make, sell and, where relevant, export the goods it lists.",
      ],
    },
    {
      id: "registration",
      heading: "Registration",
      blocks: [
        "You register your company step by step: company and legal details, bank account, factory and team. At the last step you accept these Supplier Terms and the [Prohibited Items](/legal/prohibited-items) policy and confirm that the information is accurate; we record each acceptance with its date and the version of the terms. The person who registers becomes the company's Owner and confirms they have authority to bind the company.",
        "If another company has a similar name, we warn you but do not block you. Do not register a company you are not authorised to represent, and do not register the same company twice.",
      ],
    },
    {
      id: "verification",
      heading: "Verification",
      blocks: [
        "Every supplier starts Unverified. You can apply for a level by submitting the documents the [Verification Criteria](/legal/verification-criteria) require for that level and every level below it: Verified (trade licence, TIN/BIN, proof of ownership and factory evidence), Verified Exporter (adds an export registration certificate) and Audited Factory (adds a third-party audit report).",
        {
          list: [
            "Our verification team compares what you entered with the documents. It does not look them up in official registers. Our target is a decision within 3 business days; this is a target, not a promise.",
            "We may approve, reject a document with a reason, ask for more information, or approve a lower level than you asked for, with a reason. We may change your level later, with a reason, and you will be notified.",
            "While your legal details are under review they are locked. If you change them after approval, only the changed details go back to review, and you keep your current level meanwhile.",
            `We remind you ${VERIFICATION_EXPIRY_WARNING_DAYS} days before a document expires. An expired document is marked Expired; if a document required for your level stays expired for ${VERIFICATION_GRACE_DAYS} days, your level is lowered to the highest level you still meet.`,
            "Unverified suppliers can list products and answer inquiries, but do not appear in search or discovery lists and cannot quote on RFQs. Some RFQs are open only to Verified Exporters or higher.",
          ],
        },
        "You confirm that every document you upload is genuine, complete, current and relates to your company. Forged or altered documents lead to suspension, and we may report them to the relevant authorities.",
      ],
    },
    {
      id: "listings",
      heading: "Listings",
      blocks: [
        {
          list: [
            "List only goods you can supply, described accurately, with true specifications, certifications, minimum order quantity (MOQ), unit, price and lead time. Images must show the actual product and you must have the right to use them.",
            "Prices are in USD or BDT, as a fixed price, a range or quantity tiers. A listed price is an invitation to do business, not a binding offer: a contract arises only when you accept an order.",
            "Every new listing, and every change to an approved listing, is reviewed by our moderators before it goes live; the approved version stays visible while a change is reviewed. Moderators may reject a listing or ask for changes with a reason (for example prohibited item, misleading claims, intellectual-property concern or duplicate). You may fix and resubmit, or appeal a rejection with supporting documents.",
            "Moderators may move a listing to the right category or feature it. Only draft listings can be deleted; other listings can be archived.",
            "Do not list anything in the [Prohibited Items](/legal/prohibited-items) policy, and do not claim certifications, origin or compliance with standards you cannot prove.",
          ],
        },
      ],
    },
    {
      id: "quotations",
      heading: "Inquiries, RFQs and quotations",
      blocks: [
        {
          list: [
            "Answer inquiries and RFQs honestly and promptly. Quote only for what you can deliver on the terms you state.",
            `A quotation sets out the goods, price, currency, incoterm, payment terms and lead time. It is valid for ${QUOTATION_VALIDITY_DAYS} days unless you set another date, and expires at the end of its valid-until date (UTC). You may withdraw it before the buyer accepts it.`,
            "When a buyer accepts your quotation, an order is created from it and waits for your acceptance.",
          ],
        },
      ],
    },
    {
      id: "orders",
      heading: "Orders",
      blocks: [
        {
          list: [
            `You must accept or reject (with a reason) each order within ${ORDER_ACCEPTANCE_DAYS} days. An order you have not accepted by then is cancelled automatically and both parties are notified. Tenzen Operations may extend the deadline with a reason.`,
            "When you accept an order, a contract of sale is formed between you and the buyer on the terms recorded on the order: goods, quantities, prices, currency, incoterm, payment terms and ship-to address. Tenzen is not a party to it.",
            "Keep the order status accurate: start processing, mark it ready for shipment, and record shipments and tracking as described in the [Shipping Policy](/legal/shipping). If something needs to change, use Request changes to message the buyer; the order and its deadline stay as they are until the parties agree.",
            "Tenzen Operations may put an order on hold, cancel it before processing starts, or correct its status, always with a reason that is recorded in the audit log.",
          ],
        },
      ],
    },
    {
      id: "payments",
      heading: "Payments",
      blocks: [
        "The buyer pays you directly, outside the Platform, under the payment terms agreed on the order: T/T (bank transfer), 30/70 T/T (30% in advance and 70% against the shipping documents), L/C at sight or D/P. Tenzen does not collect, hold or transfer any money and does not make payouts to you.",
        {
          list: [
            "Give your payment instructions in your own documents, such as the proforma invoice uploaded to the order. The receiving account must be in the name of your registered company.",
            "Never ask a buyer to pay a third party or a different account, and never change payment instructions, without written confirmation from your company that the buyer can verify through a known channel.",
            "When a buyer's payment arrives, confirm it to Tenzen Finance when asked. Finance records the payment status on the order (Awaiting Payment, Payment Received, Pending Clearance, Cleared, On Hold, Refunded or Partially Refunded) from the evidence: the buyer's transfer confirmation, your confirmation or a bank advice.",
            "If you store a bank account in your company settings, it is encrypted and only its last four digits are shown. Every change notifies your company's Owner and Finance members.",
            "Tenzen currently charges you no fee.",
          ],
        },
      ],
    },
    {
      id: "documents",
      heading: "Documents",
      blocks: [
        "Upload accurate trade documents to the order, such as the proforma invoice, commercial invoice, packing list, bill of lading or air waybill, certificate of origin and inspection reports. A document is locked once uploaded: you can add a newer version, but you cannot delete or replace it unless Tenzen Operations unlocks it with a reason. The buyer can see and download every document on the order.",
      ],
    },
    {
      id: "delivery",
      heading: "Delivery, disputes and refunds",
      blocks: [
        `The buyer confirms delivery on the Platform. If the buyer does not confirm within ${ORDER_AUTO_CONFIRM_DAYS} days of delivery and no dispute is open, delivery is confirmed automatically. From 3 days after delivery you can send the buyer a reminder.`,
        "Either party may open a dispute under the [Dispute Policy](/legal/dispute-resolution). You must answer requests from our Disputes team, provide truthful evidence and act in good faith. If the recorded outcome is a full or partial refund, or a replacement, you must carry it out directly with the buyer as set out in the [Refund Policy](/legal/refund).",
      ],
    },
    {
      id: "conduct",
      heading: "Conduct and compliance",
      blocks: [
        {
          list: [
            "Comply with the laws that apply to your business, goods and exports, including labour, health and safety, environmental, export-control, sanctions and anti-bribery laws.",
            "Do not use forced labour or child labour, and do not source from anyone who does. Be ready to support buyers' supply-chain due-diligence requests.",
            "Information you give about compliance with destination-market requirements (for example product safety, labelling or restricted substances) must be true. You are responsible for it.",
            "Do not manipulate reviews, search results or verification, and do not offer anything of value to Tenzen staff.",
            "Treat buyers' information, designs and specifications as confidential and use them only to deal with that buyer.",
          ],
        },
      ],
    },
    {
      id: "reviews",
      heading: "Reviews",
      blocks: [
        "After an order is completed, the buyer may leave one review of your company (1 to 5 stars and a comment). Do not ask for, offer anything for, or write reviews of your own company.",
      ],
    },
    {
      id: "team",
      heading: "Your team",
      blocks: [
        "Your Owner invites team members and gives each one role (Owner, Manager, Sales, Logistics, Finance or Viewer). Your company is responsible for what its team members do on the Platform. The company always keeps at least one Owner.",
      ],
    },
    {
      id: "suspension",
      heading: "Suspension",
      blocks: [
        "We may suspend your company, with a reason, if we reasonably believe it has broken these Supplier Terms, the Terms of Use or the law, has submitted false documents, or puts buyers at risk. While your company is suspended:",
        {
          list: [
            "your products are hidden from all listings and search, and your public profile is not available;",
            'your open quotations on RFQs are withdrawn with the reason "Supplier suspended";',
            "orders waiting for your acceptance cannot be accepted, and are cancelled if the buyer does not cancel them first;",
            "orders you have already accepted continue: you can still update them, their shipments, disputes, finance records and support tickets, and you must complete them or settle them with the buyer.",
          ],
        },
        "Your team can still sign in. You may ask us to review the suspension at [contact e-mail]. We reactivate the company, with a reason, when the cause has been resolved.",
      ],
    },
    {
      id: "liability",
      heading: "Responsibility and indemnity",
      blocks: [
        "You are solely responsible for your goods, listings, documents, quotations and contracts with buyers, including warranties, product liability and compliance. You will compensate Tenzen for third-party claims resulting from them, as set out in the [Terms of Use](/legal/terms). The limitation of liability in the Terms of Use applies.",
      ],
    },
    {
      id: "ending",
      heading: "Ending these terms",
      blocks: [
        "You may stop selling at any time by archiving your listings and contacting [contact e-mail] to close your company, once its active orders and disputes are finished. We may end these Supplier Terms as described in the Terms of Use. Records of orders, documents and disputes are kept as described in the [Privacy Policy](/legal/privacy).",
      ],
    },
  ],
};
