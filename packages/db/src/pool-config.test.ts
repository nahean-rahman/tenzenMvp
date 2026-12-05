// T4-43 (security M4 L-6, review M4 N-1): how the UTC pin and the statement_timeout backstop reach a connection, and
// the bounded wait for a free pool connection. Pure: builds the pg pool configuration, connects nothing.
import { describe, expect, it } from "vitest";
import { POOL_CONNECTION_TIMEOUT_MS, SESSION_TIME_ZONE, isPooledUrl, migrationUrl, poolConfig } from "./index";

const DIRECT = "postgresql://app:pw@ep-cool-fog-123456.eu-central-1.aws.neon.tech/neondb?sslmode=require";
const POOLED = "postgresql://app:pw@ep-cool-fog-123456-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require";

describe("poolConfig", () => {
  it("recognises Neon's pooled host", () => {
    expect(isPooledUrl(POOLED)).toBe(true);
    expect(isPooledUrl(DIRECT)).toBe(false);
    expect(isPooledUrl("postgresql://localhost:54329/x")).toBe(false);
    expect(isPooledUrl("not a url")).toBe(false);
  });

  it("direct connection: startup options (applied before the first query, kept by RESET ALL), no extra SET", () => {
    const { config, onConnectSql } = poolConfig(DIRECT, { statementTimeoutMs: 5000 });
    expect(config.options).toBe(`-c TimeZone=${SESSION_TIME_ZONE} -c statement_timeout=5000`);
    expect(onConnectSql).toBeNull();
    // Seed, tests and tools (no budget) opt out of the role-level default explicitly (T6-08).
    expect(poolConfig(DIRECT).config.options).toBe("-c TimeZone=UTC -c statement_timeout=0");
  });

  it("pooled endpoint: no startup parameter (PgBouncer refuses them); SETs run when a connection opens", () => {
    const { config, onConnectSql } = poolConfig(POOLED, { statementTimeoutMs: 5000 });
    expect(config.options).toBeUndefined();
    expect(onConnectSql).toBe("SET statement_timeout = 5000; SET TIME ZONE 'UTC'");
    // No `SET statement_timeout = 0` for tools here: it would leak onto a server connection the app shares (T6-08).
    expect(poolConfig(POOLED).onConnectSql).toBe("SET TIME ZONE 'UTC'");
  });

  it("every pool bounds the wait for a free connection; a bad timeout is refused", () => {
    expect(POOL_CONNECTION_TIMEOUT_MS).toBe(10_000);
    for (const url of [DIRECT, POOLED]) expect(poolConfig(url).config.connectionTimeoutMillis).toBe(POOL_CONNECTION_TIMEOUT_MS);
    expect(() => poolConfig(DIRECT, { statementTimeoutMs: 0 })).toThrow();
    expect(() => poolConfig(DIRECT, { statementTimeoutMs: 1.5 })).toThrow();
  });
});

describe("migrationUrl (T6-08): the Prisma CLI is exempt from the role-level statement_timeout", () => {
  it("adds -c statement_timeout=0 to a direct URL and keeps its other parameters", () => {
    const u = new URL(migrationUrl(DIRECT));
    expect(u.searchParams.get("options")).toBe("-c statement_timeout=0");
    expect(u.searchParams.get("sslmode")).toBe("require");
    expect(u.hostname).toBe(new URL(DIRECT).hostname);
    expect(new URL(migrationUrl("postgresql://postgres:postgres@localhost:54329/tenzen_dev")).searchParams.get("options")).toBe(
      "-c statement_timeout=0",
    );
  });

  it("keeps existing options (Neon endpoint=…) and an explicit statement_timeout", () => {
    const withEndpoint = `${DIRECT}&options=endpoint%3Dep-cool-fog-123456`;
    expect(new URL(migrationUrl(withEndpoint)).searchParams.get("options")).toBe("endpoint=ep-cool-fog-123456 -c statement_timeout=0");
    const explicit = `${DIRECT}&options=-c%20statement_timeout%3D60000`;
    expect(migrationUrl(explicit)).toBe(explicit);
  });

  it("leaves a pooled or unparsable URL unchanged (PgBouncer refuses startup parameters)", () => {
    expect(migrationUrl(POOLED)).toBe(POOLED);
    expect(migrationUrl("not a url")).toBe("not a url");
  });
});
