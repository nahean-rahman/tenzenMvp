import type { NextConfig } from "next";

const config: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  transpilePackages: ["@tenzen/db", "@tenzen/shared", "@tenzen/ui"],
  serverExternalPackages: ["pg", "@prisma/adapter-pg"],
};

export default config;
