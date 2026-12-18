import { ORDER_AUTO_CONFIRM_DAYS } from "@tenzen/shared";
import type { LegalText } from "./types";

/** BR-DSP-14 appeal window and BR-DSP-10 auto-close (legal-texts.test.ts pins them to the dispute services). */
export const DISPUTE_APPEAL_DAYS_TEXT = 7;
export const DISPUTE_AUTO_CLOSE_DAYS_TEXT = 7;
/** BR-DSP-14: the first-response target set on every opened dispute. */
export const DISPUTE_FIRST_RESPONSE_HOURS = 48;

/**
 * /legal/dispute-resolution: the Dispute Policy (BR-DSP-*). The opening window is the one of BR-DSP-05 (both parties,
 * Accepted through Payment Cleared, one open dispute per order), i.e. FF_DISPUTE_WINDOW_EXTENDED on as in the D-32
 * production list.
 */
export const DISPUTES: LegalText = {
  summary:
    "If something goes wrong with an order, the buyer or the supplier can open a dispute. Tenzen staff mediate, decide an outcome and record it on the order. Tenzen does not move money: a refund decided in a dispute is paid by the supplier.",
  sections: [
    {
      id: "purpose",
      heading: "What the dispute process is",
      blocks: [
        "The dispute process is a mediation service run by Tenzen's Disputes team for orders placed on the Platform. Its outcome is recorded on the order and is binding between the parties as a matter of their use of the Platform, but it is not a court judgment or an arbitral award. It does not limit the rights and remedies either party has under the sales contract or the law, including through the courts, arbitration, or the banks under a letter of credit or documentary collection.",
      ],
    },
    {
      id: "who-when",
      heading: "Who can open a dispute, and when",
      blocks: [
        {
          list: [
            "An Owner or Manager of the buyer company or of the supplier company on the order.",
            "From the time the supplier accepts the order until Tenzen records the order's payment as cleared. A dispute cannot be opened on a draft order, on an order waiting for the supplier's acceptance, or while the order is on hold.",
            "One dispute can be open on an order at a time.",
          ],
        },
        `Once the payment is recorded as cleared, the dispute window has closed. Buyers should therefore inspect the goods as soon as they arrive. If the buyer does not confirm delivery within ${ORDER_AUTO_CONFIRM_DAYS} days after the order is marked delivered, delivery is confirmed automatically, after which the payment can be cleared.`,
      ],
    },
    {
      id: "opening",
      heading: "How to open a dispute",
      blocks: [
        "Use Report a problem (buyers) or Report issue (suppliers) on the order and give:",
        {
          list: [
            "the category: not received, quality not as described, short shipment, damaged, late delivery, wrong item, documentation issue or payment issue;",
            "a clear description of the problem and what you are asking for;",
            "the amount claimed, if any, in the order currency (it cannot be more than the order total);",
            "your evidence, such as photos, inspection reports, shipping documents, bank confirmations or correspondence (PDF, JPG or XLSX files up to 20 MB each).",
          ],
        },
      ],
    },
    {
      id: "effects",
      heading: "What happens when a dispute is opened",
      blocks: [
        {
          list: [
            "The order keeps its status and shows a Disputed badge; both parties are notified.",
            "The payment record is put on hold: Tenzen will not record the payment as cleared while the dispute is open.",
            "Automatic confirmation of delivery is paused.",
          ],
        },
      ],
    },
    {
      id: "process",
      heading: "How a dispute is handled",
      blocks: [
        `A dispute moves through these stages: Open, Investigating, Waiting for Information, Resolved and Closed. Our target is a first response within ${DISPUTE_FIRST_RESPONSE_HOURS} hours of opening; this is a target, not a promise.`,
        {
          list: [
            "The dispute has one conversation between the buyer, the supplier and Tenzen. Both parties can add messages and evidence at any time while it is open.",
            "Our staff may ask either party for more information. The dispute then waits for that party; their reply moves it back to Investigating.",
            "Our staff may keep internal notes, which the parties do not see, and may escalate a dispute to a senior member of staff with a reason.",
            "Our staff decide on the evidence available. If a party does not respond to a request, we may decide without its input.",
          ],
        },
      ],
    },
    {
      id: "outcomes",
      heading: "Outcomes",
      blocks: [
        "Our staff resolve a dispute with one of these outcomes, with notes explaining it:",
        {
          rows: [
            {
              term: "Full refund",
              detail: "The supplier must refund the amount recorded as paid for the order.",
            },
            {
              term: "Partial refund",
              detail: "The supplier must refund the amount stated in the outcome.",
            },
            { term: "Replacement", detail: "The supplier must ship replacement goods." },
            {
              term: "Claim rejected",
              detail: "No remedy is due from the other party on the Platform.",
            },
            {
              term: "Mutual agreement",
              detail: "The parties agreed a solution, which is recorded.",
            },
          ],
        },
        "A refund or replacement is carried out by the supplier directly with the buyer, as described in the [Refund Policy](/legal/refund). Tenzen Finance then records any refund on the order's payment record. Tenzen does not pay refunds and does not guarantee that a supplier will comply; if it does not, we may act under the [Supplier Terms](/legal/supplier-terms).",
      ],
    },
    {
      id: "appeal",
      heading: "Appeals and closing",
      blocks: [
        `Either party may appeal a resolution within ${DISPUTE_APPEAL_DAYS_TEXT} days, giving a reason. The dispute then returns to Investigating. A resolved dispute that is not appealed closes automatically after ${DISPUTE_AUTO_CLOSE_DAYS_TEXT} days.`,
        "When the dispute is resolved, the hold on the payment record is released and the order continues.",
      ],
    },
    {
      id: "conduct",
      heading: "Conduct",
      blocks: [
        "Both parties must act in good faith, answer requests promptly and provide only genuine evidence. Submitting false evidence, or opening disputes to put pressure on the other party, breaks our [Terms of Use](/legal/terms) and may lead to suspension.",
      ],
    },
    {
      id: "complaints",
      heading: "Complaints about Tenzen",
      blocks: [
        "This policy covers disputes between buyers and suppliers. If you have a complaint about Tenzen itself, contact [contact e-mail]; the [Terms of Use](/legal/terms) explain how such disputes are resolved.",
      ],
    },
  ],
};
