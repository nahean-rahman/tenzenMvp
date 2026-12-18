import type { LegalText } from "./types";

/** /legal/terms: the Terms of Use every account accepts at sign-up (sign-up form, invitation acceptance). */
export const TERMS: LegalText = {
  summary:
    "These terms govern your use of the Tenzen.shop business-to-business marketplace. Tenzen connects buyers with suppliers; the sales contract for any order is made between the buyer and the supplier, and Tenzen does not take, hold or transfer payments.",
  sections: [
    {
      id: "about",
      heading: "About these terms",
      blocks: [
        'The Tenzen.shop marketplace, including its website, the buyer and supplier workspaces and related services (together, the "Platform"), is operated by [Company legal name], registered under number [registration number], with its registered office at [registered address] ("Tenzen", "we", "us" or "our").',
        'These Terms of Use (the "Terms") form a binding agreement between Tenzen and you. By creating an account, accepting an invitation or otherwise using the Platform, you agree to these Terms. If you use the Platform on behalf of a company or other organisation, you confirm that you are authorised to accept these Terms for it, and "you" means both you and that organisation.',
        "The following documents form part of these Terms and apply to you where relevant:",
        {
          list: [
            "[Supplier Terms](/legal/supplier-terms), if your company sells on the Platform;",
            "[Buyer Terms](/legal/buyer-terms), if your company buys through the Platform;",
            "[Prohibited Items](/legal/prohibited-items), [Shipping Policy](/legal/shipping), [Refund Policy](/legal/refund) and [Dispute Policy](/legal/dispute-resolution);",
            "the [Verification Criteria](/legal/verification-criteria) published on the Platform.",
          ],
        },
        "If a document listed above conflicts with these Terms, the more specific document applies to its subject. Our [Privacy Policy](/legal/privacy) and [Cookie Policy](/legal/cookies) explain how we handle personal data; they are notices, not contract terms.",
      ],
    },
    {
      id: "business-use",
      heading: "Business use only",
      blocks: [
        "The Platform is a business-to-business service. You may use it only for the purposes of your trade, business or profession, and only if you are at least 18 years old and have the legal capacity to enter into contracts. The Platform is not offered to consumers, and you must not use it to buy goods for personal, family or household use.",
        "Because every user acts in the course of business, consumer-protection rules that apply only to consumers do not apply to your use of the Platform, to the extent the law allows.",
      ],
    },
    {
      id: "our-role",
      heading: "What Tenzen does and does not do",
      blocks: [
        "Tenzen provides an online venue where verified suppliers, mainly manufacturers and exporters based in Bangladesh, present their companies and products, and where buyers can send inquiries, post requests for quotation (RFQs), compare quotations, place orders and follow them to delivery. We also review supplier documents, moderate listings, keep order, shipment and payment-status records, host messages and documents, mediate disputes and provide support.",
        "Tenzen is not a party to any contract of sale between a buyer and a supplier. In particular, Tenzen:",
        {
          list: [
            "is not the seller, buyer, agent, broker or representative of any user, and does not own the goods listed;",
            "is not a bank, payment service provider, escrow agent, carrier, freight forwarder, customs broker or insurer;",
            "does not collect, hold, transfer or release any money for an order, does not receive buyers' payments and does not pay suppliers;",
            "does not guarantee the quality, safety, legality or delivery of any goods, the accuracy of any listing, or that any buyer or supplier will perform their contract, pay or refund.",
          ],
        },
        "Buyers pay suppliers directly, outside the Platform, under the payment terms agreed between them. Payment statuses shown on an order (for example Awaiting Payment, Payment Received or Cleared) are records kept by Tenzen's Finance team from the evidence the parties provide. They are not a statement by any bank and do not mean that Tenzen has received or holds any funds.",
      ],
    },
    {
      id: "invite-only",
      heading: "Invitation-only launch",
      blocks: [
        "During the launch period, accounts are available by invitation only. We may decide who is invited, limit or pause new registrations, and offer some features to some users only. Features may change while the Platform is being launched, and we will tell you in the Platform or by e-mail about changes that materially affect how you use it.",
      ],
    },
    {
      id: "accounts",
      heading: "Accounts and security",
      blocks: [
        {
          list: [
            "You must give accurate, current and complete information when you register and keep it up to date. Your e-mail address must be verified before you can post RFQs or place orders.",
            "Each account belongs to one named person. A person may be a member of at most one buyer company and one supplier company. Do not share your password or let anyone else use your account.",
            "Company Owners invite team members and assign each of them a role. Each company always keeps at least one Owner. Owners are responsible for the people they invite and for removing access that is no longer needed.",
            "Keep your password secret and use a strong one. We recommend that you turn on two-step verification. After repeated failed sign-in attempts we lock the account for a short time to protect it.",
            "Tell us at [contact e-mail] straight away if you think someone has used your account without permission. You are responsible for activity in your account until you tell us, unless it was caused by our failure to keep the Platform secure.",
          ],
        },
      ],
    },
    {
      id: "verification",
      heading: "Supplier verification and badges",
      blocks: [
        "Tenzen staff review the documents a supplier submits (for example a trade licence, TIN/BIN, proof of ownership, factory evidence, an export registration certificate or a third-party audit report) against the published [Verification Criteria](/legal/verification-criteria), and show the resulting level as a badge: Verified, Verified Exporter or Audited Factory.",
        "A badge means that the documents required for that level were reviewed and approved at the time of review and have not expired. It is not an endorsement, a certification of the supplier's goods, or a promise that the supplier will perform. Unless a supplier holds the Audited Factory level, Tenzen has not inspected its premises, and we do not look the documents up in official registers. Buyers remain responsible for their own due diligence, such as samples, references and pre-shipment inspections.",
      ],
    },
    {
      id: "acceptable-use",
      heading: "Acceptable use",
      blocks: [
        "You must not, and must not help anyone else to:",
        {
          list: [
            "break any law or regulation, including laws on sanctions, export control, customs, anti-bribery, anti-money laundering, consumer safety, labour and the environment;",
            "list, offer, buy or sell any item on our [Prohibited Items](/legal/prohibited-items) list;",
            "give false or misleading information, impersonate anyone, submit forged or altered documents, or create fake listings, quotations, orders or reviews;",
            "ask anyone to pay into a bank account that does not belong to the contracting supplier, or change payment instructions without written confirmation that the other party can verify;",
            "infringe anyone's intellectual property, confidentiality or privacy rights, or share another person's personal data without a lawful basis;",
            "send spam, harass or threaten anyone, or post content that is unlawful, defamatory, obscene or discriminatory;",
            "access accounts, data or parts of the Platform you are not authorised to use, test or bypass our security, or interfere with the Platform's operation (for example by malware or by sending excessive requests);",
            "copy, scrape or harvest listings, supplier data or user data by automated means, or use the Platform to build a competing database or service;",
            "copy, modify, reverse engineer or resell the Platform, except as the law expressly allows.",
          ],
        },
        "We apply automated, rule-based checks (for example for prohibited words or contact details shared in a way that suggests fraud). A rule can only flag content or hold it for review by a member of our staff; a rule never suspends an account on its own.",
      ],
    },
    {
      id: "sanctions",
      heading: "Sanctions and trade compliance",
      blocks: [
        "You confirm that neither you nor your company, its owners or its managers are the target of sanctions imposed by the United Nations, the European Union, the United Kingdom, the United States or Bangladesh, and that you will not use the Platform to deal with, or ship goods to, any sanctioned person or destination. Each party is responsible for the licences, permits and declarations its own role in a trade requires.",
      ],
    },
    {
      id: "your-content",
      heading: "Your content",
      blocks: [
        'You keep ownership of the content you put on the Platform, such as company profiles, product listings, images, documents, quotations, messages and reviews ("Your Content").',
        "You grant Tenzen a worldwide, non-exclusive, royalty-free licence to host, store, copy, adapt (for example resize or re-encode images), display and share Your Content as needed to operate, secure and improve the Platform and to show your public listings and profile in the Platform, in search results and in sitemaps. The licence lasts while Your Content is on the Platform and for as long afterwards as we need to keep records, backups and the order and dispute history that other users rely on.",
        "You confirm that you have all the rights needed to grant this licence and that Your Content is accurate and lawful. We may review, refuse, hold for review, edit the presentation of, or remove Your Content that breaks these Terms or the law. We give a reason where the Platform provides for one (for example a listing rejection reason) unless the law or safety prevents us.",
      ],
    },
    {
      id: "our-ip",
      heading: "Tenzen's intellectual property",
      blocks: [
        "The Platform, its software, design, text, the Tenzen name and logo, and the way listings and data are compiled belong to Tenzen or its licensors. We grant you a limited, revocable, non-transferable right to use the Platform for its intended business purpose under these Terms. No other rights are granted.",
      ],
    },
    {
      id: "messages",
      heading: "Messages, documents and staff access",
      blocks: [
        "Messages and files exchanged on the Platform are visible to the parties to the conversation and to Tenzen staff whose role requires access, for example to moderate content, provide support, handle an order exception or decide a dispute. Super Admin and Support staff can view an account in a read-only mode to help you; each such session is recorded in our audit log. Staff notes added to a dispute are internal and are not shown to the parties.",
      ],
    },
    {
      id: "fees",
      heading: "Fees",
      blocks: [
        "Tenzen currently charges no fee for using the Platform. If we decide to introduce fees, we will tell you at least [notice period] before they apply, and they will apply only to use after that date. Each party bears its own taxes, duties, bank charges and costs of any trade.",
      ],
    },
    {
      id: "third-parties",
      heading: "Third-party services and links",
      blocks: [
        "The Platform may link to services we do not control, such as carrier tracking pages, banks, or video pages chosen by suppliers. Those services are governed by their own terms and privacy notices, and we are not responsible for them.",
      ],
    },
    {
      id: "availability",
      heading: "Availability and changes to the Platform",
      blocks: [
        "We work to keep the Platform available and secure, but we do not promise that it will be uninterrupted or error-free. We may carry out maintenance, and we may change, add or remove features. We will give reasonable notice of changes that materially reduce what you can do on the Platform, unless the change is needed for security or legal reasons.",
      ],
    },
    {
      id: "suspension",
      heading: "Suspension and termination",
      blocks: [
        "We may restrict, suspend or close an account or a company (and remove or hide its content) if we reasonably believe that it has broken these Terms or the law, that it puts other users, Tenzen or third parties at risk, that its verification information is false, or if a law or authority requires it. Where the law and safety allow, we tell you the reason and how to ask us to review the decision.",
        "Suspension does not cancel contracts already made between buyers and suppliers. The [Supplier Terms](/legal/supplier-terms) and [Buyer Terms](/legal/buyer-terms) describe how active orders are handled.",
        "You may stop using the Platform at any time. To close your account, contact [contact e-mail]. Your company's order, payment-status, dispute and audit records are kept as described in the [Privacy Policy](/legal/privacy), because other users and the law rely on them.",
        "Sections that by their nature should survive (including Your Content, disclaimers, limitation of liability, indemnity and governing law) continue after your account is closed.",
      ],
    },
    {
      id: "disclaimers",
      heading: "Disclaimers",
      blocks: [
        'The Platform and all information on it are provided "as is" and "as available". Listings, prices, lead times, certifications and company information come from the users who post them. To the extent the law allows, Tenzen gives no warranty, express or implied, about the Platform or about any goods, user or transaction, including any warranty of merchantability, fitness for a particular purpose or non-infringement.',
      ],
    },
    {
      id: "liability",
      heading: "Limitation of liability",
      blocks: [
        "Nothing in these Terms limits or excludes liability for death or personal injury caused by negligence, for fraud or fraudulent misrepresentation, or any other liability that cannot be limited or excluded by law.",
        "Subject to that, Tenzen is not liable for:",
        {
          list: [
            "any loss arising from a contract, payment, shipment, goods or communication between users, including payments sent to a wrong or fraudulent account and a supplier's failure to deliver or to refund;",
            "loss of profit, revenue, business, goodwill, anticipated savings or data, or any indirect or consequential loss;",
            "any loss caused by events beyond our reasonable control.",
          ],
        },
        "Subject to the first paragraph of this section, Tenzen's total liability to you for all claims arising out of or in connection with the Platform or these Terms in any 12-month period is limited to the greater of [liability cap amount] and the total fees you paid to Tenzen in that period.",
      ],
    },
    {
      id: "indemnity",
      heading: "Indemnity",
      blocks: [
        "You will compensate Tenzen and its staff for losses, damages and reasonable costs (including legal fees) arising from a third-party claim that results from Your Content, your goods, your transactions with other users, or your breach of these Terms or the law.",
      ],
    },
    {
      id: "user-disputes",
      heading: "Disputes between users",
      blocks: [
        "If something goes wrong with an order, the buyer or the supplier can open a dispute on the order. Tenzen staff mediate it under the [Dispute Policy](/legal/dispute-resolution) and record an outcome on the Platform. That outcome is not a court judgment or an arbitral award. It does not move any money and does not stop either party from using the remedies their sales contract or the law gives them.",
      ],
    },
    {
      id: "law",
      heading: "Disputes with Tenzen and governing law",
      blocks: [
        "If you have a complaint about Tenzen, please contact us first at [contact e-mail]. We will try in good faith to resolve it with you before either of us starts formal proceedings.",
        "These Terms, and any dispute or claim arising out of or in connection with them or the Platform (including non-contractual disputes or claims), are governed by the law of [governing law / venue], and the courts or arbitral forum named there have exclusive jurisdiction.",
      ],
    },
    {
      id: "changes",
      heading: "Changes to these Terms",
      blocks: [
        "We may update these Terms, for example to reflect new features or legal requirements. We will tell you about material changes in the Platform or by e-mail at least [notice period] before they take effect. If you do not agree to the change, you may close your account before it takes effect; if you keep using the Platform after that date, the updated Terms apply.",
      ],
    },
    {
      id: "general",
      heading: "General",
      blocks: [
        {
          list: [
            "These Terms, with the documents listed in the first section, are the entire agreement between you and Tenzen about the Platform.",
            "If any provision is found unenforceable, the rest remains in force.",
            "A delay in enforcing a right is not a waiver of it.",
            "You may not transfer your rights under these Terms without our written consent. We may transfer them to a company that takes over the Platform, and will tell you if we do.",
            "We send notices to the e-mail address of your account or show them in the Platform. You can send notices to us at [contact e-mail] or [registered address].",
            "These Terms are written in English. If they are translated, the English version prevails.",
            "No one other than you and Tenzen has any right to enforce these Terms.",
          ],
        },
      ],
    },
    {
      id: "contact",
      heading: "Contact",
      blocks: ["[Company legal name], [registered address]. E-mail: [contact e-mail]."],
    },
  ],
};
