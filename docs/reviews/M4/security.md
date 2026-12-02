# M4 Security review: Orders and fulfilment

Branch `m4-fulfilment` at `b3cfccc`, scope `git diff develop...HEAD` (348 files, 104 commits). Reviewer: security (read-only on product code). Saved as `docs/reviews/M4/security.md`.

**Method.**
- I read the route wrapper and cron wrapper, every new `/api/v1` route (ORD-01..14, BDASH-01, BSHP-01..03, CARR-01, SINQ-08, SINQ-13, SORD-01..12, SSHP-01..07, AORD-01..13, ASHP-01..07) and CRON-04/05, plus the services behind them:
  - `order-access/*`, `order-state/*`, `buyer-orders`, `supplier-orders`, `shipments`, `admin-orders`, `admin-shipments`
  - `order-documents`, `order-messages`, `order-uploads`, `order-views`, `order-jobs`, `inquiry-conversion`, `buyer-dashboard`
  - the UPL-05 changes in `uploads.ts`, `packages/shared/src/uploads.ts`, `images/renditions.ts`, `packages/db/src/index.ts`
  - the M4 schemas (`schemas/m4.ts`) and the four M4 migrations.
- Two read-only helper passes covered (a) the party side (buyer and supplier) and (b) the console, state machine and crons. I re-read every finding below in the code myself before including it.
- I ran the QA permission matrix `e2e/security/m4-permission-matrix.spec.ts` in a throwaway worktree, with `E2E_PORT=3187` and a throwaway database through `scripts/with-db.mjs` on the local cluster (54329). Result: **10/10 tests passed** (chromium-1280). The worktree was removed afterwards, and `with-db` dropped its database.
- I ran `pnpm audit`.
- The reproductions below are request sequences taken from the code paths. I did not run a separate probe this round.
- I read no `.env*` file and printed no secret.

## Verified secure (no finding)
- **Authorization on all 62 operations.** Every route goes through `route()` with `auth`, the documented permission key and a rate class. Services re-check the key per company (`can(..., { supplierCompanyId })`). SORD-08 re-checks the document kind against the key (`order-documents.ts:51-55, :187`).
  - Console routes are `auth: "staff"` with `admin.orders.*` or `admin.shipments.*`.
  - The proposed operations AORD-09, AORD-12 and ASHP-06/07 return 404 while their flags are off.
  - The matrix confirmed every actor × operation pair: guests 401; non-holders 403 `missing_permission` or `staff_only`; password-only staff `two_factor_required`.
- **Cross-company IDOR.** Every lookup by ID goes through order-access and returns 404 when the record belongs to another company, is soft-deleted, or is a buyer's cart Draft seen from the supplier side:
  - buyer `ownOrder` / `assertLockedOwn`
  - supplier `supplierOrderRow` / `requireKey`
  - shipments `shipmentReadVia`
  - messages `sideOrder`
  - documents through the order reader.

  Lists use the SQL `*Where` forms. Nested IDs are scoped too:
  - `shipToAddressId` to the buyer company
  - `lineId` to the order
  - the shipment re-checked under the order lock
  - upload IDs must be the caller's own, of that purpose, `ready` and unattached, and are attached by a conditional `updateMany` with a count check (`order-uploads.ts:47-94`).

  The matrix's cross-tenant cases (buyer A on buyer B; another supplier on S, including SINQ-08) all passed.
- **UPL-05 for the five order purposes** (ADR-009 item 3 as amended by T4-07; ADR-010 item 9 and its incident-evidence amendment):
  - `uploads.ts` hands every order purpose to `order-access/files.ts`. That module binds each purpose to its `attached_type`, and requires the file to be listed on the live entity (document row / `delivery_photo_file_id` / `attachment_file_ids` / shipment or incident evidence IDs).
  - Readers are those of the order. `delivery_evidence` is staff-only (`admin.shipments.view`) and has no company path (`view: {}`).
  - The company path needs the purpose's view key (`companyBlockedPurposes`).
  - All five purposes are in `AUDITED_DOWNLOAD_PURPOSES`.
  - Matrix: 302 for both parties and staff; delivery evidence for staff only; 404 for other companies.
- **Payment amount masking.** Payment amounts appear only in `orderPaymentDto` (`order-access/mask.ts`), used by the order detail, the supplier order DTO and the accept response. Lists, shipments, the dashboard, timeline metadata and notices carry `paymentStatus` only. Order totals and line prices are unmasked by design (B-28).
- **Impersonation is read-only.** `route.ts:181-187` refuses every POST/PUT/PATCH/DELETE during "view as", and M4 services also call `assertOrderWriteAllowed`. The M4 GETs write nothing. The matrix confirmed 403 `impersonation_read_only` on every M4 buyer and supplier write, with nothing changed. The ORD-12 zip writes no audit row: see M-2.
- **Cron routes (CRON-04/05).**
  - Auth is unchanged from M3: Bearer `CRON_SECRET`, compared with `timingSafeEqual` over SHA-256 digests. The `now` override applies only when `APP_ENV` is development or test.
  - Jobs select and lock in one statement with `FOR UPDATE SKIP LOCKED` (`order-state/locks.ts`), are bounded per batch and per run, and re-check each row under its lock.
  - Auto-cancel racing a supplier accept: the accept waits for the lock, then fails the effective-deadline check with 409, or the cron skips the row.
  - Auto-confirm racing a buyer confirm: guarded by `delivery_confirmed_at IS NULL` with a count check.
  - The matrix confirmed 401 for every session and for a wrong secret.
- **Idempotency and races.**
  - Accept and shipment creation require an `Idempotency-Key`, which is bound to method, path and user (M3 L-1 fix).
  - Every order, shipment and payment move is a status-guarded `updateMany` with a count check (`order-state/moves.ts`).
  - Unique indexes back the invariants: `payments_one_per_order_uq`, `shipments_one_per_order_uq`, `orders_one_live_per_inquiry_uq`, `orders_one_draft_per_supplier_uq`.
  - Every path uses one lock order (`TradeLocks.plan`), and transactions set `lock_timeout` 5 s and `statement_timeout` 10 s as transaction-local values.
- **Uploads.** Type and size are enforced at UPL-01/02 per purpose (`PURPOSE_RULES`; documents 20 MB, images 10 MB; `order_message_attachment` PDF/JPG/XLSX per BR-FILE-03), and the sniffed type and extension binding is unchanged. Only a `ready` file of the exact purpose can be attached.
- **Zip (ORD-12): zip-slip safe.**
  - Entry names are `<kind>-<n>-<name>`, where `kind` is an enum and `entryName` (`order-documents.ts:264-268`) strips `/ \ : * ? " < > |`, control characters and leading dots, and caps the length.
  - The archive name is built from the validated public ID.
  - The archive holds only that order's own documents. For size and DoS, see M-1.
- **Image renditions (`?w=`).**
  - `publicFileQuerySchema` accepts only `320|640|1200`, so no arbitrary resize is possible.
  - The rendition is read only after the same `findPublicFile` visibility decision, so `w` never reaches a file that is 404 without it.
  - Renditions exist only for public image purposes (`hasRenditions` requires `visibility = public`), so no private file gets one.
  - Keys are derived on the server and never exposed. Sharp runs with `limitInputPixels` and `animated: false`, at upload time, not per request.
  - The `public-file` per-IP rate class applies.
- **"Request order" flows.**
  - Prices come from the server catalog (`catalogUnitPrice` / `priceLine`), and no client total is accepted.
  - Non-public products, another supplier's products, suspended suppliers and currency mismatches are refused, and all of it is re-checked at submit.
  - Reorder works only on the caller's own order.
  - SINQ-08 (convert inquiry to order) accepts only the caller's own live products and inquiries, with a price of at least 1 minor unit.
- **XSS.**
  - The M4 UI has no `dangerouslySetInnerHTML`. Messages, notes and reasons render as React text, and e-mail templates escape every value.
  - **Tracking links:** `trackingUrlOf` (`order-views.ts:217-226`) inserts `encodeURIComponent(trackingNumber)` into the carrier template and returns the result only if it parses as http(s). Carrier templates are reference data: the DB check `carriers_ck` requires `^https://` and the `{tracking}` placeholder, and CARR-01 is read-only. A tracking number cannot change the host or the scheme, so neither an open redirect nor `javascript:` is possible. A free-text carrier gives no link.
- **Injection.** M4 adds no `$queryRawUnsafe` and no `Prisma.raw` with input. Search uses the escaped `like()`, sorts come from fixed maps, and offsets are capped.
- **Money.** Amounts are BigInt minor units. Draft totals are computed on the server from the lines, and the payment amount comes from `order.totalMinor`. The server clock sets `deliveredAt` and `autoConfirmDueAt`, so a client-supplied `deliveredAt` cannot shorten the 7-day auto-confirm.
- **Secrets.** I grepped the diff for secret-like literals and found none. The DB pool error handler logs `e.message` only, never the connection string. `staging-cron.yml` keeps its secrets step-scoped.

## Earlier findings
- **M1 L-3 / M2 L-3 (company path to private uploads):** now **closed for the five M4 order purposes** (view keys plus the order-access entity path, verified above and by the matrix). It stays open for dispute evidence, finance, verification, certification, KB and CSV import (M5 purposes), as `docs/SECURITY_AUDIT.md` records.
- **M3 L-1..L-5:** fixed in M3. M4 builds on them: the idempotency target binding and the one-live-order index both hold here.
- **M2 L-6/L-7 (B-67):** unchanged. M4 reminders add a related vector (L-2).

## Findings
| ID | Severity | File:line | Issue | Reproduction | Fix |
|---|---|---|---|---|---|
| M-1 | MEDIUM | `apps/web/src/server/services/order-documents.ts:327-346` (`buyerOrderDocumentArchive`), `:271-319` (`buildZip`); `apps/web/src/app/api/v1/buyer/orders/[orderId]/documents/archive/route.ts:22` | **ORD-12 zip has no size, count or memory bound, and uses the generous `read` rate class.**<br>- The archive reads every live document of the order and its shipments into memory, including all superseded versions (each up to 20 MB).<br>- It then deflates them synchronously (`deflateRawSync`, which blocks the event loop) and concatenates them into one Buffer.<br>- Nothing caps the number of documents per order. The supplier controls the version count (each SORD-08/SSHP-07 upload adds a version).<br>- There is no zip64, so an archive over 4 GiB or over 65,535 entries is silently corrupt.<br>- Any buyer member with `buyer.orders.view` (Viewer included) can call it 300 times a minute. Each call re-reads every blob from storage, so the cost multiplies on both memory and egress. | 1. As supplier S, upload about 40 `order_document` versions of 20 MB (`POST /supplier/orders/ORD-…/documents` with `kind:"other"`, same label). That stays within the `upload` class of 30/min across two minutes.<br>2. As any buyer member, loop `GET /api/v1/buyer/orders/ORD-…/documents/archive`. Each request holds about 800 MB plus the deflate output in memory and blocks the event loop while it compresses: out of memory on a serverless function, and storage egress of about 240 GB a minute at the rate cap. | Stream the zip (store, don't deflate already-compressed PDF/JPG), or cap the total: for example current versions only, at most 50 entries and 200 MB, otherwise 409 `too_large`. Move the route to the `export` rate class (5/min). Add a per-order document cap, or keep only current versions in the archive. |
| M-2 | MEDIUM | `apps/web/src/server/services/order-documents.ts:327-346`; compare `apps/web/src/server/services/uploads.ts:558-566` and `docs/ROLES_AND_PERMISSIONS.md` "M4 purposes" ("every read is audited") | **The ORD-12 zip reads private `order_document` / `shipment_document` files with no audit row.** UPL-05 writes an audit row (with `via` and the impersonation actor) for every single download of these purposes (ADR-009 item 6). The zip hands over the same bytes in bulk with no audit at all. That includes support staff during "view as" (a GET, so impersonation allows it), which breaks the "impersonation is always audit-logged" rule for these reads. | Support starts "view as" a buyer owner, then `GET /api/v1/buyer/orders/ORD-…/documents/archive` → 200 with every document. `audit_logs` gets no `file.downloaded` (or any other) row for those files. The same request through UPL-05 one file at a time writes one row per file. | Write one audit row per archive, naming the order, the document and file IDs, and `via` (use `requestActor` so the staff member is recorded during impersonation). Alternatively, write one `file.downloaded` row per file in a single `createMany`. Add an API test. |
| L-1 | LOW | `apps/web/src/server/services/order-state/actions.ts:665-667` (hold), `:686-689` (release), `:744-746` (force status), `:803-805` (extend deadline); `apps/web/src/server/notify/registry.ts:826-846` | **Staff-only reasons reach buyers and suppliers in notices.** ADR-010 item 5 and `order-access/party-timeline.ts:66-73` keep the hold, release and force reasons staff-only. But these actions pass `reason` to `order.status_changed_buyer` / `_supplier`, which print `Reason: …` in-app and by e-mail. This is latent: those notices are sent only with `FF_NOTIFY_ORDER_EVENTS` on (B-92, proposed, off on staging). | With `FF_NOTIFY_ORDER_EVENTS` on, Operations calls `POST /api/v1/admin/orders/ORD-…/hold {"reason":"KYC review – suspected fraud"}`. Supplier members see the reason in `GET /api/v1/notifications` and in the e-mail outbox. | Pass `reason: null` for hold, release, force status and extend deadline (keep it for reject and cancel, where the party gave the reason or the parties are meant to see it). Add a registry or API test before the flag is turned on. |
| L-2 | LOW | `apps/web/src/server/services/shipments.ts:819` (BSHP-02 remind supplier); `apps/web/src/server/services/supplier-orders.ts:696` (SORD-10 remind buyer); `apps/web/src/server/services/admin-shipments.ts` (ASHP-03 nudge) | **Reminders have no per-order cooldown while `FF_REMINDER_LIMITS` is off.** Each call sends in-app notices and e-mails to every counterpart member holding the key. The only bound is the `write` class (60 per minute per user), so a party can send about 60 e-mails a minute to every member of the other company. This is already tracked as B-89 (founder), with BR-NOT-22 proposed. When the flag is on, the check is race-safe (the order row is locked `FOR UPDATE` before the last reminder is read). | A buyer manager loops `POST /api/v1/buyer/shipments/SHP-…/remind-supplier` on a Missing Tracking shipment: 60 calls a minute return 200, and each queues one e-mail per supplier member with `supplier.shipments.write`. | Resolve B-89. Until then, keep a technical floor that does not depend on the flag (for example one reminder per order per side per hour), or give the three routes a dedicated low rate class. |
| L-3 | LOW | `apps/web/src/server/services/order-state/actions.ts:700-748` (`forceOrderStatus`); `packages/shared/src/status-machines.ts:158-161` (`assertForcedOrderStatus`) | **Force status can set `payment_cleared` / `completed` with no payment, Finance or dispute check.** `admin.orders.intervene` (Operations) can move any order to any status except `on_hold`, by design (WORKFLOWS "Any → Force status"). The payment row is deliberately left untouched. Nothing is paid out in M4. But if an M5 settlement or clearance path trusts `orders.status`, Operations could bypass Finance (`admin.finance.clear`), and BR-DSP-02 ("an open dispute holds clearance") would no longer hold. | Operations: `POST /api/v1/admin/orders/ORD-…/force-status {"toStatus":"payment_cleared","reason":"x"}` on an unaccepted order → 200. The order shows Payment Cleared while its payment row is `awaiting` or missing. | Before M5: refuse `payment_cleared` and `completed` targets unless the payment row is `cleared` (or require `admin.finance.clear` for them), and refuse them while a dispute is open. M5 settlement must read the payment row, never `orders.status`. |
| L-4 | LOW | `apps/web/src/server/services/order-state/actions.ts:716` | **Force status returns 500 on a unique-index clash.** The status update does not map P2002. Forcing a cancelled inquiry order back to a live status while another live order exists for that inquiry (`orders_one_live_per_inquiry_uq`), or forcing an order to `draft` while a cart Draft exists for the pair (`orders_one_draft_per_supplier_uq`), throws an unmapped error. The transaction rolls back, so this is an error-handling gap, not an integrity bypass. | Operations: `POST …/force-status {"toStatus":"pending_supplier_acceptance"}` on a cancelled order from INQ-X while another live order from INQ-X exists → 500 `INTERNAL_ERROR`. | Catch P2002 in `forceOrderStatus` and answer 409 `invalid_state_transition` (or `concurrent_update`). Also add `40P01` (deadlock) to the lock-error codes in `trade-state.ts:163`, as a defensive measure. |
| L-5 | LOW | `apps/web/src/server/services/buyer-orders.ts:387-389`, `:435`; `packages/shared/src/schemas/m4.ts:205`; `packages/db/prisma/schema.prisma:1702` (`order_items.quantity Int`) | **The summed quantity in ORD-01 is not re-checked.** Each line is capped at 100,000,000, but repeated `productId`s in one request are added up, and so is a new quantity added to an existing cart line. The sum is never re-validated, and once it exceeds 2^31−1 the insert fails with a 500. A related case: SINQ-08 (convert to order) has no upper bound on `unitPrice.amountMinor`, so `quantity × unitPrice` can exceed the safe-integer or bigint range (compare M3 L-2's `MONEY_MINOR_MAX`). | `POST /api/v1/buyer/orders {"supplierId":"SUP-…","lines":[50 × {"productId":"PRD-…","quantity":100000000}]}` → 500. | Re-check the summed quantity against the schema maximum (422 `too_big`). Apply `MONEY_MINOR_MAX` to SINQ-08 unit prices and computed line totals. |
| L-6 | LOW | `packages/db/src/index.ts` (`sessionPool`, `create`, `createDbWithTimeout`) | **The UTC pin and the `statement_timeout` backstop are session-level `SET`s run in `onConnect`.** This is correct on a direct connection. Through Neon's pooled endpoint (PgBouncer, transaction mode), a client's later transactions can run on other server connections, so neither setting is guaranteed. The UTC pin is harmless there, because Neon's default is already UTC. The 5 s app-wide `statement_timeout` backstop is not guaranteed; the trade and cron transactions are not affected, because they set their limits transaction-locally. The pool also has no `connectionTimeoutMillis`, so a request waits indefinitely when the pool is exhausted. M4 also fixed a real race here (the old fire-and-forget `on("connect")`). | Code reading. On a pooled `DATABASE_URL`, `SHOW statement_timeout` in a later transaction can return the server default. | Set `statement_timeout` (and `TimeZone`) as role or database defaults (`ALTER ROLE … SET`), or pass them as `options` on the unpooled endpoint. Add `connectionTimeoutMillis` (for example 5 s) to the pool. |

## Notes (informational)
- **Ordering from yourself.** A user holding both a buyer and a supplier membership can order from their own supplier company (`addToDraft` does not check this). With `FF_SUPPLIER_REVIEWS` on, they could also review themselves. No approved rule forbids it, so this is for the product owner to decide.
- **MOQ.** MOQ is enforced only with `FF_DIRECT_ORDER_MOQ_CHECK` (B-40). With the flag off it is a `belowMoq` warning, as documented.
- **Mark-delivered reason.** The Operations reason given on mark-delivered (ASHP-05) is stored as the shipment event note and shown to both parties (`shipments.ts:372`), while the evidence files stay staff-only. ADR-010 does not say whether this is intended. Confirm, or hide it for `source = admin`.
- **Buyer identity.** Orders show the buyer to the supplier by design (CTO D5, `order-access/identity.ts`). For orders created from an RFQ, this ends BR-RFQ-13 anonymity once the order exists. That follows the M3 note that this is an M4 decision.
- **Carryover.** An issued signed URL stays valid for up to 5 minutes after access is revoked (ADR-009 item 5, unchanged). The rate-limit key is still the left-most `X-Forwarded-For`, which is safe on Vercel only.

## Dependencies and pipeline
- `pnpm audit` (this session): **No known vulnerabilities found.** M4 changes no dependency (the lockfile is unchanged; `packages/ui/package.json` adds an export path only).
- There is no JVM backend, so OWASP dependency-check does not apply.
- Permission matrix `e2e/security/m4-permission-matrix.spec.ts` (this session, throwaway worktree, `E2E_PORT=3187`, throwaway DB): 10 passed, 0 failed. The workers that print a check counter reported 471 and 697 checks.

SECURITY: CRITICAL=0 HIGH=0 MEDIUM=2 LOW=6
BLOCKING=0
