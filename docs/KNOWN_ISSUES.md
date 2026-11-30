# Known issues
Owner: qa / tech-writer. Last synced 30 Nov 2026 on `m1-supply` (M1 Supply side, before merge into `develop`), from the M1 review reports in `docs/reviews/M1/` and `docs/BLOCKERS.md`. None of these issues blocks M1: every M1 review report ends with `BLOCKING=0`, and the security report with `CRITICAL=0 HIGH=0`.

Findings that were fixed during the M1 review rounds are not listed here; see the fix commits named in each report.

## Open findings
| ID | Description | Severity | WF/API | Workaround | Planned fix |
|---|---|---|---|---|---|
| UX-36b | Below 768 px of content, the case page shows the Decision card first (CSS `order`), but keyboard focus reaches it after the document viewer, so visual and focus order differ. | nit | WF-062, WF-086 | Tab past the viewer, or use a wider window. | Restructure the side column so DOM order matches at narrow widths (M6 accessibility pass). |
| UX-17 | `/admin/verification/:caseId` does not accept a `VC-…` display ID. | nit (skipped by decision) | WF-062 | Open cases from the queue, which links by id. | Not planned. |
| A11Y-09 | "View <document>" and the Queue Overview buttons change content elsewhere on the page without moving focus or announcing it. | nit | WF-062, WF-085, WF-086 | None. | Focus the viewer title or the activated tab, or announce the change. |
| A11Y-10 | Some text buttons, tab triggers and small links are under 44 px at 375 px (spacing keeps them at least 24 px, so this is not an AA failure). | nit | WF-059, WF-063, WF-064, WF-085 | None. | Add `max-md:min-h-11` / `max-md:min-w-11`. |
| A11Y-13 | Search, Category and Sort on the product list have `aria-label` but no visible label. | nit | WF-038 | None (screen readers announce the labels). | Add visible labels through `FormField`. |
| Security L-1 | Replacing payout bank details (SUP-04) needs no re-authentication and notifies no one. This becomes a business-email-compromise risk once M5 payouts exist. | low | SUP-04 | Bank changes are limited to Owner and Finance and are audit-logged with the last 4 digits. | B-58: notify Owner and Finance on every change (planned flag `FF_BANK_CHANGE_ALERTS`, not built), with optional step-up re-authentication. Settle before M5. |
| Security L-3 | Company membership grants read access to all of the company's private uploads, whatever their purpose. This is harmless in M1. | low | UPL-04, UPL-05 | — | Require the purpose's view permission for company-match access before finance and dispute uploads exist (M4–M5). |
| Security L-4 | The invitation token is in the URL path (`/auth/invite/[token]`), so it can end up in logs and history. It is 256-bit, single-use and expires after 7 days. | low | TEAM-06, TEAM-08, TEAM-09 | The page sets `referrer: no-referrer` and sends the token to the API in a POST body. | Move the token to the URL fragment. |
| Security L-5 | There is no per-company invite cap, so a company could send many Tenzen-branded invitation emails. | low | TEAM-02, TEAM-07 | Staging email goes to the outbox or the sandbox (B-45), so nothing reaches real addresses. | Per-company daily cap and per-recipient de-duplication before live email. |
| Security L-6a | Public files stay CDN-cached for up to 1 hour after they are detached (for example an archived product image). | low | UPL-09 | — | Shorter `s-maxage` or a purge on detach. |
| Reviewer NF-8 | A company set to Verified before it saved the `legal_bank` step and that then changes its legal name gets 409 `locked` for its first-time legal values until the re-review is decided. | edge case | SONB-03, SUP-02 | Verification decides the re-review; registration then completes. | Fix committed in `587c370` (only real legal changes are refused; `heldForReview` notice), not yet re-reviewed. The remaining edge is logged in B-56 (proposed default: keep). |
| SEO-17 (M2) | The legal pages (`/legal/*`, D-19 draft placeholders) and the seeded help articles (`/help/:article`, labelled DRAFT) are indexable in production and listed in the sitemap's `static` and `help` segments. Staging is unaffected: every page there is `noindex, nofollow` and robots.txt disallows everything. | nit (launch blocker for production) | WF-030, WF-129, WF-130, ADR-007 §7 | None needed on staging. | **Before any production launch:** mark the draft legal and help pages `noindex` and leave them out of the sitemap (`server/seo/sitemap.ts` `staticPaths` / `help` segment) until the founder's approved texts replace them (D-19). |
| Reviewer R-4 (M2) | BR-PRD-12 lets a rule "flag or hold for human review", but inquiries have no moderation queue until M3, so a `hold` on an inquiry rule could not hold delivery. FLAG-02/03 now refuse `action: hold` for `target: inquiry` (422 `not_available`); a rule stored with `hold` before this fix is evaluated and recorded as `flag`, and the inquiry is delivered. | known limitation | WF-090, FLAG-02, FLAG-03, INQ-01 | Use Flag for review on inquiry rules; staff review the open hits. | M3 inquiry moderation: allow `hold` for inquiries (remove `inquiry` from `FLAG_RULE_HOLD_UNAVAILABLE_TARGETS`) and hold delivery until a decision. |
| — | Uploads are not scanned for viruses. | known limitation | UPL-01, UPL-02 | Type and size checks (D-25 J5); images are re-encoded, and other files download as attachments. | Not planned for V1. |

## Founder items that limit staging
| Blocker | Effect today |
|---|---|
| B-54 | `TEST_SUPPORT_SECRET`, `STAGING_TEST_SUPPORT_SECRET` and `STAGING_CRON_SECRET` are not set yet. Until the founder re-runs `scripts/ops/staging-secrets.sh`, remote e2e against staging skips its database and fixture tests and `staging-cron.yml` skips. `.env.example` lacks the names `BANK_DETAILS_ENCRYPTION_KEY` and `TEST_SUPPORT_SECRET`. |
| B-45 | Staging email is in Resend test mode / outbox. |
| B-55 | Several proposed rules (BR-VER-22/23, BR-CAT-07, BR-IMP-05, BR-ADM-12/14) are enforced without a flag under a "strictest reading" policy that still needs founder confirmation. BR-ADM-09 (licence format) is checked in the forms only. |
| B-49 … B-53, B-56, B-57, B-59 | Proposed M1 defaults. Most sit behind flags that are off; see `docs/BLOCKERS.md`. |

## Earlier milestones
The M0 QA findings QA-01 to QA-07 are in `docs/reviews/M0/qa.md`. This sync did not re-check their status.
