# M4 reviewer report

Agent: reviewer (independent, read-only) · Date: 2 Dec 2026 · Branch `m4-fulfilment`, reviewed against `git diff develop...HEAD` (104 commits at `b3cfccc`, 348 files, +58,425 / −1,391; code identical to `2f4e4cf`, where `./scripts/verify.sh M4` passed). The QA lane committed `docs/reviews/M4/qa.md` and left an untracked `e2e/security/m4-concurrency.spec.ts` while this review ran. I did not review either one.

Read: CLAUDE.md, `docs/ORCHESTRATION.md`, `.claude/agents/reviewer.md`, `docs/reviews/M4/scope.md` (CTO decisions D1–D12), ADR-010 with the CTO sign-off (open points 1–6), the T4-11 notification amendment, the T4-16b item 9 amendment, the ADR-007 §8 and ADR-009 item 3 amendments, TASK_TRACKER T4-00…T4-45, T4-16b, T4-35b and T4-F1…F7, BUSINESS_RULES (M4 approved and proposed rows, BR-FIN-12 / B-28), and the relevant parts of `docs/api/openapi.yaml` (ORD-08, the route x-permissions).

Code read in full:
- `order-state/{moves,actions,payment,notices}.ts` and `lockDueOrders` in `locks.ts`;
- `order-access/{order,shipment,files,mask,party-timeline}.ts`;
- `order-jobs.ts`, both cron routes and `packages/db/src/index.ts` (timezone pin);
- the `status-machines.ts` diff;
- in `buyer-orders.ts`: pricing, Draft add / edit / delete, submit, cancel, confirm, reorder;
- `inquiry-conversion.ts` and `order-uploads.ts`;
- the write paths and gates of `supplier-orders.ts`, `shipments.ts`, `order-documents.ts` and `order-messages.ts`;
- the signals and access code of `admin-orders.ts` and the mark-delivered / exception code of `admin-shipments.ts`;
- `buyer-dashboard.ts` and the M4 parts of `notify/registry.ts` and `trade-notify.ts`;
- the `uploads.ts` diff;
- every new route file under `app/api/v1` and `app/api/cron`.

The screens (against the wireframes and the §9 ruling table) and every modified test file were checked in two delegated read-only passes. I verified each of their findings before including it here.

**Run at `b3cfccc`** (no app started, port 3100 untouched, no `.env*` read):
- `pnpm lint`: exit 0.
- `pnpm typecheck`: exit 0.
- `pnpm test:unit`: exit 0, **112 files, 1517/1517 tests passed**.
- `node scripts/trace-check.mjs M4`: **PASS** (132 wireframe files, screens 98/98, APIs 332/332).
- `node scripts/docs-check.mjs M4`: **PASS** (44 docs).
- **Not run:** API tests, Playwright, `verify.sh`. The verify run at `2f4e4cf` covers them.

## Verified (no finding)
- **Order-state is the only status writer (ADR-010 item 1).** I grepped every `order|shipment|payment` `create/update/updateMany/upsert` and every raw `UPDATE`/`INSERT` on those tables under `apps/web/src`.
  - `status` is written only in `order-state/moves.ts` (`moveOrder` :176, `moveShipment` :233, `movePayment` :320) and in `actions.ts` `forceOrderStatus` :716. Force status sits outside the table by design and writes its `order.status_forced` audit row and timeline row.
  - Every other write elsewhere is non-status: Draft lines and totals, soft delete, tracking / ETA edits (version-guarded), delay, exception columns, reminder timestamps, and the reassign behind the flag.
  - Orders, shipments and payments are created only in `createDraftOrder`, `createShipment` and `ensurePaymentRecord`, apart from M3's accept insert, which ADR-010 allows.
  - Each move locks the row, applies D12 (`effectiveOrderStatus`), checks the machine row and the actor (`assertTransitionBy`, which gives 403 on a wrong actor), writes `transition()` (the audit row), does a status-guarded `updateMany` (count must be 1) and writes an `order_events` row. All of this happens in one `runTradeTransaction`.
- **Audit and timeline on every change.** The following each write an audit row plus an `order_events` row: status moves, shipment moves (plus a `shipment_events` row), payment moves, create shipment, confirm / auto-confirm (guarded `delivery_confirmed_at IS NULL`), extend deadline, flags, notes and reminders. Draft create / edit / delete write audit rows, which BR-GEN-07 requires.
  - Stepping (`followShipment` → `orderStepsTo`) writes one audit row and one timeline row per intermediate status.
  - When the order is in a side state, the request is 409 before anything is written.
- **Status machines.** The order sequence matches CLAUDE.md. D1 adds `awaiting → pending_clearance` with `unlessFlag: FF_PAYMENT_INSTALMENTS`. D4 makes `ready` an entry state. D2 actors are `supplier.shipments.write` plus `admin.shipments.manage`, with no carrier; `system` is added on the shipment `deliver` row. Release goes only to the stored `on_hold_from_status`.
- **Authorization.**
  - Every M4 route uses `route()` with an `auth` mode, a spec-12 permission and a rate limit, and every staff route uses `auth: "staff"`. SORD-09 does its either-key check before the service, and SORD-08 applies its kind → key rule in the service.
  - Proposed endpoints answer 404 while their flag is off: AORD-09, AORD-12, ORD-14 and ASHP-06/07 (`shipmentExceptionsServed`).
  - Ownership goes through `order-access`; a cross-company request gets 404. A buyer's cart Draft is never shown to the supplier, either on reads or in `supplierOrdersWhere`.
  - Impersonation is refused in `route()` and again in `assertWritable` / `assertOrderWriteAllowed`.
  - UPL-05 for the five M4 purposes is decided only by `order-access/files.ts`: purpose ↔ `attached_type`, the file must be listed on the entity, and `delivery_evidence` is staff-only.
  - Write uploads must be the caller's own `ready` upload of exactly that purpose, attached with a conditional update.
- **D-decisions.**
  - D1: the payment record is created on accept and moves on confirmation.
  - D2: actors as above.
  - D3: derived signals only with FF_ORDER_EXCEPTION_RULES, and `delivery_issue` only with FF_DELIVERY_CONDITION_ALERTS (`admin-orders.ts:149-176`). Manual flags are limited to the five 06 §9 types.
  - D4: shipments are created only at Ready for Shipment, in `ready`; a second one is 409 `shipment_exists`.
  - D5: `orderBuyerIdentity` is used only by order surfaces, and no quotation module imports it.
  - D6: the cart Draft is one per buyer and supplier, with a retry on the unique-index race.
  - D7: SINQ-08 moves the inquiry and creates the Draft in one transaction.
  - D8: `order_events` holds the timeline, and parties read it through `party-timeline.ts`, which hides staff names and notes.
  - D9: BSHP-03 and `/buyer/shipments`.
  - D10: the added and proposed IDs.
  - D11: `SHIPPED_RELEASES` is M3 + M4, M5 is off, and the RFQ close is behind FF_RFQ_CLOSE_RULES through `applySideEffect`.
  - D12: every write applies the effective deadline, and only force status and the job pass `allowTimeEnded`.
- **Money.** All money is BigInt minor units with an ISO currency. Line totals are `quantity × unitPriceMinor`, totals are recomputed at submit, `fx_rate_to_usd` is a decimal, and the migrations have no float money columns. The client converts with `toMinor`.
- **Business rules and flags.**
  - The nine new proposed flags are registered off, and the staging `MUST_BE_OFF` list carries them plus `FF_RELEASE_M5_MONEY_SUPPORT`.
  - These proposed behaviours are gated: BR-NOT-19/22/23, BR-ORD-36 (notices in `trade-notify.ts:106-111`; flag raised only when on), B-88 `order_on_hold`, B-87, B-89, B-25 / B-90 (`supplierOrderWriteAllowed`), B-40 MOQ and PO / forwarder, and B-13.
  - BR-FIN-12 runs without a flag as the existing "implemented as proposed" B-28 precedent, so it is not new.
- **Crons.**
  - CRON-04/05 are pure functions of `at`. Each batch selects and locks with `FOR UPDATE SKIP LOCKED` inside one transaction.
  - Boundaries are inclusive (`≤ at`). CRON-05 excludes `has_open_dispute` and On Hold orders, and every row is re-checked under its lock.
  - Payments are locked after their orders.
  - A failure rolls back its batch and sends `system.job_failed` to Super Admins.
  - Both routes use `cronRoute` (Bearer secret; clock injection only in dev/test) and join `staging-cron.yml` in `PENDING_ROUTES` (B-83 noted).
- **Timezone pin.** `packages/db/src/index.ts` runs `SET TIME ZONE 'UTC'` in the pool's awaited `onConnect` for every client: app, seed and tests. `tests/api/db-session-timezone.api.test.ts` proves it locally. See N-1 for the pooled-connection caveat.
- **No fakes.**
  - There are no TODO, mock, fake or hardcoded rows in the shipped M4 paths.
  - Wireframe-only IDs appear only in two JSDoc comments.
  - The styleguide demos that carry sample companies are `notFound()` in production.
- **Tests.**
  - No test was deleted. No `.only`, `.fixme`, `test.fail`, retries or `expect.soft` was added, and nothing under `scripts/` changed.
  - Every flipped M2/M3 expectation traces to D11 (commit `9dd59b3`) and, in most specs, now also asserts that the target renders.
  - The `m2-discovery` and `wf-008` race fixes (`2f4e4cf`) keep the same invariant.
  - Every other `test.skip` is a REMOTE, width or once-only guard with a reason, except N-3.
- **Screens.** No ruled-out item is rendered: bank details, receipt, return / refund, AWB / labels, pick & pack, ship-by, 10 MB, CoO required, instalment rows, on-time chart, dispute or M5 links, Export CSV, buyer Report Delay, POD fields. The scope §1 spec items are present: WF-024 tiles, WF-025 columns and filters, WF-049 countdown, the WF-051 and WF-070 tabs, WF-095 condition + photo, WF-069 masking, WF-050 D5 contact. Each page has a guard plus a denied state, a skeleton, an error and an empty state.

## Findings

| # | Severity | File:line | What is wrong | How to reproduce |
|---|---|---|---|---|
| R-1 | should-fix | `apps/web/src/server/services/supplier-inquiries.ts:290` (DTO field `pastOrdersWithYou`, :317) | The supplier inquiry detail counts "past orders with you" with `tx.order.count({ where: { buyerCompanyId, supplierId } })`. With M4 live, that count includes the buyer's private cart Drafts (D6: buyer-only, ADR-010 item 9) and soft-deleted Drafts. So the supplier learns that a buyer has items in its cart for them, which nothing else shows the supplier. This is also a list filter that bypasses order-access, so it is the "second copy" ADR-010 item 9 forbids. It is the M3 query, now exposed by M4 data. | As a buyer, `POST /api/v1/buyer/orders` with a product of supplier S (the Draft is created). As an S member, `GET /api/v1/supplier/inquiries/{id}` for any inquiry from that buyer: `pastOrdersWithYou` has gone up by 1. Then `DELETE` the Draft: the count stays. Fix: `where: { AND: [supplierOrdersWhere(supplierId), { buyerCompanyId }] }`, and probably exclude `draft` altogether. |
| R-2 | should-fix | `apps/web/src/server/services/buyer-orders.ts:628-650` (`deleteDraft`), `order-state/actions.ts:305` (`cancelOrder` from `draft`); `packages/shared/src/status-machines.ts:181,191` (`converted_order` terminal) | BR-ORD-25 lets the buyer delete or cancel a Draft, and D7 makes a Convert-to-order Draft a buyer Draft. If the buyer deletes or cancels a converted Draft, the inquiry stays in the terminal `converted_order` status with no live order. The supplier cannot convert again (409), cannot quote, and is not told. Its inquiry page now points at an order it gets 404 on (deleted) or that is cancelled. No source or blocker covers this; neither BLOCKERS nor WORKFLOWS mentions it. | As supplier, `POST /api/v1/supplier/inquiries/{id}/convert-to-order` → 201 Draft ORD-x. As buyer, `DELETE /api/v1/buyer/orders/ORD-x` → 204. As supplier, `GET /api/v1/supplier/inquiries/{id}` → `status: converted_order`, `actions.convertToOrder: false`; `GET /api/v1/supplier/orders/ORD-x` → 404. Fix: log a blocker with a proposed default (e.g. refuse delete/cancel of a converted Draft, or reopen the inquiry behind an off flag) and notify the supplier, or at minimum record the behaviour in WORKFLOWS / KNOWN_ISSUES. |
| R-3 | should-fix | `apps/web/src/server/services/admin-orders.ts:140, 216, 938` vs `order-access/order.ts:59-61, 89-91` | Staff read rules disagree. order-access says staff with `admin.orders.view` read every live order: `staffCanReadOrder` and `staffOrdersWhere` have no cart-Draft exception. The AORD endpoints add `isBuyerCartDraft` → 404 (:140, :938) and restate it as raw SQL in the monitor CTE (`NOT (o.status = 'draft' AND o.inquiry_id IS NULL)`, :216). So the effective staff rule lives in admin-orders, and two copies (TS and SQL) must stay in step. Any other staff reader that uses order-access, such as ASHP, UPL-05 staff via or a future TKT-14 lookup, would see cart Drafts that AORD hides. Nothing leaks today, because cart Drafts have no files, shipments or messages, so this is not blocking. | `grep -n "isBuyerCartDraft\|inquiry_id IS NULL" apps/web/src/server/services/admin-orders.ts`; compare with `staffCanReadOrder` / `staffOrdersWhere`. Fix: decide the rule once in order-access (`staffCanReadOrder` excludes cart Drafts, `staffOrdersWhere` adds the same `OR`, and a `staffOrderScopeSql(o)` for the CTE), then have admin-orders call only those. |
| R-4 | should-fix | Supplier write gate in five copies: `order-state/actions.ts:55-64` (`assertSupplierWrite`), `supplier-orders.ts:109-113` (`assertSupplierWriteIn`), `shipments.ts:258-266` (`assertSupplierWriteOn`), `order-documents.ts:160-163` (`supplierWriteGate`, hold check separately at :90), `order-messages.ts:143-146` (inline). Caller builders: `staffCaller` in `admin-orders.ts:127` and `admin-shipments.ts:84`; supplier callers in `supplier-orders.ts:98`, `order-documents.ts:150`, `shipments.ts:119` | Leftover duplication after T4-16b. Every copy re-reads the supplier status and applies `?? "suspended"` and B-88 / B-25 / B-90 itself. They already differ: messages skip the hold check by design, and documents do it in another function. The next change to the suspended-supplier or hold rule (B-25 / B-88 / B-90 founder answers) has to be made five times. ADR-010 item 9 names one function, `supplierOrderWriteAllowed`, as the owner of this rule, but each call site still assembles its inputs. | `grep -n "supplierCompany.findUnique({ where: { id: .*supplierId }, select: { status: true } })" apps/web/src/server/services/*.ts apps/web/src/server/services/order-state/*.ts` → 5 hits. Fix: one `assertSupplierOrderWrite(t, caller, lockedOrder, action, { hold })` in order-access (or order-state), and one `orderCaller(ctx, kind, by, companyId, meta)`. |
| N-1 | nit | `packages/db/src/index.ts:26-48`; `apps/web/src/server/services/trade-state.ts:219` | The timezone pin is a session `SET TIME ZONE` run when a connection is opened. The comment itself notes the staging risk: through Neon's pooled `DATABASE_URL` (PgBouncer transaction mode), a session `SET` is not guaranteed to reach the server backend that runs later transactions. Correctness on staging therefore depends on Neon's default being UTC, and no test checks that. The deadline comparisons (`acceptance_deadline <= $at`, `auto_confirm_due_at <= $at`, `eta < today::date`) depend on it. | Read the two places. Fix (cheap): add `set_config('TimeZone', 'UTC', true)` to the transaction-local `set_config` in `runTradeTransaction`, so every job and order write is pinned per transaction whatever the pooler does. |
| N-2 | nit | `apps/web/src/server/services/order-jobs.ts:134-140` vs ADR-010 item 7 | ADR-010 item 7 says a batch that times out "is rolled back and skipped; the job continues". The code stops the run on the first `concurrent_update`, because the cursor of a rolled-back batch is unknown, and the file header says so. The behaviour is sound (the next run takes the rows, and D12 covers the gap), but the ADR text is out of date. | Read both. Fix: amend the ADR-010 item 7 wording in the T4-44 docs sync. |
| N-3 | nit | `e2e/supplier/wf-045-convert-to-order.spec.ts:26-28, 127, 155, 289` | `ORDERS_LIVE = defaultFlagValue("FF_RELEASE_M4_ORDERS", "test")` still gates `test.skip(!ORDERS_LIVE, …)` (two tests) and `toHaveCount(ORDERS_LIVE ? 1 : 0)`. After the T4-36 flip this never fires, but if the switch were reverted the two tests would skip silently instead of failing. The guard's own text says "re-checked in T4-39". | `grep -n ORDERS_LIVE e2e/supplier/wf-045-convert-to-order.spec.ts`. Fix: assert unconditionally (`toHaveCount(1)`, no skip). |
| N-4 | nit | `apps/web/src/components/buyer/orders/checkout/confirmation.tsx:4` | The buyer WF-023 screen imports `LoadFailure, PageSkeleton, useResource` from `@/components/supplier/states`, while the other buyer screens use `components/buyer/states.tsx`. The buyer app now depends on supplier-app components, which is the kind of duplication / layering drift that should sit in `@tenzen/ui` or a shared module. | `grep -n "supplier/states" apps/web/src/components/buyer -r`. |
| N-5 | nit | `apps/web/src/server/services/supplier-orders.ts:123-200` vs `order-views.ts:35-245, 525` | The supplier order DTO keeps its own copies of the order-views pieces: payment-term labels (`PAYMENT_TERM_LABELS` vs `PAYMENT_TERMS_LABELS`), `sourceOf` vs `orderSourceOf`, `shipmentRef` vs `shipmentRefOf`, and `iso` / `isoDay` / `money`. The `fxRateToUsd` formatting already differs: `toFixed(8)` trimmed for the supplier, `toFixed()` for the buyer. Both are valid decimal strings, but the same order gives two spellings. | Compare the named functions. Fix: build SORD-02 from `orderDetailCore` / the order-views pieces, as T4-16b did for shipments. |
| N-6 | nit | `e2e/supplier/wf-044-048-roles-tabs.spec.ts:~253`, `e2e/buyer/wf-019-inquiries.spec.ts:525-531`; `packages/shared/src/feature-flags.test.ts:150` | Two D11 rewrites assert only the `href` of the new order link and do not open it. In the supplier row case, the order-status text that was asserted before is no longer checked. The journeys click through, so coverage exists elsewhere. Also, the test title "registers three release switches, off everywhere until their milestone ships" is stale, though the assertion is exact. | Read the hunks in `9dd59b3`. |

## Tracked elsewhere (not re-reported)
- **B-28 / BR-FIN-12:** order totals are visible to every reader as "implemented as proposed; no flag" (pre-M4 precedent; founder).
- **B-83:** the staging schedule does not run from a non-default branch; CRON-04/05 run by `workflow_dispatch` (documented in `staging-cron.yml`).
- **T4-45:** remove `orders-auto-cancel orders-auto-confirm` from `PENDING_ROUTES` after the merge. **First M5 task:** remove `FF_RELEASE_M3_QUOTING` / `FF_RELEASE_M4_ORDERS` (D11).
- **CTO sign-off 5:** the payment row of an order cancelled after acceptance stays `awaiting` until M5.

## Missed by earlier reports
R-1 to R-4 and N-1 to N-6 are not in the QA notes or in the tracker's T4-16b / T4-35b fix lists.

REVIEW: BLOCKING=0 SHOULD_FIX=4
BLOCKING=0

## Fixes (T4-43)
Backend fix loop, 2 Dec 2026 (backend-engineer). Every test named here ran in this session (unit, full API suite on a throwaway DB, and the e2e specs listed in `qa.md`).

| # | Fix | Commit | Covered by |
|---|---|---|---|
| R-1 | `pastOrdersWithYou` counts through `supplierOrdersWhere` (no buyer cart Draft, no soft-deleted Draft; a supplier's own converted Draft counts). | `524b878` | `tests/api/supplier-inquiries.api.test.ts` "review M4 R-1: pastOrdersWithYou counts only orders the supplier may see…" |
| R-2 | Logged **B-94** (issue #23) with the proposed default; built behind the new off flag `FF_INQUIRY_REOPEN_ON_DRAFT_END` (`order-state/draft-end.ts`): deleting (ORD-04) or cancelling (ORD-07, AORD-08) a Convert-to-order Draft returns the inquiry to the status it had before the conversion (audit `inquiry.reopened`, system actor), notifies the supplier (`order.draft_ended_supplier`), and allows a new conversion. Proposed rule BR-INQ-18; the flag is registered the T4-08 way (PROPOSED_FLAGS, seed row, staging MUST_BE_OFF, count tests). | `06ea830` | `tests/api/inquiry-convert-order.api.test.ts` "a converted Draft that is deleted or cancelled (B-94)" (3 tests, flag off and on); `status-machines.test.ts` inquiry table; `feature-flags.test.ts`, `tests/api/db/seed.api.test.ts` counts |
| R-3 | CTO ruling: staff do not see buyer cart Drafts; converted Drafts stay visible. The rule lives in order-access only: `staffCanReadOrder` (and `orderReadVia`), the staff path of `shipmentReadVia`, `staffOrdersWhere`, and `staffOrderScopeSql` (its SQL form). `admin-orders.ts` drops `isBuyerCartDraft` and both SQL copies (monitor CTE, lifecycle counts). ADR-010 item 9 amendment (the order-access item; the brief said item 8, which is notifications). | `524b878` | `order-access/order.test.ts` (per-role reads, `staffOrdersWhere`, the SQL text); `tests/api/order-access.api.test.ts` "D6: a buyer's cart Draft is hidden…" (staff read, shipment path, staff list); `tests/api/admin-orders.api.test.ts` "unknown, malformed and buyer cart Draft ids are 404…" |
| R-4 | `order-state/gates.ts`: one `assertSupplierOrderWrite` (impersonation, B-88 hold gate, BR-SUP-04 / B-25 / B-90 with the supplier status read under the lock) and one `orderCaller`. The five gate copies and eight caller builders are gone (actions, supplier-orders, shipments, order-documents, order-messages; admin-orders, admin-shipments, buyer-orders, inquiry-conversion). Messages keep skipping the hold gate; documents keep their hold check in `addDocumentLocked`. | `229a8e6` | Unchanged behaviour: `tests/api/order-state.api.test.ts` "suspended supplier writes…", "held order: party writes → 409…"; `supplier-orders`, `shipments`, `order-messages-documents`, `order-document-locks` API suites (all green) |
| N-1 | Timezone pin: `runTradeTransaction` sets `TimeZone` with `set_config(…, true)`; direct connections use `-c TimeZone=UTC` startup options; pooled connections keep the `SET` (PgBouncer tracks `TimeZone` per client). See security L-6. | `123ffe5` | `tests/api/db-session-timezone.api.test.ts` (existing tests green, plus "RESET ALL keeps UTC and 5 s" and "a trade transaction pins UTC… on a session in another zone") |
| N-2 | ADR-010 item 7 wording: a timed-out batch ends the run; the next run picks its rows up (the brief said item 6; the text is in item 7). | `e245f0d` | Docs only |
