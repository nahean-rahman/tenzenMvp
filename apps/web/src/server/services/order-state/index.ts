// ADR-010 item 1: the order state service. The ONLY code that changes `orders.status`, `shipments.status` or
// `payments.status`, sets `orders.delivery_confirmed_at`, creates an order by direct request or Convert to order, or
// creates a shipment or a payment row (M3's accept path keeps inserting its order in trade-state.ts, ADR-008 item 4;
// every later change to that order goes through here). Endpoints (ORD, SORD, SINQ-08, SSHP, AORD, ASHP) and jobs
// (CRON-04/05) call it inside one `runTradeTransaction` (trade-state.ts: transaction runner, lock bookkeeping and error
// mapping reused, not copied). A direct `status:` write to these three tables anywhere else is a blocking review finding.
export * from "./locks";
export * from "./events";
export * from "./moves";
export * from "./payment";
export * from "./notices";
export * from "./actions";
export * from "./gates";
export * from "./draft-end";
