import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // PGlite (local dev and tests) ships WebAssembly that must not be bundled.
  serverExternalPackages: ["@electric-sql/pglite"],
  // Local video uploads go through a server action; on Vercel they go straight to Blob.
  experimental: { serverActions: { bodySizeLimit: "100mb" } },
};

export default nextConfig;
