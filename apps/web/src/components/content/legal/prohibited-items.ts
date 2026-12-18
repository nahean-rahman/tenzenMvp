import type { LegalText } from "./types";

/** /legal/prohibited-items: accepted in supplier registration (consent "prohibited_items"); moderation reason code. */
export const PROHIBITED_ITEMS: LegalText = {
  summary:
    "Some goods may not be listed, quoted or traded on Tenzen.shop, and others need our approval first. Listings that break this policy are rejected or removed by our moderators.",
  sections: [
    {
      id: "prohibited",
      heading: "Prohibited items",
      blocks: [
        "You must not list, quote, buy or sell:",
        {
          list: [
            "weapons, ammunition, explosives, fireworks and their parts, and military or dual-use goods without the required export licence;",
            "narcotics, psychotropic substances, drug paraphernalia, and prescription medicines;",
            "hazardous chemicals, pesticides, radioactive material and other dangerous goods that are banned, or that you are not licensed to make, sell or export;",
            "counterfeit goods, replicas, and goods that infringe trademarks, copyrights, designs or patents;",
            "goods made wholly or partly with forced labour, prison labour or child labour;",
            "wildlife, plants or products covered by CITES or national protection laws without the required permits, and products of endangered species;",
            "human remains, body parts and organs;",
            "stolen goods, and goods whose origin you cannot lawfully prove;",
            "goods recalled for safety reasons, or that do not meet the mandatory safety rules of the market they are offered for;",
            "goods, or trade with persons or destinations, subject to sanctions or embargoes;",
            "currency, securities, financial instruments and personal data;",
            "adult or obscene material, and material that promotes hatred, violence or discrimination;",
            "anything else whose manufacture, sale, export or import is illegal in Bangladesh or in the buyer's country.",
          ],
        },
      ],
    },
    {
      id: "restricted",
      heading: "Restricted items",
      blocks: [
        "The following may be listed only with our prior written approval and only if you hold every licence, permit and certificate required: food and beverages, cosmetics, medical devices and personal protective equipment, alcohol and tobacco products, batteries and other dangerous goods for transport, and products making health, safety or environmental claims. Ask us at [contact e-mail] before listing them.",
      ],
    },
    {
      id: "enforcement",
      heading: "How we enforce this policy",
      blocks: [
        "Our moderators review every listing before it is published. Automated rules (for example a list of prohibited words and brands) can flag or hold a listing for a moderator; they never decide on their own. A listing that breaks this policy is rejected with the reason Prohibited item, or removed if already live. Serious or repeated breaches can lead to suspension under the [Supplier Terms](/legal/supplier-terms), and we may report illegal activity to the authorities.",
        "To report a listing you believe breaks this policy, use Report an issue in the [Help Center](/help) or write to [contact e-mail].",
      ],
    },
  ],
};
