// Full track download. Served only for an issued licence; previews stay at 8 seconds.

import { getDb, getTrack } from "@/lib/db";
import { getLicence } from "@/lib/release";
import { getFile } from "@/lib/storage";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const db = await getDb();
  const licence = await getLicence(db, id);
  if (!licence) return new Response("Not found", { status: 404 });
  const track = await getTrack(db, licence.trackId);
  const file = track ? await getFile(track.filePath) : null;
  if (!track || !file) return new Response("Not found", { status: 404 });

  const name = `${track.title.replace(/[^\w]+/g, "-")}-${licence.id}.wav`;
  return new Response(new Uint8Array(file), {
    headers: { "Content-Type": "audio/wav", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" },
  });
}
