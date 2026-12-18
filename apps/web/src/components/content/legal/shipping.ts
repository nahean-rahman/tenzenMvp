import { ORDER_AUTO_CONFIRM_DAYS } from "@tenzen/shared";
import type { LegalText } from "./types";

/** /legal/shipping: manual tracking (D-02, BR-SHP-*), no carrier integration. */
export const SHIPPING: LegalText = {
  summary:
    "Suppliers arrange shipment, or hand over to the buyer's forwarder, under the incoterm agreed on the order. Tenzen is not a carrier or forwarder: it records shipments, tracking numbers, documents and delivery so both parties can follow the order.",
  sections: [
    {
      id: "role",
      heading: "Tenzen's role",
      blocks: [
        "Tenzen does not transport, store, insure or clear goods through customs, and is not a carrier, freight forwarder or customs broker. Shipping is arranged by the supplier, or by the buyer's forwarder, as agreed in the sales contract. Tenzen records what the parties enter and does not guarantee delivery dates.",
      ],
    },
    {
      id: "incoterms",
      heading: "Incoterms, cost and risk",
      blocks: [
        "Each quotation and order records an incoterm (ICC Incoterms® 2020, for example EXW, FCA or FOB) and, where known, a ship-to address. The incoterm decides who arranges and pays for transport, insurance, export and import clearance, and when risk passes from the supplier to the buyer. Ownership of the goods passes as agreed in the sales contract.",
      ],
    },
    {
      id: "shipments",
      heading: "Shipments and status",
      blocks: [
        "When an order is ready for shipment, the supplier creates one or more shipments for it, by sea (FCL or LCL), air, courier or road. An order can have several shipments; the order's status follows the least advanced one.",
        "A shipment moves through these steps: Ready, Booked, Picked Up, At Origin Port, Departed, In Transit, Arrived, Customs Cleared, Out for Delivery and Delivered. Every update is recorded with its time, place, note and who made it.",
      ],
    },
    {
      id: "tracking",
      heading: "Tracking",
      blocks: [
        "Tracking information is entered by the supplier (or by Tenzen Operations). The Platform shows the carrier, the tracking number and a link to the carrier's own tracking page. There is no live connection to carriers, so the Platform may lag behind the carrier's records; the carrier's page is the more current source.",
        "A shipment that is shipped or in transit without a tracking number is flagged Missing Tracking, and the buyer can remind the supplier.",
      ],
    },
    {
      id: "delays",
      heading: "Delays and exceptions",
      blocks: [
        "If a shipment is delayed, the supplier marks it delayed with a reason (port congestion, vessel delay, customs, weather, production delay or other) and a new estimated arrival date. Lead times and arrival dates are estimates unless the sales contract makes them binding.",
        "Tenzen Operations monitors orders and shipments, may remind either party, and may flag a shipment exception (for example a customs hold, loss or damage) with a reason.",
      ],
    },
    {
      id: "documents",
      heading: "Shipping documents",
      blocks: [
        "The supplier uploads the trade documents to the order, such as the commercial invoice, packing list, bill of lading or air waybill, certificate of origin and inspection reports. Documents are locked once uploaded: a newer version can be added, and an earlier one can be removed or replaced only by Tenzen Operations with a reason. The buyer can download every document on the order. Each party is responsible for the accuracy of the documents it provides.",
      ],
    },
    {
      id: "delivery",
      heading: "Delivery and confirmation",
      blocks: [
        {
          list: [
            "When the goods arrive, the buyer confirms delivery and states their condition: good, damaged or short, optionally with a photo.",
            "Damaged or short delivery raises a delivery issue for Tenzen Operations and the buyer can open a dispute.",
            `If the buyer does not confirm within ${ORDER_AUTO_CONFIRM_DAYS} days after the order is marked delivered and no dispute is open, delivery is confirmed automatically.`,
            "Tenzen Operations may mark an order delivered only with evidence of delivery.",
          ],
        },
      ],
    },
    {
      id: "loss",
      heading: "Loss, damage and insurance",
      blocks: [
        "Claims for loss of or damage to goods in transit are made by the party that bears the risk under the incoterm, against the carrier or its insurer. We recommend cargo insurance appropriate to the shipment. Problems with the goods or the delivery between buyer and supplier can be raised under the [Dispute Policy](/legal/dispute-resolution).",
      ],
    },
    {
      id: "customs",
      heading: "Customs, duties and taxes",
      blocks: [
        "Export formalities, import formalities, duties and taxes are the responsibility of the party the incoterm and the sales contract assign them to. Each party must give accurate information to customs authorities.",
      ],
    },
  ],
};
