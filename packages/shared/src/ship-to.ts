// BR-ORD-32 (approved D-31, B-69; FF_ACCEPT_SHIP_TO): the `ship_to` snapshot an order created on accept takes. One rule
// for the server (BQT-06, trade-state.ts) and the accept confirm modal (WF-017 / WF-018 / WF-019), which shows it before
// the buyer confirms: the buyer company's default ship-to address (BR-ACC-15) when one exists, else the RFQ destination
// country and port, else nothing ("To be agreed with the supplier").

/** A ship-to address as BUY-03 and the `addresses` table hold it. */
export interface ShipToAddressInput {
  id: string;
  label: string | null;
  contactName: string | null;
  contactPhone: string | null;
  line1: string;
  line2: string | null;
  city: string;
  region: string | null;
  postcode: string | null;
  country: string;
}

/** components/schemas/OrderShipTo as BR-ORD-32 writes it on accept. */
export type ShipToSnapshot =
  | ({ source: "default_address"; addressId: string } & Omit<ShipToAddressInput, "id">)
  | { source: "rfq_destination"; country: string | null; port: string | null };

/** BR-ORD-32: the default ship-to address, else the RFQ destination (country and port), else null. */
export function shipToSnapshotFrom(
  defaultAddress: ShipToAddressInput | null,
  rfq: { destinationCountry: string | null; destinationPort: string | null } | null,
): ShipToSnapshot | null {
  if (defaultAddress) {
    const { id, ...rest } = defaultAddress;
    return { source: "default_address", addressId: id, ...rest };
  }
  if (rfq && (rfq.destinationCountry || rfq.destinationPort)) {
    return { source: "rfq_destination", country: rfq.destinationCountry, port: rfq.destinationPort };
  }
  return null;
}

/** Text lines of a ship-to snapshot or address (missing parts left out); `country` maps an ISO code to its name. */
export function shipToLines(
  s: {
    source?: string | null;
    label?: string | null;
    contactName?: string | null;
    line1?: string | null;
    line2?: string | null;
    city?: string | null;
    region?: string | null;
    postcode?: string | null;
    country?: string | null;
    port?: string | null;
  },
  country: (code: string | null | undefined) => string | null = (c) => c ?? null,
): string[] {
  if (s.source === "rfq_destination") {
    return [s.port ? `Port: ${s.port}` : null, country(s.country)].filter((x): x is string => !!x);
  }
  const cityLine = [[s.postcode, s.city].filter(Boolean).join(" "), s.region].filter(Boolean).join(", ");
  return [s.label, s.contactName, s.line1, s.line2, cityLine, country(s.country)].filter((x): x is string => !!x);
}
