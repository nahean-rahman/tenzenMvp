# Security policy

- Report vulnerabilities privately to the Tenzen founders (do not open public issues). <!-- founder: add the security contact address at kickoff -->
- V1 runs on staging only. Staging uses fictional data, sandbox integrations and `noindex`.
- Controls:
  - Server-side role and ownership checks on every endpoint.
  - Mandatory 2FA for staff, with a 30-minute session timeout.
  - Audit logs on every state change.
  - Upload validation with private storage.
  - Secrets only in Vercel and GitHub secret stores.
  - Dependency, secret and CodeQL scanning in CI.
  - Agent guard hooks that block production actions.
- Audit history: `docs/SECURITY_AUDIT.md`.
