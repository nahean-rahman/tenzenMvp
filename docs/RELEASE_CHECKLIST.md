# Release checklist (staging)
<!-- TEMPLATE -->
Owner: release-manager. Remove the TEMPLATE marker only when this file holds real content (see the docs-sync skill).

- [ ] develop deployed to the staging URL; health endpoint ok
- [ ] migrations applied; seed present
- [ ] `./scripts/verify.sh all --base-url <staging>` PASS
- [ ] journeys J1–J4 pass on staging
- [ ] security: no open critical/high findings
- [ ] Lighthouse: performance ≥85, accessibility ≥95 on key pages
- [ ] staging is noindex; marketing in test mode; no real email, SMS or payments
- [ ] monitoring and error tracking receiving events
- [ ] docs synced; CHANGELOG updated; FINAL_HANDOVER drafted
