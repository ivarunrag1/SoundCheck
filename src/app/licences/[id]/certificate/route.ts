import { ensureCertificate } from "@/lib/certificate";
import { getDb } from "@/lib/db";
import { getLicence } from "@/lib/release";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const db = await getDb();
  if (!(await getLicence(db, id))) return new Response("Not found", { status: 404 });
  const pdf = await ensureCertificate(db, id);
  const disposition = new URL(req.url).searchParams.has("download") ? "attachment" : "inline";
  return new Response(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${disposition}; filename="licence-${id}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}
