---
name: docs-sync
description: Which GitHub documentation files must be updated for each kind of change, and the rules for keeping docs truthful. Use when finishing any task or milestone.
---

# Documentation sync rules

Docs describe what exists **now**. Planned items are marked `planned`. Remove a doc's `<!-- TEMPLATE -->` marker only when it holds real content. `scripts/docs-check.mjs` enforces that the required docs exist, and from M6 on it also requires that no template markers remain.

| Change | Update |
|---|---|
| New or changed screen | WIREFRAME_INVENTORY (status), WEB_ROUTE_INVENTORY, TRACEABILITY, FEATURE_INVENTORY status |
| New or changed endpoint | OpenAPI spec, API_INVENTORY, API_REFERENCE link, TRACEABILITY |
| Schema change | DATABASE_SCHEMA (ERD + tables), migration notes |
| Business rule enforced | BUSINESS_RULES (status must already be `approved`), ROLES_AND_PERMISSIONS if roles are involved |
| Architecture or technology decision | DECISIONS (ADR), SYSTEM_ARCHITECTURE, TECHNOLOGY_STACK |
| Third-party integration | INTEGRATIONS, .env.example (names only), DEPLOYMENT_GUIDE |
| Agents, skills or tools changed | AGENT_REGISTRY, SKILLS_AND_TOOLS |
| Tests run | TEST_RESULTS (date, commit, suite, counts), TEST_PLAN coverage |
| Security review | SECURITY_AUDIT |
| Performance measurement | PERFORMANCE_REPORT |
| Any merged milestone | CHANGELOG, PROJECT_STATUS, TASK_TRACKER, KNOWN_ISSUES |
| Staging release | DEPLOYMENT_GUIDE, RELEASE_CHECKLIST, FINAL_HANDOVER (M6) |
