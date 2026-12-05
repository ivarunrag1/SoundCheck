import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  // The first test in each file starts an in-memory Postgres, which can take a few seconds
  // when all files start at once.
  test: { include: ["tests/**/*.test.ts"], testTimeout: 30_000 },
});
