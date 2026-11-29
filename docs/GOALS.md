# Milestone goals — orchestration and auto-advance

## How milestones run
`/goal` keeps a session working until a condition holds. After every turn, a small evaluator model checks the condition **only against what is in the conversation**. It does not run commands itself. So every condition below makes Claude *run* `scripts/verify.sh` and `scripts/merge-milestone.sh` and show their output. That printed output is the evidence the evaluator judges.

There are three ways to run the program, from most to least autonomous:

1. **Autonomous runner (recommended).** On the Mac mini, `./ops/macos/install-autonomy.sh` installs a launchd service: `supervisor.sh` → `run-program.sh`. It survives power cuts, network loss and usage limits; see `docs/OPERATIONS_RESILIENCE.md`. For each unverified milestone in order, the runner:
   1. starts a **fresh** headless session with that milestone's `/goal` (clean context)
   2. when the session ends, re-runs `verify.sh` on `develop` itself, because it never trusts the session's own claim
   3. advances to the next milestone, retries (up to `MAX_ATTEMPTS`), or stops

   It stops when a milestone is blocked, when a PR is waiting for your merge (auto-merge not granted), or when everything is verified. Re-running it resumes from the state stored in git.
2. **One milestone per interactive session.** Start `claude --permission-mode auto` and paste the milestone's `/goal` line. `/goal` shows status and `/goal clear` stops.
3. **Single long session.** Paste the Program goal at the bottom. It relies on auto-compaction plus the SessionStart re-injection hook, so prefer option 1 for runs longer than a day.

**Turn caps.** Each goal has a turn cap. When a session hits it, the state is in `docs/PROJECT_STATUS.md` and the runner starts a new attempt.

**Merging.** Merges into `develop` happen only through `scripts/merge-milestone.sh`, which enforces every gate. Merges into `main` are always the founder's.

## Wireframe → milestone mapping (kickoff finalizes it in docs/WIREFRAME_INVENTORY.md; deferred screens are excluded by the gates)
| Milestone | Wireframes |
|---|---|
| M0 Foundations | WF-110–128 (shell, nav, components, states, errors), WF-131–132 (sign-in/up), WF-056–057 (admin login + 2FA), WF-076 (support login) |
| M1 Supply | WF-031–043 (supplier registration, verification, profile, team, products), WF-059–066 (users, suppliers, verification queue, moderation, taxonomy, HS codes), WF-085–090 (verification console) |
| M2 Discovery | WF-001–013, WF-029–030, WF-129–130 |
| M3 Quoting | WF-014–019, WF-044–048, WF-067 |
| M4 Fulfilment | WF-020–027, WF-049–052, WF-068–070, WF-091–098 (subject to scope rulings) |
| M5 Money, trust, support | WF-028, WF-053–055, WF-058, WF-071–075, WF-077–084, WF-099–109 |
| M6 Hardening + staging | all screens re-verified on the deployed staging URL; journeys J1–J4 (`@J1`–`@J4`) |

Total: 132 screens. Every WF-ID from 001 to 132 appears exactly once.

## Journeys (spec 08) and the milestone they must pass by
| Journey | Description | Tag | Must pass by |
|---|---|---|---|
| J1 | Buyer: search → product → supplier → inquiry → quotation → order → shipment tracking → delivery → payment clearance | `@J1` | M5 |
| J2 | RFQ → supplier quotes → compare → revise/accept → order | `@J2` | M3 |
| J3 | Supplier: register → verify → products → moderation → inquiries → quote → accept order → ship → clearance | `@J3` | M5 |
| J4 | Admin: verification, moderation, monitoring, disputes, tickets, audit | `@J4` | M5 |

---

## M0 — Foundations
```
/goal Follow the milestone-cycle skill for M0. Milestone M0 for Tenzen.shop is complete: monorepo scaffolded per ADR-001; design tokens from design/tokens wired into the component library; app shell, header/mobile nav, footer, toasts, modals, drawers, skeletons, 404/500/maintenance pages built; auth with buyer/supplier sign-in/up, staff login with mandatory 2FA, role model and server-side guards; Prisma/Flyway migrations + fictional seed on the Neon staging branch; GitHub Actions CI running verify.sh on PRs; a Vercel preview deploy whose /api/health returns {"db":"ok"}. Proof required in this conversation: the full output of `./scripts/verify.sh M0` ending in "VERIFY M0: PASS", plus `curl -s <preview-url>/api/health` output. Constraints: no production deploy, scripts/verify.sh and tests not weakened, docs/PROJECT_STATUS.md and TRACEABILITY.md updated, work committed on branch m0-foundations, PR to develop, and `./scripts/merge-milestone.sh M0` output shown (MERGED or READY). Or stop after 60 turns and write remaining work to docs/PROJECT_STATUS.md.
```

## M1 — Supply side
```
/goal Follow the milestone-cycle skill for M1. Milestone M1 for Tenzen.shop is complete: every in-scope WF-ID assigned to M1 in docs/WIREFRAME_INVENTORY.md is implemented against the real API and database with all UI states, server-side role and ownership checks, audit logging on state changes, and a passing Playwright test tagged with its WF-ID. Supplier can register, complete profile, upload verification documents, be approved/rejected/asked for more info by Verification staff, create products, submit for moderation, and be approved/rejected by a Moderator; admin can manage users, suppliers and the category tree. Proof required in this conversation: full output of `./scripts/verify.sh M1` ending in "VERIFY M1: PASS", and summaries from the reviewer and qa subagents with every blocking finding fixed. Constraints: no production changes, tests and verify.sh not weakened, API_INVENTORY/TRACEABILITY/PROJECT_STATUS updated, PR to develop from m1-supply and `./scripts/merge-milestone.sh M1` output shown (MERGED or READY). Or stop after 80 turns and record remaining work in docs/PROJECT_STATUS.md.
```

## M2 — Discovery
```
/goal Follow the milestone-cycle skill for M2. Milestone M2 for Tenzen.shop is complete: every in-scope M1 and M2 WF-ID passes. Public homepage, category landing, product search with filters/sort/pagination (grid and list), product detail with mobile sticky actions, supplier discovery and profile, saved products/searches, recently viewed, buyer profile/settings, help, About Us and Contact Us work against real seeded data; pages have SEO metadata, canonical URLs, Product/Organization structured data and a sitemap, and staging sends noindex. Proof required in this conversation: full output of `./scripts/verify.sh M2` ending in "VERIFY M2: PASS" and `./scripts/verify.sh M1` still passing, plus reviewer and qa subagent summaries with blocking findings fixed. Constraints as in CLAUDE.md; PR to develop from m2-discovery and `./scripts/merge-milestone.sh M2` output shown (MERGED or READY). Or stop after 80 turns and record remaining work in docs/PROJECT_STATUS.md.
```

## M3 — Inquiries, RFQs, quotations
```
/goal Follow the milestone-cycle skill for M3. Milestone M3 for Tenzen.shop is complete: every in-scope M3 WF-ID passes and M1–M2 still pass. End-to-end Playwright journeys pass for: (1) buyer sends inquiry → supplier replies → supplier sends quotation; (2) buyer creates RFQ → two suppliers quote → buyer compares, requests revision, supplier revises → buyer accepts → other quotes become Not Selected → an order is created in Pending Supplier Acceptance. Status transitions follow CLAUDE.md exactly and are enforced server-side with audit logs; admin RFQ/quotation monitoring works. Proof required in this conversation: full output of `./scripts/verify.sh M3` ending in "VERIFY M3: PASS" plus the M1 and M2 runs passing, and reviewer/qa subagent summaries with blocking findings fixed. PR to develop from m3-quoting and `./scripts/merge-milestone.sh M3` output shown (MERGED or READY). Or stop after 80 turns and record remaining work in docs/PROJECT_STATUS.md.
```

## M4 — Orders and fulfilment
```
/goal Follow the milestone-cycle skill for M4. Milestone M4 for Tenzen.shop is complete: every in-scope M4 WF-ID passes and M1–M3 still pass. Supplier accepts/rejects orders, moves them through Processing → Ready for Shipment → Shipped → In Transit with tracking number and documents; buyer tracks shipment and confirms delivery; the 5-day auto-cancel and 7-day auto-confirm jobs run on a schedule and are covered by tests with a controllable clock; ops console shows order and shipment exceptions. Out-of-scope items per docs/DECISIONS.md are built only in the approved form (e.g. tracking-only, no live payments). Proof required in this conversation: full output of `./scripts/verify.sh M4` ending in "VERIFY M4: PASS" plus earlier milestones passing, and reviewer/qa summaries with blocking findings fixed. PR to develop from m4-fulfilment and `./scripts/merge-milestone.sh M4` output shown (MERGED or READY). Or stop after 80 turns and record remaining work in docs/PROJECT_STATUS.md.
```

## M5 — Money, trust, support
```
/goal Follow the milestone-cycle skill for M5. Milestone M5 for Tenzen.shop is complete: every in-scope M5 WF-ID passes and M1–M4 still pass. Payment-clearance tracking (eligible 3 days after confirmation, held by open disputes), invoices, supplier settlement ledger, finance operations with second approval above $50,000, dispute intake → investigation → resolution with evidence and notifications, support tickets with assignment, SLA timers and knowledge base, notification center and preferences, admin dashboard KPIs from real queries, and searchable audit logs all work. Impersonation is read-only and logged. Proof required in this conversation: full output of `./scripts/verify.sh M5` ending in "VERIFY M5: PASS" plus earlier milestones passing, and reviewer/qa/security subagent summaries with blocking findings fixed. PR to develop from m5-money-trust-support and `./scripts/merge-milestone.sh M5` output shown (MERGED or READY). Or stop after 80 turns and record remaining work in docs/PROJECT_STATUS.md.
```

## M6 — Hardening and staging release
```
/goal Follow the milestone-cycle skill for M6. Tenzen.shop V1 is verified on staging: develop is deployed to the staging URL in docs/DECISIONS.md (not production) via CI; migrations and fictional seed applied to the staging DB branch; `./scripts/verify.sh all --base-url <staging-url>` passes against the deployed site, including all four end-to-end journeys from docs/spec workflows; Lighthouse on homepage, search, product detail and buyer dashboard shows performance ≥85 and accessibility ≥95; the security subagent's OWASP review and dependency scan show no open high/critical findings; staging is noindex and sends no real email/payments/pixels; docs/FINAL_HANDOVER.md lists URLs, test accounts location (not passwords), real counts of required/implemented/tested screens and APIs, known issues and a production-readiness assessment. Proof required in this conversation: the verify output ending "VERIFY all: PASS", Lighthouse scores, the security summary, and `./scripts/merge-milestone.sh M6` output with release-manager RELEASE: READY. Or stop after 80 turns and record remaining work in docs/PROJECT_STATUS.md.
```


## Program goal (single-session alternative to the runner)
```
/goal Deliver Tenzen.shop V1 by completing milestones M0 through M6 in order, each per its goal in docs/GOALS.md and the milestone-cycle skill; never start a milestone before the previous one shows "MERGE <M>: MERGED" (or, if auto-merge is not granted, stop and report the open PR). Proof required in this conversation: for every milestone the verify output ending "VERIFY <M>: PASS" and merge-milestone output, and finally "VERIFY all: PASS" against the staging URL with release-manager RELEASE: READY. Checkpoint after every milestone. Constraints: everything in CLAUDE.md; no production changes. Or stop after 400 turns and record remaining work in docs/PROJECT_STATUS.md.
```
