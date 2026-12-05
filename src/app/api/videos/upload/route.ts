// Issues short-lived tokens so the browser can upload a campaign video straight to Vercel Blob,
// avoiding the request size limit on server functions. Only videos, only under videos/.

import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";

const MAX_BYTES = 500 * 1024 * 1024;

export async function POST(request: Request) {
  const body = (await request.json()) as HandleUploadBody;
  try {
    const result = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async (pathname) => {
        if (!pathname.startsWith("videos/")) throw new Error("Uploads must go under videos/");
        return { allowedContentTypes: ["video/*"], maximumSizeInBytes: MAX_BYTES, addRandomSuffix: true };
      },
      onUploadCompleted: async () => {},
    });
    return Response.json(result);
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: 400 });
  }
}
