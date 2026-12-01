# M3 Security review: Quoting

Branch `m3-quoting`, scope `git diff develop...HEAD` (326 files; 246 under `apps/` / `packages/`). Reviewer: security (read-only on code). Saved as `docs/reviews/M3/security.md`.

**Method.**
- I read every new or changed `/api/v1` route (INQ, SINQ, RFQ, SRFQ, SQT, BQT, ATRD), the cron routes (CRON-02/03), the route and cron wrappers, idempotency, `trade-access/*`, `trade-state.ts`, the UPL-05 path in `uploads.ts` and `packages/shared/src/uploads.ts`, the buyer, supplier and admin trade services, the notification registry, the M3 Zod schemas and the M3 migrations.
- I ran the existing API suites against a throwaway database (`scripts/with-db.mjs`): `uploads-trade-access`, `trade-access-rfq`, `trade-state`, `buyer-quotations`, `admin-trade` and `supplier-inquiries`. Result: **6 files, 109 tests passed**.
- I wrote a throwaway probe (scratchpad only, not committed) that calls the real route handlers. It reproduces M-1, L-1, L-3 and L-4 below.
- I ran `pnpm audit`.
- I did not run Playwright. `e2e/security/m3-permission-matrix.spec.ts` exists, and the QA gate covers it.
- I read no `.env*` file and printed no secret.

## Verified secure (no finding)
- **One read predicate module (ADR-009 item 1).** `trade-access/{rfq,inquiry,quotation}.ts` decide every RFQ, inquiry, message and quotation read. Lists use the SQL forms (`rfqVisibleWhere`, `supplierInquiryScopeSql`, `visibleInquiryMessageSql`, `buyerQuotationsWhere`), and single rows use `canReadRfq`, `canReadInquiry`, `inquiryMessageReadVia` and `canReadQuotation`. SRFQ-02 answers 404 unless the read is granted through the `supplier` arm, so a buyer-side membership cannot open the supplier view. Exception: the SQT-02 inquiry branch (L-4).
- **RFQ visibility.**
  - Draft, soft-deleted and held RFQs are never visible to suppliers.
  - `exporters_only` requires `verified_exporter` or `audited`. `invited` requires an `rfq_invites` row.
  - Once an RFQ is closed, only a supplier with a non-draft head quotation keeps access.
  - The same rule feeds `suppliersSeeingRfqWhere` for the `rfq.matching` recipients. RFQ_QUOTABLE is re-checked under the lock at SQT-05 and SQT-07.
- **BR-RFQ-13 on the RFQ surfaces.** SRFQ-01/02 and the SQT-01/03 `buyer` block read only `country`, `businessType` and `createdAt`. RFQ notifications (`rfq.matching`, expired, cancelled, removed) carry the RFQ ID and title only. In the quotation thread (FF_RFQ_MESSAGES), buyer senders are shown as "Buyer". M-1 covers the gaps.
- **BR-INQ-09 internal notes.**
  - They are filtered in SQL for the buyer (`is_internal = false`) and for staff (`visibleInquiryMessageSql("staff")`, admin-trade `:486`, `:636`). This covers list previews, unread counts, INQ-03 files and INQ-08 (convert to RFQ copies only the first buyer-side message).
  - UPL-05 serves an internal-note file only to `supplier.inquiries.view` of the inquiry's supplier.
  - An internal note writes no status change, no `last_message_at`, no D-09 hit and no notification. Its audit row holds the message ID and attachment count only, never the body.
  - Staff trade notes (`trade_notes`) and flag hits are read only by admin services.
- **UPL-05 (ADR-009).**
  - `ATTACHED_PURPOSES` binds the purpose to `attached_type`. The file ID must appear in the entity's `attachment_file_ids` (or in one of the quotation's snapshots).
  - A purpose with a view key reaches the company path only while the caller holds that key.
  - Every failure is 404. The 302 carries `Cache-Control: private, no-store` and `Referrer-Policy: no-referrer`.
  - The audit row records `via` and `attachedType`.
  - Attach-time checks (owner = caller, purpose, `ready`, not attached) run in a conditional `updateMany` with a count check (`rfqs.ts:288-296`, `supplier-quotations.ts:226-261`, `inquiry-threads.ts`).
  - `uploads-trade-access.api.test.ts` covers R1–H1 and passed.
- **Accept → order (ADR-008).**
  - BQT-06 is `idempotency: "required"`. `runTradeTransaction` sets `lock_timeout = 5s` and `statement_timeout = 10s` as transaction-local values and maps 55P03, 57014 and P2028 to 409 `concurrent_update`.
  - Locks are taken in one order: RFQ, then quotations by ascending ID in one statement, then the inquiry. `TradeLocks.plan` enforces the order. Siblings are read after the RFQ lock.
  - Ownership is re-checked under the lock (`assertLockedOwn`), and every update is status-guarded.
  - The order total is `quantity × unit_price_minor + freight_minor` in BigInt and must equal `quotations.total_minor`, or the transaction throws and rolls back. The FX rate is read before anything is written.
  - The parallel-accept test (one 200, one 409, one order) passed.
- **Money input.** Amounts are integer minor units (`z.number().int().safe()` or bigint). The server always computes the total (`computeTotal`), and no client total is accepted. Exceptions: L-2.
- **Wrapper controls on every new route.** Every M3 route goes through `route()` (cron through `cronRoute`):
  - an Origin check on POST, PATCH, PUT and DELETE
  - staff 2FA and the 30-minute idle timeout
  - impersonation POSTs refused with 403 `impersonation_read_only` before any handler or lock
  - the `write` rate class by default on writes
  - shared Zod schemas (`schemas/m3.ts`, strict objects, capped arrays, UUID and public-ID formats)
  - ATRD routes require `auth: "staff"` plus `admin.trade.view`, `admin.trade.flag` or `admin.trade.manage`. Hold routes are flag-gated (404 while off).
  - Admin pages check `adminPageAccess` and load data through the API.
- **Cron (CRON-02/03).** A Bearer `CRON_SECRET` is compared in constant time over SHA-256 digests. `now` is honoured only when `APP_ENV` is `development` or `test`. Jobs use `FOR UPDATE SKIP LOCKED`, are bounded per batch and per run, and are idempotent through the status guards.
- **Injection.** No `$queryRawUnsafe` or `$executeRawUnsafe` anywhere.
  - Every `Prisma.raw` takes a fixed identifier: alias helpers strip `"`, and `CASE_COLUMN[rec.kind]` comes from a fixed map.
  - Search uses `likePattern`, which escapes `\ % _`, and the pattern is passed as a bound parameter. Sorts come from fixed maps, `readOffset` is capped, and `assignee` is a UUID or an enum.
- **XSS.** The RFQ description is sanitised on write (`sanitizeRichText`) and again on render (`sanitiseRichTextHtml`). Message bodies render as text.
- **Logging.** The M3 diff adds no `console.*` calls. Notification and audit payloads carry no signed URLs.
- **Saved replies and quotation templates** are scoped by `supplierId` in every read, update and delete. SINQ-06 assignees must be active members of the caller's company. ATRD assignees must be active staff whose role grants `admin.trade.view`.

## Earlier findings
- **M1 L-3 / M2 L-3 (company path to private uploads):** **closed** for `rfq_attachment`, `quotation_attachment` and `inquiry_attachment` (ADR-009 item 3). I verified the view-key filter in `companyBlockedPurposes` and that tests R1–H1 pass. It stays **open** for purposes without a view key (order, shipment, dispute, verification and others), as `docs/SECURITY_AUDIT.md` records.
- **M2 M-1 (XLSX):** the extension is now bound to the sniffed type (`EXTENSIONS_BY_TYPE`). M3 does not change this.
- **M1 L-1, L-4, L-5, L-6a** and **M2 L-6/L-7 (B-67)** are unchanged and still tracked. M3 adds nothing that worsens them, but trade notices add more outbound mail per buyer action (see L-7, B-67).
- **`docs/SECURITY_AUDIT.md`** lists M0 and M1 only. Add the M2 row and this M3 row when syncing.

## Findings
| ID | Severity | File:line | Issue | Reproduction | Fix |
|---|---|---|---|---|---|
| M-1 | MEDIUM | `apps/web/src/server/services/supplier-quotations.ts:850, :959, :982-1028` (`decidedBy`, `revisionRequest.requestedBy` → `actorRef`); `apps/web/src/server/services/buyer-quotations.ts:416-418, :464-466`; `apps/web/src/server/notify/registry.ts:265-299` | **The buyer's identity reaches the supplier on RFQ quotations (BR-RFQ-13 and the SQT-03 contract).** The contract says the supplier never sees "the company name, user names, email, phone, address or website, also after the supplier has quoted". Two places break it:<br>(a) SQT-03 (and the shared `quotationVersionView`) returns `decision.decidedBy` and `revisionRequest.requestedBy` as `{ id: <buyer user UUID>, name: <buyer user's full name> }`.<br>(b) The BQT-04/05 notifications `quotation.revision_requested` and `quotation.rejected` put `Buyer: "<buyer company name>"` in the in-app body and the e-mail, sent to every supplier member who holds `supplier.quotations.view`.<br>The supplier can then find and contact the buyer off-platform (disintermediation), which the anonymity rule exists to prevent. A supplier that was rejected or not chosen learns who the buyer is. | Verified in this session against the real handlers:<br>1. Buyer owner `POST /api/v1/buyer/quotations/QT-1048/reject {"reason":"too expensive"}` → 200.<br>2. Supplier `GET /api/v1/supplier/quotations/QT-1048` → `decision.decidedBy = {"id":"a93331a2-…","name":"Buyer own-qkdydu","kind":"user"}`, while `buyer` shows `rfq_summary` only.<br>3. The supplier's `notifications` row has body `Buyer: "Buyer ztmdbdcwhdej GmbH (fictional)"\nReason: "too expensive"`.<br>Revision requests behave the same way (same `actorRef` and template). | For RFQ quotations (`rfqId` set), make `actorRef` return `{ kind: "buyer", name: "Buyer" }` (or null) in the supplier DTO: either branch on the source in `quotationVersionView`, or strip the field in `getSupplierQuotation`. In the three supplier templates, omit the `Buyer` line or use the RFQ ID and title when `source.kind === "rfq"`. Keep the name for inquiry quotations, where the buyer is already known. `quotation.accepted` and `order.created_supplier` can keep the company name once an order exists (D2), but record that as an explicit contract note. Add API assertions: SQT-03 after BQT-04/05 has no buyer user ID or name, and the supplier notification has no buyer name. |
| L-1 | LOW | `apps/web/src/server/http/route.ts:249-256`; `apps/web/src/server/http/idempotency.ts:55` | **The idempotency scope ignores the path.** The key is `(user, operationId, key)`, and the hash covers only the body. BQT-06 has an empty body, so reusing a key on another quotation replays the first accept: **200 + `Idempotent-Replayed: true` with the first quotation's order**, while the second quotation stays `submitted`. The same applies to every keyed action with an empty or identical body (publish, submit, messages). The stored body is also replayed for 24 h after the caller loses access. The UI makes one key per attempt, so only a buggy or hostile client triggers this. | Verified: accept QT-1049 with key K → 200. Accept QT-1050 with key K → 200, replayed, `order.quotationId = "QT-1049"`; QT-1050 status `submitted`. | Include the request path (or the resolved resource ID) in `requestHash`, or in the key tuple, so a different target returns 409 `idempotency_key_reused`. Optionally re-run the route's `permission` / `ownership` check before a replay. |
| L-2 | LOW | `packages/shared/src/schemas/m3.ts:140-145`; `apps/web/src/server/services/supplier-quotations.ts:151-153, :186-205, :855`; `buyer-quotations.ts:183` | **Money edge cases.**<br>(a) `freight.amountMinor` may be negative or larger than the subtotal (only the unit price is checked), so a quotation total can be below the subtotal or ≤ 0. This needs FF_QUOTATION_TEMPLATES, which is off.<br>(b) There is no upper bound on `quantity × unitPrice`. Above 2^63 the insert fails with a 500 instead of a 422. Above 2^53, DTOs (`Number(m)`) show a total different from the stored one and from the order total. | Verified (b): a quotation with quantity 99,999,999 × 100,000,001 is stored as `9999999999999999`, and BQT-02 returns `"amountMinor":10000000000000000`. | Reject `freight.amountMinor < 0` with a 422. Cap the computed total (for example ≤ 2^53−1, or a business cap) with a 422 in `mergeTerms` / `assertComplete`. Serialise money as a string, or keep it within the safe-integer range. |
| L-3 | LOW | `packages/db/prisma/schema.prisma:1533`; `packages/db/prisma/migrations/20261201000000_m3_quoting/migration.sql` | **"One order per quotation" has no database constraint.** It depends only on the lock and the status-guarded update. They are correct today, and I found no bypass. A future path (an M4 order created from a quotation, a repair script or a seed) could still insert a second order. | `orders.quotation_id` has `@@index` only. | Add a partial unique index `orders (quotation_id) WHERE quotation_id IS NOT NULL`, and map P2002 to 409. |
| L-4 | LOW | `apps/web/src/server/services/supplier-quotations.ts:480-484` (SQT-02 inquiry branch), `:627-631` (`assertSourceQuotable`) | **A supplier can quote on a held inquiry it may not read (FF_TRADE_HOLD, B-70).** The SQT-02 inquiry lookup is a local copy of the party rule (`supplierId` and `deletedAt` only). It skips `heldAt` and does not go through `supplierCanReadInquiry` (ADR-009 item 1 treats a second copy as blocking). The 201 response shows the held inquiry's buyer company (`inquiryBuyer.companyName`). SQT-05 submits it, with the notice suppressed. The flag is off by default. Inquiry IDs are sequential, so a supplier can probe for its own held inquiries. | Verified with `heldAt` set: supplier `POST /api/v1/supplier/quotations {"inquiryId":"INQ-…"}` → **201**, `inquiryBuyer: {"companyName":"Buyer … GmbH (fictional)"}`. | Load the inquiry with `inquiryAccessSelect` and require `supplierCanReadInquiry` (404 otherwise). In `assertSourceQuotable`, also refuse `g.inquiry.heldAt`. Add a test. |
| L-5 | LOW | `pnpm-lock.yaml` (`cross-spawn` through eslint and typescript-eslint) | `pnpm audit` reports 1 **critical** advisory: GHSA-ghv9-86vm-4v8m, cross-spawn < 7.1.0, command injection on **Windows** batch spawning. The package is a dev and lint dependency only, not in the runtime bundle, and CI runs on Linux. The M3 diff does not change the lockfile, so the advisory is newly published against an existing pin. It will still fail a `pnpm audit --audit-level high` gate on the PR. | `pnpm audit` → `1 vulnerabilities found, Severity: 1 critical`. | Add `pnpm.overrides: { "cross-spawn": ">=7.1.0" }` (or update eslint), then re-run `pnpm audit`. |

## Notes (informational)
- Accept-time notices `quotation.accepted` and `order.created_supplier` name the buyer company to the awarded supplier. This is acceptable once an order exists, but the contract should say so (see M-1).
- `rfq.description` and the attachments can still carry buyer contact details typed by the buyer. ADR-009 accepts this for files. D-09 rules apply to messages only.
- An already issued signed URL stays valid for up to 5 minutes after access is revoked. ADR-009 item 5 accepts this.
- The rate-limit key is still the left-most `X-Forwarded-For`. This is safe on Vercel only (M2 note).

## Dependencies and pipeline
- `pnpm audit` (this session): 1 critical in dev tooling (L-5). The M3 diff makes no dependency changes.
- There is no JVM backend, so OWASP dependency-check does not apply.
- API suites run in this session against a throwaway database: 109/109 passed (6 files listed under Method).

SECURITY: CRITICAL=0 HIGH=0 MEDIUM=1 LOW=5
CRITICAL=0 HIGH=0
