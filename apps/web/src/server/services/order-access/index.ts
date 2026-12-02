// ADR-010 item 9: the order read-access module, the read-side counterpart of order-state (T4-09) and the ONLY
// implementation of "may this caller see this order, shipment, document, order message, delivery photo or delivery
// evidence file", of D5 buyer identity, of BR-FIN-11 payment masking and of the M4 write gates (impersonation,
// suspended supplier). One file per concern; this index re-exports them. A second copy of these rules anywhere else is
// a blocking review finding.
export * from "./order";
export * from "./shipment";
export * from "./document";
export * from "./message";
export * from "./mask";
export * from "./identity";
export * from "./files";
