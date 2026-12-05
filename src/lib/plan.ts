// The subscription plan. Example values, made up for the demo.

import type Stripe from "stripe";
import { dollars } from "./pricing";

export const PLAN = {
  lookupKey: "agency_plan_monthly_v1",
  name: "Agency plan",
  priceCents: 19900,
  currency: "usd" as const,
  creditsPerPeriod: 5,
  // One credit covers one order of automatic uses (no TV, film, exclusive or political)
  // whose list price is at most this.
  maxListCentsPerCredit: 15000,
};

export const PLAN_DESCRIPTION =
  `Music licensing subscription: ${PLAN.creditsPerPeriod} licence credits per month for synchronisation licences ` +
  `from our catalogue of Indian composers (${dollars(PLAN.priceCents)}/month).`;

// Finds the plan's recurring price by lookup key, creating product and price the first time.
export async function ensurePlanPrice(stripe: Stripe): Promise<string> {
  const found = await stripe.prices.list({ lookup_keys: [PLAN.lookupKey], active: true, limit: 1 });
  if (found.data[0]) return found.data[0].id;
  const price = await stripe.prices.create(
    {
      currency: PLAN.currency,
      unit_amount: PLAN.priceCents,
      recurring: { interval: "month" },
      lookup_key: PLAN.lookupKey,
      product_data: { name: `${PLAN.name}: ${PLAN.creditsPerPeriod} licence credits per month` },
    },
    { idempotencyKey: `plan-price-${PLAN.lookupKey}` },
  );
  return price.id;
}
