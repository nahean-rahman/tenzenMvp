# Project context
Owner: product-analyst.

## Product summary
Tenzen.shop is a B2B import/export marketplace connecting verified Bangladeshi manufacturers, suppliers and exporters with international (mainly US/EU) and domestic buyers. V1 = four apps (Marketplace + Buyer, Supplier Portal, Admin & Operations Console, Support Console) on one design system, component library and data model, delivered to a verified staging URL (spec 00, 01).

## Sources of truth (path, file count, checksum, date verified)
| Source | Path | Files | Checksum | Verified |
|---|---|---|---|---|
| Spec docs 00–13 (+14 legacy) | docs/spec/ | 14 + 1 | in design/MANIFEST.sha256; byte-identical to tenzen-mvp-docs.zip | 29 Nov 2026 |
| Wireframes WF-001…WF-132 | design/wireframes/ | 132 (+ Main.dc.html, canvas.json) | MANIFEST OK; byte-identical to artifact 48NCx4bv51fSdVAAbHQhWw | 29 Nov 2026 |
| Design tokens + fonts | design/tokens/ | 2 + 10 | MANIFEST OK; tokens.json = artifact 1rE7JM8MQnS2b4FHTCH2yf | 29 Nov 2026 |
| Design-system reference | design/system/ | 8 | MANIFEST OK | 29 Nov 2026 |
| Manifest | design/MANIFEST.sha256 | 169 entries | sha256 b3b665f7dc830855… · `shasum -a 256 -c` 169/169 OK | 29 Nov 2026 |
| Dev kit | repo root | v3 (Mac mini edition) | = tenzen-claude-kit-v3.zip | 29 Nov 2026 |

Missing: logo SVGs, legal/policy text, About content, confirmed contact details, product imagery licensing (see KICKOFF_REPORT G-01…G-11).

## Glossary
See docs/spec/00-README.md (Inquiry, RFQ, Quotation, MOQ, Incoterms, Verification, Moderation, Payment clearance, Settlement, Dispute, Ticket).
