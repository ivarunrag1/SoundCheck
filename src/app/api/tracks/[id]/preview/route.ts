// Serves the first few seconds of a track. The full file is only released with a licence.

import fs from "node:fs";
import path from "node:path";
import { getDb } from "@/lib/db";

const PREVIEW_SEC = 8;

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const row = getDb().prepare("SELECT file_path FROM tracks WHERE id = ?").get(id) as { file_path: string } | undefined;
  if (!row) return new Response("Not found", { status: 404 });

  const wav = fs.readFileSync(path.join(process.cwd(), "storage", "tracks", path.basename(row.file_path)));
  const byteRate = wav.readUInt32LE(28);
  const dataLen = Math.min(wav.readUInt32LE(40), byteRate * PREVIEW_SEC);
  const out = Buffer.concat([wav.subarray(0, 44), wav.subarray(44, 44 + dataLen)]);
  out.writeUInt32LE(36 + dataLen, 4);
  out.writeUInt32LE(dataLen, 40);

  return new Response(out, { headers: { "Content-Type": "audio/wav", "Cache-Control": "no-store" } });
}
