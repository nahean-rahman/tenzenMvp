import type { NextConfig } from "next";
import { securityHeaders } from "./src/security-headers";

const config: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  transpilePackages: ["@tenzen/db", "@tenzen/shared", "@tenzen/ui"],
  serverExternalPackages: ["pg", "@prisma/adapter-pg"],
  // Review M0 security M-5: CSP (framing/base/object/form), XFO, Referrer-Policy, nosniff, Permissions-Policy and,
  // on staging/production, HSTS, for every page, API route, asset and error response.
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders() }];
  },
};

export default config;
