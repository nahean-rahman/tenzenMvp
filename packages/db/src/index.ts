import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/client";

export { PrismaClient };
export * from "./generated/client";

const globalForPrisma = globalThis as unknown as { __tenzenPrisma?: PrismaClient };

function create(url?: string): PrismaClient {
  const connectionString = url ?? process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is not set");
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
}

/** A separate client for another database (tests that need an isolated database). Caller disconnects. */
export function createDb(url: string): PrismaClient {
  return create(url);
}

/** Lazy singleton so importing the package never connects or throws at import time. */
export function getDb(url?: string): PrismaClient {
  globalForPrisma.__tenzenPrisma ??= create(url);
  return globalForPrisma.__tenzenPrisma;
}

export * from "./ids";
export * from "./audit";
