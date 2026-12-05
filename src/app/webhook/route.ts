// POST /webhook — Stripe sends events here. The signature is verified on the raw body before
// anything else is read.

import { getDb } from "@/lib/db";
import { handleStripeEvent, verifyStripeEvent } from "@/lib/payments";
import { getStripe, getWebhookSecret } from "@/lib/stripe";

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

  const result = handleStripeEvent(getDb(), event);
  console.log(`Webhook ${event.type} ${event.id}: ${result.outcome}`);
  // A rejected payment is still a delivered event; it is logged for a human, so Stripe need not retry.
  return Response.json({ received: true, outcome: result.outcome });
}
