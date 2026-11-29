# Seed data

CLAUDE.md names `database/seed/` as the home of seed data. The seed **source** lives in
`packages/db/seed/` so it can import the Prisma client and shared schemas; this folder is the
documented pointer.

- Run: `pnpm db:seed` (runs against a database prepared by `scripts/with-db.mjs`, or `DATABASE_URL`).
- All seed data is fictional (spec 11): invented names, no real people, companies, emails or phone numbers.
- Seed code never ships in a production code path and is never run against production.
