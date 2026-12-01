# M2 Discovery: scope (milestone start)

Owner: product-analyst. Written 30 Nov 2026 on `m2-discovery` (from `develop` @ `a3196e6`, M0 + M1 merged). Sources: `docs/spec/01`, `02 §8–10`, `03`, `04 §1–6, §13`, `05 §1`, `07`, `08 §A`, `09`, `10`, `11`, `12`, `13 Phase 2`; `docs/DECISIONS.md` (D-01…D-27, ADR-001…005); `docs/GOALS.md` M2; wireframes WF-001…013, 029, 030, 113, 129, 130; `packages/db/prisma/schema.prisma`; `packages/db/seed/`; `docs/reviews/M1/*`, `docs/KNOWN_ISSUES.md`.

This is a planning input, not a review report. It carries no `BLOCKING=` line, and `merge-milestone.sh` does not read it.

## 1. In-scope screens (18, all `in`, none deferred)
WIREFRAME_INVENTORY has **18** M2 rows: the 17 GOALS screens plus **WF-113**, which D-27 moved from M0 (results need the M2 search API). The inventory "Counts" line still said M2=17 / M0=24; it is corrected on this branch to M2=18 / M0=23. All 18 rows exist in `TRACEABILITY.md`; their link columns were filled on this branch. Status stays `todo` (WF-113 stays `in_progress` with its M0 evidence); qa/CTO set it after verification.

D-10 screens in M2: WF-010, WF-011, WF-013. They are built per wireframe behind `FF_COLLECTIONS`, `FF_FEATURED_SUPPLIERS_HUB` and `FF_SAVED_SEARCHES`, which default **on** in staging (already registered in `packages/shared/src/feature-flags.ts` `D10_FLAGS`).

| WF-ID | Screen | Route | Features | Primary roles | API IDs (in API_INVENTORY, all outlines in OpenAPI) | Missing / to add / to move |
|---|---|---|---|---|---|---|
| WF-001 | Homepage | `/` | F-DISC-01, F-SEO-01; F-DISC-18, F-DISC-19 (proposed) | public; signed-in variant | CATL-01, CAT-01, SRCH-01, FX-01, CFG-01, SAVE-01/02 | **INQ-01** for supplier "Send Inquiry" (move, §7 D1). RFQ band → `/rfq/new` is M3 (§7 D2) |
| WF-002 | Category landing | `/c/:category/:sub?` | F-DISC-02, F-SEO-01 | public | CAT-01, CAT-02, CATL-02 (facets), CATL-05 (`category` filter) | CAT-02 must return children with counts (contract note). "Post RFQ in …" is M3 (§7 D2) |
| WF-003 | Search, grid | `/search?q=&type=products&view=grid` | F-DISC-03, F-DISC-15 (strip), F-DISC-14 (Save This Search, D-10) | public | CATL-02, SRCH-01, FX-01, RECV-01, SAVE-01/02, SAVE-05 | CATL-02 contract: filters of 04 §2 + incoterm (WF-003), sorts, `page`/`pageSize`, facet counts. `type=suppliers` uses CATL-05 |
| WF-004 | Search, list | `/search?view=list` | F-DISC-04 | public | as WF-003 | "Buy Now" → "Request order" (D-01) is M4 (§7 D2) |
| WF-005 | Product card (component) | `ProductCard` | F-DISC-05; F-DISC-13 (Compare, off) | public | SAVE-01..03 (save heart) | Contact supplier / Message supplier need INQ-01 (§7 D1). Quick view = open PDP (WF-005 note) |
| WF-006 | Product detail | `/p/:slug-:id` | F-DISC-06, F-DISC-16, F-INQ-01, F-SEO-01; F-DISC-17, F-DISC-20 (proposed) | public; actions buyer:owner,manager | CATL-03, CATL-04, RECV-02, SAVE-01..03, FX-01, UPL-09 | **INQ-01** + UPL-01/02 (inquiry attachments) moved from M3 (§7 D1). UPL-09 must serve product documents (§5 C6) |
| WF-007 | PDP mobile sticky bar | `/p/:slug-:id` (<768 px) | F-DISC-07 | as WF-006 | as WF-006 | Sticky bar labels (§7 D3) |
| WF-008 | Supplier discovery | `/suppliers` | F-DISC-08, F-SEO-01 | public | CATL-05 (filters 04 §4, facets), SAVE-02/03 | INQ-01 for "Send Inquiry" (§7 D1) |
| WF-009 | Supplier profile | `/s/:slug-:id` | F-DISC-09, F-SEO-01; F-DISC-17 (Trust Score, off) | public; contact block buyers only | CATL-06, CATL-07, SAVE-02/03, UPL-09 | INQ-01 (§7 D1). UPL-09 must serve catalog/brochure documents (§5 C6). "Request Custom RFQ" is M3 |
| WF-010 | Featured collection (D-10) | `/collections/:slug` | F-DISC-10 | public | CATL-08 (proposed, FF_COLLECTIONS) | **CATL-10** list published collections ("More Collections", header "Collections" link), proposed FF_COLLECTIONS (or embed in CATL-08) |
| WF-011 | Trending & featured suppliers (D-10) | `/suppliers/featured` | F-DISC-11 | public | CATL-09 (proposed, FF_FEATURED_SUPPLIERS_HUB) | needs schema S3; "Trending by inquiries" is empty until M3 data exists |
| WF-012 | Saved products | `/buyer/saved?tab=products` (+ `tab=suppliers`, spec 03 §C, no WF) | F-DISC-12; F-DISC-13 (lists/compare/RFQ from saved, off) | buyer:owner,manager,viewer | SAVE-01..03 | SAVE-01 needs `itemType` + `itemIds` filters (heart state on cards) |
| WF-013 | Saved searches & filter sets (D-10) | `/buyer/saved?tab=searches` | F-DISC-14 | buyer:owner,manager,viewer | SAVE-04..07 (proposed, FF_SAVED_SEARCHES) | **CRON-09** `/api/cron/saved-search-alerts` (proposed, FF_SAVED_SEARCHES); schema S4 |
| WF-029 | Buyer settings | `/buyer/settings/{profile,company,addresses,security,notifications,region}` (+ team, §7 D5) | F-BUY-01 | buyer:owner (edit company/addresses/team), manager & viewer (view); every user (own profile/security/notifications) | ME-01, ME-03, BUY-01..06, BTEAM-01..05, AUTH-09..15, NPREF-01/02, TEAM-06/08/09 (invite accept, M1) | **BTEAM-06** resend buyer invitation (mirrors TEAM-07, BR-ACC-06). Schema S1, S2 |
| WF-030 | Help center + contact support + my tickets | `/help`, `/help/:article`, `/buyer/support` | F-BUY-02 | public (help); `support.tickets.own` (tickets) | HELP-01/02, RTKT-01..04, UPL-01/02 (ticket attachments) | RTKT-04 contract: behaviour on `Resolved` (→ Assigned, BR-TKT-05) and `Closed` (BR-TKT-18 flag). `/help` exists as an M0 DRAFT placeholder |
| WF-113 | Global search overlay results (D-27) | overlay → `/search?q=&type=` | F-SHELL-04, F-DISC-14 | public | SRCH-01, SAVE-05 (Save this search, D-10) | Overlay shell done in M0; results + "See all" + recent searches end to end in M2 |
| WF-129 | About Us | `/about` | F-CONT-01 | public | — (static DRAFT, D-19) | — |
| WF-130 | Contact Us | `/contact` | F-CONT-02; F-CONT-03 (off) | public | CONT-01 | **CONT-01 scope `in` contradicts B-35** (form handling proposed, off). §7 D4 |

**Spec-only routes in M2 (no WF-ID; built from shared patterns WF-117–128 and spec 10 states, not traced by `trace-check`):** `/buyer/recent` (F-DISC-15, 03 §C), `/buyer/saved?tab=suppliers` (03 §C), `/how-it-works`, `/trade-assurance`, `/sell` (F-CONT-04, DRAFT per B-35/D-19), `/legal/:doc` (F-CONT-05, M0 DRAFT pages), `/sitemap.xml` (F-SEO-01; `/robots.txt` exists from M0).

### API totals
- API_INVENTORY has **45** M2 rows (all `todo`, OpenAPI outlines): AUTH-12..15, ME-03, NPREF-01/02, CATL-01..09, SRCH-01, FX-01, SAVE-01..07, RECV-01/02, BUY-01..06, BTEAM-01..05, HELP-01/02, CONT-01, RTKT-01..04. Proposed among them: CATL-08, CATL-09, SAVE-04..07 (D-10 flags, on in staging). The gate counts `proposed` rows as in scope.
- M0/M1 APIs reused (already done): CAT-01, CAT-02, CFG-01, ME-01, AUTH-09..11, TEAM-06/08/09, UPL-01/02/05/09, NTF-01/02.
- **To add (3, plus 1 optional):** BTEAM-06 (in), CATL-10 (proposed, FF_COLLECTIONS), CRON-09 (proposed, FF_SAVED_SEARCHES); optional CATL-11 public view beacon (proposed, FF_DISCOVERY_PERSONALIZATION, only if trending-by-views is built).
- **To move M3 → M2 (CTO decision D1):** INQ-01 (send inquiry). F-INQ-01 is already an M2 feature in FEATURE_INVENTORY, and spec 13 Phase 2 ("a guest finds a product and sends an inquiry") puts it here.
- **Changes to done operations:** UPL-09 must also serve public product documents and supplier catalogs/brochures (§5 C6); no new ID.
- **Web routes, not API IDs:** `/sitemap.xml`, `/robots.txt`, page metadata and JSON-LD (rendered server-side from the same visibility predicate).

### Role and scope mismatches: API_INVENTORY vs ROLES_AND_PERMISSIONS (api-architect to fix; the spec 12 keys win)
| API | Inventory | Key and holders (ROLES_AND_PERMISSIONS) |
|---|---|---|
| SAVE-01..07, RECV-01/02 | `authenticated` | `account.saved.manage` = **buyer owner, manager, viewer** only (saved items and recently viewed live under `/buyer`, 03 §C). Supplier-only and staff users get 403 |
| BUY-04/05/06 (addresses) | buyer:owner,manager | `buyer.company.manage` = **owner only** (spec 12 "Company profile & team": Manager V). BR-ACC-14 |
| RTKT-01..04 | `authenticated` | `support.tickets.own` = buyer and supplier roles; staff accounts are not requesters |
| CONT-01 | scope `in` | B-35 / BR-ADM-06 are proposed with FF_CONTACT_FORM_TICKETS off: scope `proposed`, `x-feature-flag`, and the B-35 default creates a **Ticket** (channel Email, category Other); the inventory names a `ContactRequest` entity, the schema has `ContactMessage` |
| SAVE-02/03/05/06/07, RECV-02 | Audit `no` | BR-GEN-07 (approved) audits every write; the exemption is proposed (BR-GEN-23, B-65). Until the founder rules they write audit rows (same as NTF-03/04 under B-47) |

## 2. Business rules for M2
**Approved (enforce):**
- General: BR-GEN-01…19 (BR-GEN-04 currencies, BR-GEN-05 dates, BR-GEN-15 ID links, BR-GEN-16 English only, BR-GEN-17 FTS + pg_trgm + synonyms, BR-GEN-18 copyright year)
- Auth: BR-AUTH-03, 05, 06, 09, 13, **16** (guest auth modal resumes the action), 17
- Accounts: BR-ACC-01, 02, 03, 07, 09, **10** (supplier contact only to signed-in buyers per `contact_visibility`), 11, **14, 15** (new)
- Suppliers / verification (M1 carry-overs, §5): BR-SUP-01, BR-SUP-02, BR-VER-14, BR-VER-15
- Products: BR-PRD-02, BR-PRD-03 (live version shown while a revision is pending), BR-PRD-11 (featured)
- Categories: BR-CAT-01, BR-CAT-03; BR-CAT-06 off-behaviour (Hidden = not in public navigation, filters, mega menu)
- Files: BR-FILE-01, 02, 03 (ticket and inquiry attachments), 05, 06, **07** (company documents as badges; catalogs/brochures downloadable)
- Tickets (requester side): BR-TKT-01, 02 (SLA due dates set at creation), 05, 06, 08, 09, 10
- Notifications: BR-NOT-13 (ticket reply/status), 16, 17 (preference matrix), 18 (staging sandbox)
- Marketing / SEO: BR-MKT-01…05, **BR-MKT-06** (new)
- Admin / content: BR-ADM-07 (seed fiction), BR-ADM-10 (DRAFT contact, legal and About)
- Discovery (new): **BR-DISC-01** (FX-aware price filter), **BR-DISC-02** (own saved/recent rows; non-public items not returned), **BR-DISC-03** (recently viewed upsert), **BR-DISC-04** (unavailable product state), **BR-DISC-05** (one public-visibility predicate on every public surface)

**Proposed (built behind a flag that stays OFF, except D-10 flags, which are on in staging):**
| BR-ID | Flag | Blocker |
|---|---|---|
| BR-INQ-16 PDP "Request quotation" marker | FF_PDP_REQUEST_QUOTE | B-04 (existing) |
| BR-ADM-06 contact form → ticket | FF_CONTACT_FORM_TICKETS | B-35 (existing) |
| BR-ADM-08 supplier metric formulas | FF_SUPPLIER_METRICS (also hides the "Supplier response rate" sort and the "Response rate ≥ 90%" filter while off) | B-23 (existing) |
| BR-ORD-26 reviews/ratings display | FF_SUPPLIER_REVIEWS | B-23 (existing) |
| Trust score / sourcing insights (F-DISC-17) | FF_TRUST_SCORE, FF_SOURCING_INSIGHTS | B-23 (existing) |
| Saved lists, compare, RFQ from saved (F-DISC-13) | FF_SAVED_LISTS | B-38 (existing) |
| BR-ACC-06 invite expiry 7 d, resend (BTEAM-06) | — (as TEAM-07 in M1) | B-29 (existing) |
| BR-TKT-13 SLA calendar, default Medium, requester sees own tickets | — (approved behaviour BR-TKT-02 runs; calendar applied as M1 recorded) | B-30 (existing) |
| BR-AUTH-10/11/12 | FF_AUTH_POLICY | B-24 (existing) |
| **BR-DISC-09** personalised recommended categories, popular-search chips | **FF_DISCOVERY_PERSONALIZATION** | **B-60** |
| **BR-DISC-10** homepage testimonials | **FF_HOME_TESTIMONIALS** | **B-60** |
| **BR-DISC-11** "N orders on Tenzen" trust lines | **FF_PRODUCT_ORDER_COUNT** | **B-60** |
| **BR-DISC-12** product FAQ from Help Center | **FF_PRODUCT_FAQ** | **B-60** |
| **BR-DISC-13** direct URL of an unverified supplier's approved product | **FF_UNVERIFIED_PRODUCT_PAGE** | **B-61** |
| **BR-DISC-14** images on an unverified supplier's profile | **FF_UNVERIFIED_PROFILE_MEDIA** | **B-61** |
| **BR-FILE-09** public certificate downloads | **FF_PUBLIC_CERTIFICATE_DOWNLOAD** | **B-61** |
| **BR-DISC-15** collections curation (D-10) | FF_COLLECTIONS (on in staging) | **B-62** |
| **BR-DISC-16** featured and trending suppliers (D-10) | FF_FEATURED_SUPPLIERS_HUB (on in staging) | **B-62** |
| **BR-DISC-17** saved searches, filter sets, alerts (D-10) | FF_SAVED_SEARCHES (on in staging) | **B-62** |
| **BR-DISC-18** supplier type filter buckets | **FF_SUPPLIER_TYPE_BUCKETS** | **B-63** |
| **BR-DISC-19** guest recently viewed | **FF_GUEST_RECENTLY_VIEWED** | **B-63** |
| **BR-ACC-16** units preference | **FF_UNIT_PREFERENCE** | **B-64** |
| **BR-TKT-17** channel of customer-created tickets | — (settle before M5; §7 D6) | **B-64** |
| **BR-TKT-18** customer reopens a Closed ticket by replying within 30 days | **FF_TICKET_CUSTOMER_REOPEN** | **B-64** |
| **BR-GEN-23** no audit row for save/unsave, recent views, saved searches | — (approved BR-GEN-07 is the default: rows are written) | **B-65** |

B-55 (strictest-reading policy) is **not extended** in M2: every new proposed rule above either has an OFF flag whose off-behaviour uses only approved rules, or (BR-GEN-23) defaults to the approved rule. BR-TKT-17 is the one exception that needs a CTO ruling (§7 D6).

**Rejected (do not build):**
- **BR-DISC-06** (new): unverified suppliers or their products in discovery lists (WF-005 "Unverified supplier" card, WF-008 "Surma Light Engineering · Unverified" row). BR-VER-15 wins.
- **BR-DISC-07** (new): the contact details, founding year, DBID number and office map drawn in WF-001…013 footers, WF-030, WF-129 and WF-130 (`+880 1601-622105`, `tenzenbd@gmail.com`, Tejgaon address, "Founded 2021"). D-18 / D-19: labelled placeholders only.
- **BR-DISC-08** (new): "Shipping & Returns" PDP tab (WF-006) and return wording. D-06; spec 04 §3 tab is "Packaging & Shipping".
- Existing: BR-ORD-29 (Buy Now / Add to Cart, D-01), BR-PRD-13 (AI scoring).

**New flags** that backend must register in `packages/shared/src/feature-flags.ts` `PROPOSED_FLAGS` and in seed `FEATURE_FLAGS` (default off): FF_DISCOVERY_PERSONALIZATION, FF_HOME_TESTIMONIALS, FF_PRODUCT_ORDER_COUNT, FF_PRODUCT_FAQ, FF_UNVERIFIED_PRODUCT_PAGE, FF_UNVERIFIED_PROFILE_MEDIA, FF_PUBLIC_CERTIFICATE_DOWNLOAD, FF_SUPPLIER_TYPE_BUCKETS, FF_GUEST_RECENTLY_VIEWED, FF_UNIT_PREFERENCE, FF_TICKET_CUSTOMER_REOPEN.

**Whole-workflow blockers: none.** Every M2 goal workflow (browse → search/filter/sort/paginate in grid and list → product → supplier → save → recently viewed → buyer settings → help/tickets → About/Contact) runs on approved rules with every proposed flag off. With D1 accepted, the spec 13 Phase 2 exit (guest finds a product and sends an inquiry) also runs.

## 3. Wireframe vs ruling / spec conflicts (ruling wins; spec beats wireframe-only content)
| WF | Wireframe shows | Ruling / source | Build |
|---|---|---|---|
| WF-001…013, 113 header | "Buyer Portal" switcher, "Cart" nav item | BR-ACC-07, D-01 | M0 shell already applies them; no cart |
| WF-001…013 footer, WF-030, WF-129, WF-130 | real-looking phone, Gmail, Tejgaon address, DBID number, "Founded 2021", office map | D-18, D-19, B-03 | labelled placeholders, no map embed (BR-DISC-07 rejected) |
| all marketplace footers | "© 2025" | D-23 | computed year |
| WF-001 | hero "Bridge the Gap in Global Trade"; no hubs, recommended categories, how-it-works or testimonials sections | spec 04 §1 lists 12 sections and the hero headline | spec 04 §1 content and section order in the wireframe's visual style (§7 D7); testimonials behind FF_HOME_TESTIMONIALS |
| WF-001, 002, 008, 011 | supplier ratings "4.8", "Responds in 24h" | B-23 (FF_SUPPLIER_REVIEWS, FF_SUPPLIER_METRICS off) | no rating; metrics "—" |
| WF-003, 004, 006, 008 | "Verified Exporter (ERC)" | spec 02 §10, BR-VER-14 | badge labels Verified / Verified Exporter / Audited (filter label "Audited Factory", 04 §2) |
| WF-004, WF-006, WF-007 | "Buy Now", "Add to Cart", "Buy Now places a direct order…" | D-01, BR-ORD-29 | "Request order" (direct order request, M4) + "Send inquiry"; §7 D2/D3 |
| WF-005 | "Unverified supplier" card, "Compare: adds to quotation comparison" | BR-VER-15; B-38 | no unverified cards in lists; Compare behind FF_SAVED_LISTS |
| WF-006 | "4.8 (126 reviews)", "2,400+ pieces ordered this month", "Sourcing Insights", Reviews tab, "Shipping & Returns" tab | B-23; spec 04 §3 trust line "1.2k orders on Tenzen"; D-06 | reviews off; order count behind FF_PRODUCT_ORDER_COUNT; insights off; tab "Packaging & Shipping" |
| WF-006 | certificate PDFs with download | spec 04 §3 vs 04 §5 / BR-FILE-07 | badge only unless FF_PUBLIC_CERTIFICATE_DOWNLOAD (B-61) |
| WF-008 | an Unverified supplier row | BR-VER-15 | excluded |
| WF-009 | tabs Overview / Capabilities / Product Portfolio / Verification History; Trust Score 92/100; "Chat Now"; "Factory audit scheduled Q1 2027"; "replies in English & Bangla", desk hours | spec 04 §5 tabs (Overview, Products, Factory & Capabilities, Certifications, Documents, Photos) + trust panel with verification timeline; B-23; B-38 | spec tabs; verification timeline from case decisions only; no trust score; "Chat Now" = Send inquiry; no future audit row, languages or hours (no data) |
| WF-011 | "Inquiries (30d)" counts and "+34%" trend | inquiries arrive in M3 | real counts (empty state in M2) per BR-DISC-16 |
| WF-012 | "3 lists", Compare Selected, Post RFQ from Saved | B-38 | FF_SAVED_LISTS off |
| WF-029 | 4 cards (Company Profile, Team & Roles, My Details, Security & Notifications) | spec 04 §13 tab list; 03 §C routes | spec tabs (superset) incl. Addresses, Language & region; Team (§7 D5) |
| WF-030 | "Orders & Buy Now" help category; real contact line | D-01; D-18 | "Orders & order requests"; placeholder contact |
| WF-001…013 | sample companies not in spec 11 (Padma Home Textiles, Bengal Handicrafts Co., Jamuna Footwear, Karnaphuli Ceramics…) and SUP-/PRD- numbers that clash with spec 11 | D-20 | seed uses spec 11 companies and IDs only |

## 4. Data-model gaps (database-engineer; schema already has SavedItem, SavedSearch, RecentView, Collection(+Item), KbArticle, Ticket(+Message), NotificationPreference, FxRate, ContactMessage, Product `searchVector` + trigram indexes)
| # | Gap | Source | Notes |
|---|---|---|---|
| S1 | **Address** table missing (buyer company, type `ship_to` / `bill_to`, label, contact name/phone, line1/2, city, region, postcode, country, `is_default` unique per company + type, soft delete) | 04 §13, BUY-03..06, BR-ACC-15 | API_INVENTORY already names `Address` |
| S2 | `BuyerCompany.version` | ADR-005, BUY-02 | editable aggregate |
| S3 | `SupplierCompany.featured` (+ `featured_at`, `featured_position`) | WF-011 (D-10), 06 §14 "featured slots", BR-DISC-16 | set by seed until the M5 marketplace settings screen |
| S4 | `SavedSearch.kind` (`search` \| `filter_set`), `last_seen_at`, `new_match_count` | WF-013 (D-10), BR-DISC-17 | alerts job CRON-09 |
| S5 | Search synonyms store (e.g. `search_synonyms(term, synonyms[])` or a SystemSetting JSON) | BR-GEN-17 (approved: hessian = jute, tee = t-shirt) | none exists today; seed the two spec examples plus founder-reviewable launch-category terms |
| S6 | `User.units` (`metric` \| `imperial`) | 04 §13, BR-ACC-16 | only with FF_UNIT_PREFERENCE; do not add if CTO prefers to wait |
| S7 | `TicketChannel` has `web` (not in BR-TKT-12) and lacks `internal` (in BR-TKT-12) | 07, BR-TKT-12, BR-TKT-17 | add `internal` before M5; `web` per §7 D6 |
| S8 | Search log for popular-search chips / trending (`search_queries` with normalised term, day, count; no user id) | BR-DISC-09 | only with FF_DISCOVERY_PERSONALIZATION |
| S9 | Saved lists (`saved_lists`, `SavedItem.list_id`) | WF-012, B-38 | **do not build** (FF_SAVED_LISTS off); listed for completeness |

No schema change is needed for: product documents (`DocumentOwnerType.product`, kinds `spec_sheet`, `test_report`, `catalog`, `brochure`, `Document.visibility` exist), product `featured` / `views`, supplier division/district/area/employee/year fields, KB tags (FAQ tag), FX rates.

## 5. M1 carry-overs that M2 depends on
| # | Item | Source | What M2 must do |
|---|---|---|---|
| C1 | **BR-SUP-01** suspended supplier: products hidden from every listing and search; direct product URL shows a notice with actions hidden | 12 Rules, 04 §3 | M1 covered only images (UPL-09 404). M2 builds the listing exclusion (BR-DISC-05) and the PDP notice; tests in CATL-02/03/05/SRCH-01 and an e2e on WF-006 |
| C2 | **BR-SUP-02** suspended supplier profile → 404 with search | 04 §5 | CATL-06 404 + `/s/:slug-:id` renders WF-122 404 with the search box |
| C3 | **BR-VER-14** public badges | 02 §10 | the M1 `VerificationBadge` (no badge for Unverified) on cards, PDP rail, supplier cards/profile, overlay |
| C4 | **BR-VER-15** unverified suppliers and their products not in search or discovery lists; profile URL opens with a grey notice | 05 §1, 04 §5 | excluded from CATL-01/02/04/05/07/08/09, SRCH-01, sitemap, JSON-LD, saved/recent lists; CATL-06 returns the profile with `unverified: true`. Seeded SUP-1014 Tangail Weavers Co-op (`pending`, unverified) is the test subject |
| C5 | **BR-PRD-02 / BR-PRD-03** only Approved products of active suppliers are public; the live version stays visible while a revision is pending | 08 §F, 12 | every public read uses the approved snapshot, never an open revision (security M1 M-1 fixed revision files; keep a regression test that a revision-only image is 404 on UPL-09 and absent from CATL-03) |
| C6 | **Public file route rules** (ADR-004, BR-FILE-06/07, security M1 L-2 follow-up) | UPL-09 `isPubliclyVisible` | today UPL-09 serves only Product, SupplierCompany and Category attachments. M2 extends it to `Document` rows with `visibility = public` of kind `catalog`, `brochure` (supplier, active) and `spec_sheet`, `test_report` (owner product, public per BR-DISC-05); `certification` only with FF_PUBLIC_CERTIFICATE_DOWNLOAD; private kinds (trade licence, TIN, ERC, bank) never. Pending (unverified) suppliers' logo/cover/photos stay 404 unless FF_UNVERIFIED_PROFILE_MEDIA (B-61). Security L-6a (1 h CDN cache after detach) stays a known issue |
| C7 | Contact visibility (BR-ACC-10) | 04 §5, 09 | CATL-06 returns contact fields only to a signed-in caller holding a buyer membership and only when `contact_visibility` ≠ `hidden`; guests, supplier-only and staff callers get "Contact via Tenzen". `public` and `buyers_only` behave the same under the approved rule (no guest exposure); B-61 records this |
| C8 | BR-CAT-06 off-behaviour | B-52 | Hidden categories (and their subtrees) are absent from `/c/…`, filters, facets, mega menu and sitemap; `/c/<hidden>` → 404 |
| C9 | WF-113 overlay shell (D-27) | M0 | wire SRCH-01 results, "See all N results", Save this search (FF_SAVED_SEARCHES) |
| C10 | `/help`, `/legal/:doc` DRAFT placeholders, `robots.ts` + `robots-noindex.ts` | M0, BR-ADM-10, BR-MKT-04 | WF-030 replaces the `/help` placeholder with HELP-01/02 content (articles still labelled DRAFT); noindex stays on every staging response including the sitemap |

## 6. Seed needs (spec 11, fictional, D-20; `packages/db/seed/`)
Already seeded: 14 suppliers (SUP-1014 unverified/pending), 15 spec 11 products + variants (20 approved, `featured` on every 4th), 12 launch categories with sub-categories, 2 collections, KB articles (KB-0101…), FX rate, Emma's saved items / saved searches / recent views, tickets TKT-8821/8745/8612, contact messages.

To add:
1. **Catalogue breadth for search QA:** at least one approved product in each of the 12 launch categories and enough rows to fill more than one page at the default page size (target ≥ 36 approved). Only spec 11 suppliers and the product lines in their spec 11 "Main products" column (e.g. Rupsha jute yarn, Ananta polos and hoodies, Meghna denim jackets and fabric, Nakshi towels and cushion covers, Karukaj kantha throws and seagrass rugs, Sonali spices and puffed rice, Sundarban crab), labelled sample images. CTO decision D8 if this reads as going beyond "spec 11 data only".
2. **Filter coverage:** one BDT-priced product (BR-DISC-01), one `tiered` price product with a tier table (PDP), `in_stock` vs `made_to_order`, lead times on both sides of 15/30/60 days, MOQ spread, every 04 §2 certification and export market at least once, several incoterms, products across divisions/districts used by the homepage hubs (Dhaka, Gazipur, Narayanganj, Chattogram, Khulna, Savar).
3. **Supplier profile content:** logo, cover and factory photos (labelled samples) for active suppliers; at least one public `catalog` and one `brochure` document; certifications with valid, expiring and expired states; `contact_visibility` = `public`, `buyers_only`, `hidden` across three suppliers; decided verification cases for the trust-panel timeline (already from M1 cases).
4. **Product documents:** a `spec_sheet` and a `test_report` (public) on PRD-5201 and PRD-5101.
5. **Featured suppliers** (after S3): three spec 11 suppliers flagged featured.
6. **Buyer account:** Hamburg Home GmbH team = Emma (Owner) + one Manager + one Viewer + one pending invite (fictional `@example.test` names, not the wireframe's), ship-to and bill-to addresses (after S1), a second buyer with nothing saved (empty states), notification preferences (exists).
7. **Help content:** published KB articles in the WF-030 categories (RFQs & Quotations, Orders, Shipping & Delivery, Verification & Trust) labelled DRAFT; wording must restate only approved rules. Two articles tagged `product-faq` for BR-DISC-12 when its flag is on.
8. **Search synonyms** (after S5): `hessian ↔ jute`, `tee ↔ t-shirt` (spec 09 / BR-GEN-17) plus launch-category spellings, listed for founder review.
9. **Not in seed:** a suspended supplier and an unverified-but-active supplier with an approved product (BR-SUP-01/02, BR-DISC-13). Spec 11 has neither; qa creates them through the TSUP fixtures (namespaced addresses per security M1 M-4).

## 7. Decisions for the CTO
**D1. Send inquiry on M2 screens (WF-001, 005, 006, 007, 008, 009).** F-INQ-01 is M2 in FEATURE_INVENTORY and spec 13 Phase 2's exit is "a guest finds a product and sends an inquiry", but INQ-01 is an M3 row, and the definition of done needs every action on the screen to work.
- (a) Move INQ-01 (and its BR-NOT-01 notification) into M2. The modal creates the inquiry in `Sent`. The success state shows "Inquiry INQ-… sent to …" and links to `/buyer/inquiries/:id` once WF-019 ships in M3; until then it links to the supplier profile. The supplier inbox stays M3.
- (b) Keep INQ-01 in M3. M2 screens hide inquiry CTAs, and M3 re-tests WF-001/005–009 with the CTAs on.
- (c) Keep the CTAs and send the user to a page saying the feature is not ready. Not acceptable: it is a stub.
- **Recommendation: (a).** It matches spec 13 and FEATURE_INVENTORY and adds one endpoint plus the Inquiry and Message writes, which already exist in the schema.

**D2. RFQ and order-request entry points on M2 screens.** These are "Post RFQ" (header, WF-001 band, WF-002, filtered-empty state, WF-009 "Request Custom RFQ", WF-012) and "Request order" (WF-004, 006, 007, D-01). Their targets are M3 (WF-014) and M4 (WF-020).
- (a) Hide them until their milestone ships, using one documented release switch per milestone (not a business-rule flag). Each later milestone re-tests the M2 screens with the entry point on.
- (b) Link them now to `/rfq/new` and `/buyer/orders/new`, which 404 until then.
- **Recommendation: (a).**

**D3. Mobile sticky bar (WF-007).** D-01 relabels the wireframe's "Add to Cart / Buy Now" as "Request order / Send inquiry". Spec 04 §3 gives the bar as `[♡] [Send inquiry] [Request quote]`.
- **Recommendation:** in M2, build `[♡] [Send inquiry] [Request quote]`, where Request quote opens the inquiry modal (B-04 flag off). Add "Request order" in M4 when WF-020 exists, keeping at most one orange button (02 §8).

**D4. Contact form (WF-130, CONT-01).**
- (a) Follow B-35. CONT-01 becomes `proposed` behind FF_CONTACT_FORM_TICKETS (off), and `/contact` shows placeholder details only. With the flag on, the form creates a Ticket.
- (b) Make the form always on, storing a `ContactMessage` that no screen reads until M5.
- **Recommendation: (a).** It is what B-35 already records, and (b) would collect messages nobody can answer. Signed-in users reach support through `/buyer/support` (RTKT-02), which is approved.

**D5. Buyer team route.** WF-029 shows "Team & Roles", and spec 12 gives the buyer Owner team management, but 03 §C lists no team tab.
- **Recommendation:** add `/buyer/settings/team` (parallel to `/supplier/settings/team`), with BTEAM-01..06. WIREFRAME_INVENTORY's WF-029 route gains `team`.

**D6. BR-TKT-17, the channel of customer-created tickets.** BR-TKT-12 lists Email/Phone/Chat/Internal, which are channels for agent-created tickets. The schema default is `web`, and no approved value describes a self-service ticket.
- (a) Store `web` now and settle it before M5. M2 never shows or filters by channel. This follows the BR-FIN-22 precedent, but it is not a B-55 strictest reading.
- (b) Store `email` until the founder rules.
- **Recommendation: (a).** The value is invisible in M2, and a later migration can remap it.

**D7. Homepage content.** WF-001's copy and sections differ from spec 04 §1.
- **Recommendation:** build spec 04 §1's headline, sections and order in the wireframe's visual style. The spec is the source of requirements, and the wireframe drops the hubs, recommended categories, how-it-works and trust sections. Testimonials stay behind FF_HOME_TESTIMONIALS (B-60).

**D8. Seed breadth.** Adding the product lines from spec 11's "Main products" column for spec 11 suppliers (§6.1) stays within D-20 as read here.
- **Recommendation:** confirm. The alternative is to test pagination with a small `pageSize` against the existing 20 products.

**D9. API fixes for api-architect.**
- Add BTEAM-06, CATL-10 and CRON-09.
- Move INQ-01 if D1 = (a).
- Apply the five mismatches in §1.
- Add the contract details: CATL-02/05 facets and pagination, SAVE-01 `itemIds`, CAT-02 child counts, RTKT-04 reopen behaviour, and UPL-09 Document visibility.
- Detail all 45 M2 outlines to full before implementation.

## 8. Marketing, analytics and SEO constraints
- **D-11:** GA4, Measurement Protocol, Meta Pixel, Meta CAPI, the Google Merchant Center feed and the Meta Commerce feed are **deferred to post-V1** (F-MKT-02…07 deferred, BR-MKT-01 approved).
  - M2 loads none of them and exposes no `/feeds/*` route.
  - Product structured data is for SEO only and is not a feed.
- **MARKETING_MODE:** staging runs `off` or `test` only. `live` is impossible unless `APP_ENV=production` (BR-MKT-02, CLAUDE.md). Nothing in M2 reads `live`.
- **PostHog (D-12, BR-MKT-03, BR-MKT-05):**
  - It uses the staging test project only and is a no-op while its key is absent (B-01: not set yet).
  - M2 key-action events: search submitted, filters applied, product viewed, supplier viewed, item saved or unsaved, search saved, inquiry modal opened and sent (D1), ticket created, settings saved.
  - Events never carry emails, names or free text.
- **noindex (BR-MKT-04):**
  - Every staging response stays `noindex` (robots plus header/meta, M0).
  - The sitemap is generated but is not an invitation to index staging.
  - Canonical URLs and sitemap hosts come from the configured site URL and never hard-code tenzen.shop.
- **BR-MKT-06 (new, approved):**
  - Pages: title, description and canonical on every public page.
  - Product JSON-LD: an `AggregateOffer` built from the public price range.
  - Organization JSON-LD: on the homepage, without the placeholder contact details (D-18). Supplier profiles carry it for the supplier.
  - Exclusions: no `aggregateRating` or `review` while FF_SUPPLIER_REVIEWS is off.
  - The sitemap lists only URLs that pass BR-DISC-05: categories, products, suppliers, published help articles and info pages.

## 9. Feature inventory changes
- Added proposed **F-DISC-18** (FF_DISCOVERY_PERSONALIZATION), **F-DISC-19** (FF_HOME_TESTIMONIALS) and **F-DISC-20** (FF_PRODUCT_FAQ).
- M2 now has 29 features: 20 in, 9 proposed.
- The inventory total is 207, recounted: the previous table said 202, but the file held 204 because M1 had 11 proposed features, not 9.
- The other new flags change existing features and do not add rows:
  - F-DISC-03: FF_SUPPLIER_TYPE_BUCKETS, FF_GUEST_RECENTLY_VIEWED
  - F-DISC-06: FF_PRODUCT_ORDER_COUNT, FF_UNVERIFIED_PRODUCT_PAGE
  - F-DISC-09: FF_UNVERIFIED_PROFILE_MEDIA, FF_PUBLIC_CERTIFICATE_DOWNLOAD
  - F-BUY-01: FF_UNIT_PREFERENCE
  - F-BUY-02: FF_TICKET_CUSTOMER_REOPEN

## 10. Milestone-end check (to run before the M2 gate)
- Every WF-ID in §1 (18) is `Done` with evidence and an `@WF-xxx` test (trace-check M2), including WF-113.
- Every M2 API row is `done` with tests, including the proposed rows and the rows added by D9.
- Every proposed rule in §2 runs with its flag off; FF_COLLECTIONS, FF_FEATURED_SUPPLIERS_HUB and FF_SAVED_SEARCHES are on in staging.
- Permission tests cover:
  - guest vs buyer vs supplier-only vs staff on `/buyer/*`, SAVE/RECV, BUY/BTEAM and RTKT
  - Owner-only edits for BUY-02, BUY-04..06 and BTEAM
  - cross-tenant 404s
- Visibility tests cover suspended (BR-SUP-01/02), unverified (BR-VER-15), pending-revision (BR-PRD-03), hidden-category (BR-CAT-06) and private-document cases on every public endpoint, the sitemap and JSON-LD.
- M1 still passes (`./scripts/verify.sh M1`).
- Nothing listed here has been silently dropped. Any descoping needs a DECISIONS entry.

## CTO decisions (30 Nov 2026)
1. **D1, inquiries:** (a). INQ-01 (send inquiry) moves into M2, because spec 13's M2 exit is "a guest finds a product and sends an inquiry". It ships with its server-side permission, validation and audit, and the inquiry starts in `Sent`. The supplier-side inquiry screens stay in M3.
2. **D2, RFQ and order buttons:** they sit behind release switches, `FF_RELEASE_M3_QUOTING` and `FF_RELEASE_M4_ORDERS`. These are off until the target milestone ships and re-tests the M2 screens. They are release toggles, not business rules. No button links to a page that returns 404.
3. **D3, mobile product bar:** [Save] [Send inquiry] [Request quote] now. "Request quote" sits behind the M3 release switch, and "Request order" is added in M4.
4. **D4, contact form:** stays off as B-35 records. About and Contact show the static contact details (B-03 placeholders, labelled).
5. **D5, buyer team page:** add `/buyer/settings/team` (BTEAM-*, including the new BTEAM-06 resend).
6. **D6, channel of customer-created tickets:** store `web` now, and settle the channel list before M5 (B-64, schema note S7).
7. **D7, homepage:** spec 04 §1 content and section order, in the wireframe's visual style. Sections that need proposed data (B-60) stay off.
8. **D8, seed data:** add product lines from spec 11's "Main products" column (36 or more live products), fictional, so pagination is tested on real seed data.
9. **D9, API fixes:** the five permission and audit mismatches in §API go to api-architect. Saves and recent views are audited under the approved rule, unless B-65 or B-47 rules otherwise.
10. **D10, export markets:** spec 04 lists them as regions: USA, EU, UK, Canada, Japan, Australia, Middle East. The seed already uses these labels. M1's forms and API accept 2-letter ISO codes (`countryCodeSchema` in `packages/shared/src/schemas/m1.ts`).
    - Decision: one shared `EXPORT_MARKETS` list of region codes, `US`, `EU`, `UK`, `CA`, `JP`, `AU` and `ME`, each with its spec label.
    - The supplier and product forms, the import, the filters and the seed all use that list.
    - A migration or repair maps any stored ISO or label values onto it.
    - Backend owns this in T2-09.
11. **D11, contract questions (api-architect, 4c02d34):**
    - (a) UPL-09 product images and documents follow the approved BR-DISC-05 rule through the shared visibility module (ADR-006), not M1's narrower rule. M1 tests change only where BR-DISC-05 legitimately differs.
    - (b) D-09 flagging rules with target `inquiry` run in INQ-01 from M2 on, because the inquiry endpoint now ships in M2.
    - (c) The profile uses an initials avatar; there is no avatar upload in V1.
    - (d) INQ-01 returns 409 `self_action` when the caller belongs to the target supplier. This is an integrity guard, like M1's self-suspend guard. It is not a business policy.
    - (e) Products in hidden categories are not public (approved BR-DISC-05 over proposed BR-CAT-06).
    - (f) Schema additions now: an in-app channel on NotificationPreference (BR-NOT-17) and `Inquiry.share_business_card`. The `Ticket` requester fields and `User.units` wait for their flags.
    - (g) CRON-09 joins the staging-cron GitHub workflow (T2-27).
