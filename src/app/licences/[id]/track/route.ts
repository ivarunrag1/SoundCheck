// Full track download. Served only for an issued licence; previews stay at 8 seconds.

import fs from "node:fs";
import path from "node:path";
import { getDb, getTrack } from "@/lib/db";
import { getLicence } from "@/lib/release";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const db = getDb();
  const licence = getLicence(db, id);
  if (!licence) return new Response("Not found", { status: 404 });
  const track = getTrack(db, licence.trackId);
  if (!track) return new Response("Not found", { status: 404 });

  const file = fs.readFileSync(path.join(process.cwd(), "storage", "tracks", path.basename(track.filePath)));
  const name = `${track.title.replace(/[^\w]+/g, "-")}-${licence.id}.wav`;
  return new Response(file, {
    headers: { "Content-Type": "audio/wav", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" },
  });
}
