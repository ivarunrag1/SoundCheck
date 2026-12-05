// Creates the tables and loads the catalogue. Runs during the Vercel build (against Neon and
// Blob) and via `npm run seed` locally. Locally, stop `npm run dev` first: PGlite allows one process.

import { applySchema, getDb } from "../src/lib/db";
import { seedCatalogue } from "../src/lib/seed";
import { blobEnabled } from "../src/lib/storage";

if (process.argv.includes("--vercel-only") && !process.env.VERCEL) {
  console.log("setup: not on Vercel, skipping (local dev sets itself up on first request)");
  process.exit(0);
}

const db = await getDb();
await applySchema(db);
const n = await seedCatalogue(db);
console.log(
  `setup: schema ready, ${n} tracks seeded into ${process.env.DATABASE_URL ? "Neon" : "local PGlite"}; audio in ${blobEnabled() ? "Vercel Blob" : "./storage"}`,
);
process.exit(0);
