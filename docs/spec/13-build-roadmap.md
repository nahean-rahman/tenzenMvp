# 13 — Build Roadmap & Definition of Done

## Recommended stack
| Layer | Choice | Why |
|---|---|---|
| Frontend | Next.js (App Router) + TypeScript | SEO for the marketplace, one codebase for all 4 apps |
| UI | Tailwind CSS + shadcn/ui (Radix) themed with 02 tokens | Accessible primitives, fast |
| State/data | TanStack Query + Zod | Caching, validation shared with the API |
| Backend | NestJS or Next.js route handlers + PostgreSQL + Prisma | Relational trade data, typed |
| Search | Meilisearch / Typesense | Facets, typo tolerance |
| Files | S3-compatible (Cloudflare R2) + signed URLs, virus scan | Documents and images |
| Auth | Auth.js / Clerk (Google OAuth, email, TOTP for staff) | — |
| Jobs | BullMQ / Inngest | Auto-cancel, auto-clear, expiry checks, notifications |
| Email | Resend / Postmark | Transactional templates |
| Charts | Recharts | Dashboards |
| Hosting | Vercel (web) + managed Postgres | — |
| Observability | Sentry + PostHog | Errors and funnels |

## Phases

### Phase 0: Foundations (2 weeks)
Design tokens, component library (Storybook), app shells (marketplace, buyer, supplier, admin, support), auth, roles, audit log, file upload, notification service, seed data (11).
**Exit:** all shells navigable; components documented with every state.

### Phase 1: Supply side (3 weeks)
Supplier registration, company profile, verification center, admin verification console, categories & attributes, product CRUD, product moderation, public supplier profile.
**Exit:** Flow 3 up to "product approved & live" works end-to-end.

### Phase 2: Discovery & demand (3 weeks)
Homepage, search & category listing, filters, product details, supplier discovery, buyer registration/onboarding, saved items, recently viewed, inquiries (both sides).
**Exit:** a guest finds a product and sends an inquiry; the supplier replies.

### Phase 3: Quoting (2 weeks)
RFQ create/list/detail, supplier RFQ marketplace, quotations (create, revise, withdraw), comparison, accept → order draft.
**Exit:** Flow 2 through order creation.

### Phase 4: Fulfilment (3 weeks)
Order lifecycle (10 steps), supplier order management, shipments & tracking, delivery confirmation, documents, buyer/supplier dashboards complete.
**Exit:** Flow 1 through Delivered.

### Phase 5: Money, trust, support (3 weeks)
Payment clearance tracking, settlements, invoices, finance console, disputes, support console & ticketing, admin order/shipment ops, audit log UI, admin settings.
**Exit:** all four flows pass end-to-end; Flow 4 complete.

### Phase 6: Hardening & launch (2 weeks)
Responsive QA (375 / 768 / 1280 / 1440), accessibility audit, performance budgets, security review (OWASP top 10, file upload, RBAC tests), content pass, analytics funnels, staff training, soft launch with 30 suppliers / 50 buyers.

**Total: ~18 weeks** with a team of 2 FE, 2 BE, 1 designer, 1 QA, 1 PM.

## Definition of Done (per screen)
- [ ] Matches the 02 tokens; no hard-coded colors or sizes
- [ ] All states from 10 §1 implemented (default, loading, skeleton, empty, error, validation, success, permission, confirm, unsaved)
- [ ] Works at 375, 768, 1280, 1440; no horizontal overflow
- [ ] Keyboard-only usable, visible focus, labels, AA contrast
- [ ] Status names and transitions match 08 exactly
- [ ] Permissions enforced server-side per 12; UI hides/disables with a reason
- [ ] Writes produce audit log entries
- [ ] Realistic seed data from 11, no lorem ipsum
- [ ] Analytics events fired for key actions
- [ ] Unit + integration tests for business rules; E2E for its flow
- [ ] Copy uses verb-first buttons; errors never blame the user

## MVP launch acceptance
1. Flows 1–4 pass as automated E2E tests (Playwright) on desktop and mobile viewports.
2. Lighthouse: Performance ≥ 85 (marketplace), Accessibility ≥ 95 everywhere.
3. Zero P0/P1 bugs; RBAC test suite green.
4. 30 suppliers verified and 500 products live before public launch.

## Known gaps in the current Visily wireframes (fix during design)
- The admin and supplier screens show a "Buyer Portal" switcher; replace it with a workspace switcher that shows only the user's roles.
- Same sidebar for every role; split it into the role-specific navs in 03.
- Several CTAs are text-on-light-orange with low contrast (homepage RFQ panel, "Next Step"); apply the 02 contrast rules.
- Footer address/phone are placeholders (NY / +1 555); replace them with real Tenzen contact details.
- No mobile, empty, error or loading states yet; add them per 10.
- Mixed product naming/imagery (electronics, PCBA) outside the BD launch categories; align with 11.
