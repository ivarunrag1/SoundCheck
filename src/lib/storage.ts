// File storage: a private Vercel Blob store when one is connected, otherwise ./storage on disk.
// Paths are store-relative, e.g. "tracks/trk_x.wav" or "certificates/lic_x.pdf".

import fs from "node:fs";
import path from "node:path";

export function blobEnabled(): boolean {
  return !!(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
}

const localPath = (pathname: string) => path.join(process.cwd(), "storage", ...pathname.split("/").map((p) => path.basename(p)));

export async function putFile(pathname: string, data: Uint8Array, contentType: string): Promise<void> {
  if (blobEnabled()) {
    const { put } = await import("@vercel/blob");
    await put(pathname, Buffer.from(data), { access: "private", contentType, addRandomSuffix: false, allowOverwrite: true });
    return;
  }
  const file = localPath(pathname);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
}

export async function getFile(pathname: string): Promise<Buffer | null> {
  if (blobEnabled()) {
    const { get } = await import("@vercel/blob");
    const result = await get(pathname, { access: "private" });
    if (!result || result.statusCode !== 200) return null;
    return Buffer.from(await new Response(result.stream).arrayBuffer());
  }
  const file = localPath(pathname);
  return fs.existsSync(file) ? fs.readFileSync(file) : null;
}

export async function fileExists(pathname: string): Promise<boolean> {
  if (blobEnabled()) {
    const { head } = await import("@vercel/blob");
    try {
      await head(pathname);
      return true;
    } catch {
      return false;
    }
  }
  return fs.existsSync(localPath(pathname));
}
