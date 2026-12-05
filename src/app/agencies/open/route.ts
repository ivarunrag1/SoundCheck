// Opens (creating if needed) the account for an agency name, then redirects to its page.

import { redirect } from "next/navigation";
import { getOrCreateAgency } from "@/lib/credits";
import { getDb } from "@/lib/db";

export async function GET(req: Request) {
  const name = new URL(req.url).searchParams.get("name")?.trim();
  if (!name) return new Response("Missing agency name", { status: 400 });
  redirect(`/agencies/${(await getOrCreateAgency(await getDb(), name)).id}`);
}
