// Agencies, subscriptions and the licence-credit ledger. Credits are granted only from verified
// invoice.paid webhooks and spent only by the release service.

import { logEvent, type DB } from "./db";
import { newId, now } from "./ids";
import { getOrder, getOrderForUpdate, hashTerms, quoteForOrder, termsOf, validateBillingAddress } from "./orders";
import { getProject } from "./projects";
import { PLAN } from "./plan";
import { dollars } from "./pricing";
import type { BillingAddress, Order } from "./types";

export interface Agency {
  id: string;
  name: string;
  stripeCustomerId: string | null;
  billingName: string | null;
  billingAddress: BillingAddress | null;
}

interface AgencyRow {
  id: string;
  name: string;
  stripe_customer_id: string | null;
  billing_name: string | null;
  billing_address_json: string | null;
}

const fromRow = (r: AgencyRow): Agency => ({
  id: r.id,
  name: r.name,
  stripeCustomerId: r.stripe_customer_id,
  billingName: r.billing_name,
  billingAddress: r.billing_address_json ? JSON.parse(r.billing_address_json) : null,
});

export async function getAgency(db: DB, id: string): Promise<Agency | null> {
  const r = await db.one<AgencyRow>("SELECT * FROM agencies WHERE id = $1", [id]);
  return r ? fromRow(r) : null;
}

export async function findAgencyByName(db: DB, name: string): Promise<Agency | null> {
  const r = await db.one<AgencyRow>("SELECT * FROM agencies WHERE lower(name) = lower($1)", [name.trim()]);
  return r ? fromRow(r) : null;
}

export async function findAgencyByCustomer(db: DB, customerId: string): Promise<Agency | null> {
  const r = await db.one<AgencyRow>("SELECT * FROM agencies WHERE stripe_customer_id = $1", [customerId]);
  return r ? fromRow(r) : null;
}

export async function getOrCreateAgency(db: DB, name: string): Promise<Agency> {
  const existing = await findAgencyByName(db, name);
  if (existing) return existing;
  // Two first visits at once: the unique name index keeps one row, the other insert does nothing.
  await db.run("INSERT INTO agencies (id, name, created_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING", [newId("agy"), name.trim(), now()]);
  return (await findAgencyByName(db, name))!;
}

export async function setAgencyBilling(db: DB, id: string, billingName: string, address: BillingAddress): Promise<void> {
  await db.run("UPDATE agencies SET billing_name = $1, billing_address_json = $2 WHERE id = $3", [billingName.trim(), JSON.stringify(address), id]);
}

export async function setAgencyCustomer(db: DB, id: string, customerId: string): Promise<void> {
  await db.run("UPDATE agencies SET stripe_customer_id = $1 WHERE id = $2", [customerId, id]);
}

export interface SubscriptionRecord {
  id: string;
  agencyId: string;
  status: string;
  currentPeriodEnd: string | null;
}

export async function upsertSubscription(db: DB, s: SubscriptionRecord): Promise<void> {
  await db.run(
    `INSERT INTO subscriptions (id, agency_id, status, current_period_end, updated_at) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status,
       current_period_end = COALESCE(EXCLUDED.current_period_end, subscriptions.current_period_end), updated_at = EXCLUDED.updated_at`,
    [s.id, s.agencyId, s.status, s.currentPeriodEnd, now()],
  );
}

export async function listSubscriptions(db: DB, agencyId: string): Promise<SubscriptionRecord[]> {
  const rows = await db.query<{ id: string; agency_id: string; status: string; current_period_end: string | null }>(
    "SELECT * FROM subscriptions WHERE agency_id = $1 ORDER BY updated_at DESC",
    [agencyId],
  );
  return rows.map((r) => ({ id: r.id, agencyId: r.agency_id, status: r.status, currentPeriodEnd: r.current_period_end }));
}

// Active means Stripe says active (or trialing) and the paid period has not ended.
export async function activeSubscription(db: DB, agencyId: string, at: string = now()): Promise<SubscriptionRecord | null> {
  return (
    (await listSubscriptions(db, agencyId)).find(
      (s) => (s.status === "active" || s.status === "trialing") && (!s.currentPeriodEnd || s.currentPeriodEnd > at),
    ) ?? null
  );
}

export async function creditBalance(db: DB, agencyId: string): Promise<number> {
  const r = await db.one<{ n: number }>("SELECT COALESCE(SUM(delta), 0)::int AS n FROM credit_ledger WHERE agency_id = $1", [agencyId]);
  return r?.n ?? 0;
}

export async function listLedger(db: DB, agencyId: string, limit = 20) {
  return db.query<{ delta: number; reason: string; source: string; order_id: string | null; created_at: string }>(
    "SELECT delta, reason, source, order_id, created_at FROM credit_ledger WHERE agency_id = $1 ORDER BY id DESC LIMIT $2",
    [agencyId, limit],
  );
}

// Returns false if this source already granted (repeated webhooks are harmless).
export async function grantCredits(db: DB, agencyId: string, credits: number, reason: string, source: string): Promise<boolean> {
  const n = await db.run(
    "INSERT INTO credit_ledger (agency_id, delta, reason, source, created_at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (source) DO NOTHING",
    [agencyId, credits, reason, source, now()],
  );
  return n === 1;
}

export async function creditSpentFor(db: DB, orderId: string): Promise<boolean> {
  return (await db.one("SELECT 1 FROM credit_ledger WHERE source = $1", [`order:${orderId}`])) !== undefined;
}

export type Check = { ok: true } | { ok: false; reason: string };

// What one credit covers. Anything else is paid for with Checkout.
export function creditCovers(o: Pick<Order, "uses" | "durationMonths" | "exclusive" | "political">): Check {
  const q = quoteForOrder(o);
  if (q.requiresHuman) return { ok: false, reason: `Credits do not cover this order: ${q.humanReasons.join("; ")}` };
  if (q.listCents > PLAN.maxListCentsPerCredit) {
    return { ok: false, reason: `Credits cover orders up to ${dollars(PLAN.maxListCentsPerCredit)} list price; this one is ${dollars(q.listCents)}` };
  }
  return { ok: true };
}

// The buyer approves using one credit instead of paying. Locks the terms like a normal acceptance;
// the release service then re-checks everything and deducts the credit as it issues the licence.
export async function acceptWithCredit(db: DB, orderId: string, buyerName: string, address: BillingAddress): Promise<Order> {
  const order = await getOrder(db, orderId);
  if (!order) throw new Error("Order not found");
  if (order.termsLockedAt) throw new Error("This order's terms are already locked");
  const covers = creditCovers(order);
  if (!covers.ok) throw new Error(covers.reason);
  if (order.status !== "draft" && order.status !== "offered") throw new Error(`Order is ${order.status}; a credit cannot be used`);
  const agency = await findAgencyByName(db, (await getProject(db, order.projectId))!.agencyName);
  if (!agency || !(await activeSubscription(db, agency.id))) throw new Error("Your agency has no active subscription");
  if ((await creditBalance(db, agency.id)) < 1) throw new Error("No licence credits left");
  if (!buyerName.trim()) throw new Error("Buyer name is required");
  const addrErr = validateBillingAddress(address);
  if (addrErr) throw new Error(addrErr);

  const listCents = quoteForOrder(order).listCents;
  const t = now();
  await db.tx(async (tx) => {
    const locked = await getOrderForUpdate(tx, orderId);
    if (!locked || locked.termsLockedAt || (locked.status !== "draft" && locked.status !== "offered")) {
      throw new Error("The order changed. Please reload and try again.");
    }
    await tx.run("UPDATE orders SET kind = 'credit', price_cents = $1, price_reason = $2, updated_at = $3 WHERE id = $4", [
      listCents,
      `Covered by one licence credit (list price ${dollars(listCents)})`,
      t,
      orderId,
    ]);
    const hash = hashTerms(termsOf((await getOrder(tx, orderId))!));
    await tx.run(
      `UPDATE orders SET status = 'accepted', buyer_name = $1, billing_country = $2, billing_address_json = $3,
         terms_hash = $4, terms_locked_at = $5, buyer_approved_at = $6, updated_at = $7 WHERE id = $8`,
      [buyerName.trim(), address.country, JSON.stringify(address), hash, t, t, t, orderId],
    );
    await tx.run("INSERT INTO price_log (order_id, price_cents, reason, actor, created_at) VALUES ($1, $2, $3, $4, $5)", [
      orderId,
      listCents,
      "Buyer chose to use one licence credit",
      "buyer",
      t,
    ]);
    await logEvent(tx, orderId, "buyer_accepted_credit", { agencyId: agency.id, termsHash: hash });
  });
  return (await getOrder(db, orderId))!;
}
