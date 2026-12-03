// T4-43 (security M4 L-6, review M4 N-1): how the UTC pin and the statement_timeout backstop reach a connection, and
// the bounded wait for a free pool connection. Pure: builds the pg pool configuration, connects nothing.
import { describe, expect, it } from "vitest";
import { POOL_CONNECTION_TIMEOUT_MS, SESSION_TIME_ZONE, isPooledUrl, poolConfig } from "./index";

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
    expect(poolConfig(DIRECT).config.options).toBe("-c TimeZone=UTC");
  });

  it("pooled endpoint: no startup parameter (PgBouncer refuses them); SETs run when a connection opens", () => {
    const { config, onConnectSql } = poolConfig(POOLED, { statementTimeoutMs: 5000 });
    expect(config.options).toBeUndefined();
    expect(onConnectSql).toBe("SET statement_timeout = 5000; SET TIME ZONE 'UTC'");
    expect(poolConfig(POOLED).onConnectSql).toBe("SET TIME ZONE 'UTC'");
  });

  it("every pool bounds the wait for a free connection; a bad timeout is refused", () => {
    expect(POOL_CONNECTION_TIMEOUT_MS).toBe(10_000);
    for (const url of [DIRECT, POOLED]) expect(poolConfig(url).config.connectionTimeoutMillis).toBe(POOL_CONNECTION_TIMEOUT_MS);
    expect(() => poolConfig(DIRECT, { statementTimeoutMs: 0 })).toThrow();
    expect(() => poolConfig(DIRECT, { statementTimeoutMs: 1.5 })).toThrow();
  });
});
