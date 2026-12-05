// POST /webhook — Stripe sends events here. The signature is verified on the raw body before
// anything else is read.

import { ensureCertificate } from "@/lib/certificate";
import { getDb } from "@/lib/db";
import { verifyStripeEvent } from "@/lib/payments";
import { getStripe, getWebhookSecret } from "@/lib/stripe";
import { processStripeEvent } from "@/lib/webhook";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const rawBody = await req.text();
  let event;
  try {
    event = verifyStripeEvent(getStripe(), rawBody, req.headers.get("stripe-signature"), getWebhookSecret());
  } catch (err) {
    console.warn("Rejected webhook:", err instanceof Error ? err.message : err);
    return new Response("Invalid signature", { status: 400 });
  }

  const db = await getDb();
  const { result, release } = await processStripeEvent(db, event);
  console.log(`Webhook ${event.type} ${event.id}: ${result.outcome}`);
  if (release?.ok) {
    await ensureCertificate(db, release.licence.id).catch((err) => console.error("Certificate failed:", err));
    console.log(`Licence ${release.licence.id}${release.alreadyIssued ? " (already issued)" : " issued"}`);
  } else if (release) {
    console.warn(`Release blocked: ${release.failures.join("; ")}`);
  }
  // A rejected payment is still a delivered event; it is logged for a human, so Stripe need not retry.
  return Response.json({ received: true, outcome: result.outcome });
}
