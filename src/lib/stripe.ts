import Stripe from "stripe";

let client: Stripe | null = null;

// Sandbox only: refuse to start with anything but a test key.
export function getStripe(): Stripe {
  if (client) return client;
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error("STRIPE_SECRET_KEY is not set in .env.local");
  if (!key.startsWith("sk_test_") && !key.startsWith("rk_test_")) {
    throw new Error("Only Stripe test keys are allowed (sk_test_…)");
  }
  client = new Stripe(key);
  return client;
}

export function getWebhookSecret(): string {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) throw new Error("STRIPE_WEBHOOK_SECRET is not set in .env.local");
  return secret;
}

export function appUrl(): string {
  return process.env.APP_URL ?? "http://localhost:4242";
}
