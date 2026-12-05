import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["better-sqlite3"],
  // Campaign videos are uploaded through a server action.
  experimental: { serverActions: { bodySizeLimit: "100mb" } },
};

export default nextConfig;
