// What POST /webhook does with a verified event: record it, then hand any paid order to the
// release service. Kept out of the route so tests run exactly this sequence.

import type Stripe from "stripe";
import type { DB } from "./db";
import { handleStripeEvent, type EventOutcome } from "./payments";
import { releaseOrder, type ReleaseResult } from "./release";

export async function processStripeEvent(db: DB, event: Stripe.Event): Promise<{ result: EventOutcome; release: ReleaseResult | null }> {
  const result = await handleStripeEvent(db, event);
  // The release service re-checks every rule itself; it never trusts this caller.
  const release = result.outcome === "paid" || result.outcome === "already_paid" ? await releaseOrder(db, result.orderId) : null;
  return { result, release };
}
