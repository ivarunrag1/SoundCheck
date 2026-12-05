// Serves the first few seconds of a track. The full file is only released with a licence.

import { getDb, getTrack } from "@/lib/db";
import { getFile } from "@/lib/storage";

const PREVIEW_SEC = 8;

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const track = await getTrack(await getDb(), id);
  if (!track) return new Response("Not found", { status: 404 });
  const wav = await getFile(track.filePath);
  if (!wav) return new Response("Audio not found", { status: 404 });

  const byteRate = wav.readUInt32LE(28);
  const dataLen = Math.min(wav.readUInt32LE(40), byteRate * PREVIEW_SEC);
  const out = Buffer.concat([wav.subarray(0, 44), wav.subarray(44, 44 + dataLen)]);
  out.writeUInt32LE(36 + dataLen, 4);
  out.writeUInt32LE(dataLen, 40);

  return new Response(new Uint8Array(out), { headers: { "Content-Type": "audio/wav", "Cache-Control": "private, max-age=3600" } });
}
