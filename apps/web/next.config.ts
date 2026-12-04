import type { NextConfig } from "next";
import { securityHeaders } from "./src/security-headers";

const config: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  transpilePackages: ["@tenzen/db", "@tenzen/shared", "@tenzen/ui"],
  experimental: {
    // Perf M5 P1 (T5-28, docs/reviews/M5/performance.md finding 1): the root not-found and error boundaries are
    // sibling chunk groups of the (marketplace) layout, so every public route loads all three. With Turbopack's
    // default 50 KB minChunkSize the shell's small shared modules (shell API client, nav config, Radix choice/tabs,
    // status labels, icons) were merged differently into each group's own chunk and shipped two or three times
    // (~45-55 KB gzip duplicated per public route). A 10 KB floor keeps those modules in shared chunks: public
    // first-load JS -26 to -32 KB gzip, at the cost of ~16 more (parallel, cacheable) script requests per route.
    // Measured with scripts/bundle-budget.mjs; re-measure before changing.
    turbopackChunking: { minChunkSize: 10_000 },
  },
  serverExternalPackages:["pg", "@prisma/adapter-pg"],
  // Review M0 security M-5: CSP (framing/base/object/form), XFO, Referrer-Policy, nosniff, Permissions-Policy and,
  // on staging/production, HSTS, for every page, API route, asset and error response.
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders() }];
  },
};

export default config;
