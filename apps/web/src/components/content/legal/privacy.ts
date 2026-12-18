import type { LegalText } from "./types";

/** /legal/privacy: GDPR / UK GDPR notice, a US state-law notice and the Bangladesh position, for the system as built. */
export const PRIVACY: LegalText = {
  summary:
    "This policy explains what personal data Tenzen collects when you use the Tenzen.shop marketplace, why we use it, who we share it with, how long we keep it and the rights you have. We do not sell personal data and we do not use advertising or analytics cookies.",
  sections: [
    {
      id: "controller",
      heading: "Who is responsible for your data",
      blocks: [
        'The controller of your personal data is [Company legal name], registered under number [registration number], with its registered office at [registered address] ("Tenzen", "we", "us").',
        "Contact for privacy questions and requests: [contact e-mail].",
        "Data protection officer and representatives in the European Union and the United Kingdom (where required): [DPO/representative if any].",
      ],
    },
    {
      id: "scope",
      heading: "Who this policy covers",
      blocks: [
        "This policy applies to people who visit the Tenzen.shop marketplace, people who use it on behalf of a buyer or supplier company (owners, managers and other team members), people who contact us, and people whose details appear in documents uploaded to the Platform (for example a company owner named in a trade licence). The Platform is for businesses, so most of the data we hold relates to people acting for their company.",
      ],
    },
    {
      id: "data",
      heading: "The personal data we collect",
      blocks: [
        {
          rows: [
            {
              term: "Account data",
              detail:
                "Name, business e-mail address, phone number, country, account type (buyer or supplier), company memberships and roles, e-mail verification status, the time you accepted our terms and, for suppliers, the consents given at registration with the policy version. Your password is stored only as a one-way hash. If you turn on two-step verification, its secret is stored encrypted, with your backup codes.",
            },
            {
              term: "Company and verification data",
              detail:
                "Legal and trading name, company type, registration and tax details (for example trade licence, TIN/BIN, export registration), addresses, website, factory details, photos, certifications and the verification documents a supplier uploads. These documents can contain personal data about owners and directors. Supplier bank account details are encrypted in our database and only the last four digits are ever displayed.",
            },
            {
              term: "Trade data",
              detail:
                "Product listings, inquiries, RFQs, quotations, orders, ship-to and bill-to addresses, shipments and tracking entries, order documents (such as proforma and commercial invoices, packing lists, bills of lading, air waybills, certificates of origin and inspection reports), payment-status records and payment receipts a buyer uploads (such as a bank transfer confirmation), disputes and their evidence, reviews, and support tickets and contact-form messages.",
            },
            {
              term: "Messages and e-mails",
              detail:
                "The content of messages and attachments you send on the Platform, and a copy of each e-mail we send you (kept in our e-mail log so we can show what was sent and resend it).",
            },
            {
              term: "Technical and security data",
              detail:
                "IP address, browser user agent, sign-in times and active sessions, a log of the actions taken in each account (who did what and when, with IP address and user agent), counters of failed sign-ins and request rates, and the cookies described in our [Cookie Policy](/legal/cookies).",
            },
            {
              term: "Preferences and activity",
              detail:
                "Saved products, suppliers and searches, search alerts, recently viewed products (stored in your account when you are signed in; for visitors, only in your own browser), notification preferences, display currency and units.",
            },
          ],
        },
        "Most of this data comes from you or from your company. Some comes from other users: for example, a company Owner gives us your name, e-mail and role when inviting you, and a counterparty may mention you in a message or document. Tenzen staff add review notes and decisions. We do not buy personal data, and we do not look up suppliers in external databases.",
        "We do not ask for special categories of personal data (such as health data or political opinions). Please do not upload them unless a document you are required to provide contains them. We do not process payment card data: there is no card payment on the Platform.",
      ],
    },
    {
      id: "purposes",
      heading: "Why we use your data and our legal bases",
      blocks: [
        "Where the EU or UK General Data Protection Regulation (GDPR) applies, we rely on the following legal bases:",
        {
          rows: [
            {
              term: "Providing the Platform",
              detail:
                "Creating and running accounts, company workspaces and team roles; inquiries, RFQs, quotations, orders, shipments, documents and messages; service e-mails and in-app notifications. Basis: performance of our contract with you (the [Terms of Use](/legal/terms)) or, where you act for your company, our legitimate interest in providing the service your company uses.",
            },
            {
              term: "Verifying suppliers and moderating content",
              detail:
                "Reviewing supplier documents and assigning verification levels, moderating listings, applying rule-based flags that hold content for human review. Basis: legitimate interests in a trustworthy marketplace and in protecting buyers from fraud.",
            },
            {
              term: "Payment-status records and refunds",
              detail:
                "Recording, from the evidence provided, whether a buyer's payment to the supplier was received, held, cleared or refunded. Basis: performance of contract and legitimate interests. Tenzen does not process the payment itself.",
            },
            {
              term: "Disputes and support",
              detail:
                "Mediating disputes between buyers and suppliers and answering support requests. Basis: legitimate interests in resolving problems on the Platform, and performance of contract.",
            },
            {
              term: "Security and fraud prevention",
              detail:
                "Authenticating you, two-step verification, locking accounts after failed sign-ins, rate limiting, keeping an audit log, investigating misuse. Basis: legitimate interests in keeping the Platform and its users safe, and legal obligations where they apply.",
            },
            {
              term: "Legal and accounting obligations",
              detail:
                "Keeping records, answering lawful requests from authorities, and establishing or defending legal claims. Basis: legal obligation, or legitimate interests in defending claims.",
            },
            {
              term: "Improving the Platform",
              detail:
                "Understanding how features are used, using aggregated or de-identified information. Basis: legitimate interests.",
            },
            {
              term: "Consent",
              detail:
                "Where we ask for your consent (for example before publishing a testimonial), we rely on it, and you can withdraw it at any time without affecting what was done before.",
            },
          ],
        },
        "You can opt out of e-mail notifications in your notification settings, except account and security messages. We do not send marketing e-mails today; if we start, we will ask for your consent where the law requires it.",
        "Our automated checks only flag content or hold it for a person to review. We do not make decisions based solely on automated processing that produce legal or similarly significant effects for you.",
        "Where you act for a company, the company must have a lawful basis for giving us the personal data of its staff and owners, and should tell them about this policy.",
      ],
    },
    {
      id: "sharing",
      heading: "Who we share your data with",
      blocks: [
        {
          list: [
            "Other users, as the Platform's purpose requires. Supplier profiles, approved product listings, verification badges and reviews are public. When you trade, the other party sees the details needed for that trade, such as your name, company, messages, order details, ship-to address and documents. Supplier contact details are shown only to signed-in buyers, and only if the supplier allows it.",
            "Tenzen staff, limited by role (verification, moderation, operations, finance, disputes and support) and protected by mandatory two-step verification. Staff see finance amounts only if their role allows it.",
            "Service providers who process data on our behalf under contract: Vercel Inc. (application hosting, server functions, request logs and file storage through Vercel Blob), Neon (our PostgreSQL database, provided through the Vercel Marketplace) and Resend (delivery of the e-mails we send). They may use their own sub-processors under the same obligations.",
            "Professional advisers (lawyers, accountants, auditors) under a duty of confidentiality.",
            "Authorities, courts or other parties where the law requires it, or where it is necessary to protect the rights, property or safety of Tenzen, our users or others.",
            "A buyer or successor of all or part of our business, under the protections of this policy.",
          ],
        },
        "We do not sell personal data, we do not share it for cross-context behavioural advertising, and we do not allow advertising or analytics providers to collect data on the Platform.",
      ],
    },
    {
      id: "transfers",
      heading: "International transfers",
      blocks: [
        "Tenzen is established at [registered address]. The Platform's database and files are hosted in [hosting region], and our service providers are based in the United States. Using the Platform therefore involves transferring personal data between countries, including from the European Economic Area, the United Kingdom and Bangladesh to the United States.",
        "Where GDPR applies, we transfer personal data outside the EEA or the UK only with a recognised safeguard: an adequacy decision (including the EU-US Data Privacy Framework and its UK extension, where the recipient is certified), or the European Commission's Standard Contractual Clauses with the UK Addendum, together with any additional measures needed. You can ask us at [contact e-mail] for a copy of the relevant safeguards.",
      ],
    },
    {
      id: "retention",
      heading: "How long we keep data",
      blocks: [
        {
          rows: [
            {
              term: "Account and company data",
              detail:
                "For as long as the account or company is active, and for [retention period] after it is closed, so that we can answer questions and defend legal claims.",
            },
            {
              term: "Trade, payment-status and dispute records",
              detail:
                "For [retention period] after the order or dispute is closed, because both parties, and tax and trade law, rely on them.",
            },
            {
              term: "Verification documents",
              detail:
                "While the supplier is active on the Platform, and for [retention period] afterwards. Replaced documents are kept with the review history.",
            },
            {
              term: "Audit log",
              detail:
                "The record of actions taken on the Platform is append-only and is kept for at least seven years.",
            },
            {
              term: "E-mail log",
              detail: "For [retention period] after the e-mail is sent.",
            },
            {
              term: "Security counters",
              detail:
                "Failed sign-in and request-rate counters are deleted automatically after seven days.",
            },
            {
              term: "Browser storage",
              detail:
                "Data kept in your own browser stays until you clear it, as described in the [Cookie Policy](/legal/cookies).",
            },
          ],
        },
        "When a retention period ends, we delete the data or anonymise it so it no longer identifies you. Deleted data can remain in encrypted backups for a limited time until they are overwritten.",
      ],
    },
    {
      id: "rights",
      heading: "Your rights",
      blocks: [
        "Depending on where you are, you may have the right to:",
        {
          list: [
            "access the personal data we hold about you and receive a copy;",
            "have inaccurate data corrected (you can change much of it yourself in your account and company settings);",
            "have data deleted, or its use restricted, where there is no longer a good reason for us to keep or use it;",
            "receive data you gave us in a portable format;",
            "object to our use of your data based on legitimate interests;",
            "withdraw consent you have given;",
            "complain to a data protection authority, for example the authority in the EU country where you live or work, or the UK Information Commissioner's Office.",
          ],
        },
        "Some data cannot be deleted while it is needed for an open order or dispute, for other users' records or to meet legal obligations; we will explain if that applies.",
        "To use your rights, write to [contact e-mail]. We may ask you to confirm your identity. We answer within one month where GDPR applies (extendable by two further months for complex requests, in which case we will tell you) and within the period other applicable laws set. We will not treat you differently for using your rights.",
      ],
    },
    {
      id: "us-notice",
      heading: "Notice for residents of US states",
      blocks: [
        "If a US state privacy law (such as the California Consumer Privacy Act) applies to you, this section adds to the policy above. In the last 12 months we collected the following categories of personal information for the business purposes described in this policy: identifiers (name, e-mail, phone, IP address); professional or employment-related information (company and role); commercial information (inquiries, quotations, orders and payment-status records); internet or network activity (sign-ins, actions in the Platform); and account login credentials, which we use only to authenticate you.",
        "We disclose these categories to the service providers and other recipients listed under [Who we share your data with](#sharing). We do not sell personal information or share it for cross-context behavioural advertising, and we do not use sensitive personal information to infer characteristics about you.",
        "Subject to the exemptions in your state's law, you may request to know, access, correct or delete your personal information, and appeal our decision on a request, by writing to [contact e-mail]. You may use an authorised agent; we may ask the agent for proof of authority and you to confirm your identity.",
      ],
    },
    {
      id: "bangladesh",
      heading: "Users in Bangladesh",
      blocks: [
        "We handle personal data of users in Bangladesh as described in this policy and in line with the data-protection and information-technology laws of Bangladesh that apply to us. The data is hosted outside Bangladesh, as described under [International transfers](#transfers).",
      ],
    },
    {
      id: "security",
      heading: "How we protect your data",
      blocks: [
        "We use encryption in transit (HTTPS), one-way hashing of passwords, application-level encryption of bank account details and two-step verification secrets, mandatory two-step verification and a 30-minute idle timeout for staff, role-based access checked on our servers for every request, private file storage served only through short-lived signed links, file-type checks on uploads, and an append-only audit log. No system is completely secure; if a personal data breach affects you, we will notify you and the authorities as the law requires.",
      ],
    },
    {
      id: "children",
      heading: "Children",
      blocks: [
        "The Platform is for businesses and is not directed at anyone under 18. We do not knowingly collect personal data from children.",
      ],
    },
    {
      id: "changes",
      heading: "Changes to this policy",
      blocks: [
        "We will update this policy when our practices change and show the new effective date above. If a change is significant, we will tell you in the Platform or by e-mail before it applies.",
      ],
    },
    {
      id: "contact",
      heading: "Contact",
      blocks: [
        "[Company legal name], [registered address]. E-mail: [contact e-mail]. Data protection officer or representative: [DPO/representative if any].",
      ],
    },
  ],
};
