// Agencies, subscriptions and the licence-credit ledger. Credits are granted only from verified
// invoice.paid webhooks and spent only by the release service.

import { logEvent, type DB } from "./db";
import { newId, now } from "./ids";
import { getOrder, hashTerms, quoteForOrder, termsOf, validateBillingAddress } from "./orders";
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

export function getAgency(db: DB, id: string): Agency | null {
  const r = db.prepare("SELECT * FROM agencies WHERE id = ?").get(id) as AgencyRow | undefined;
  return r ? fromRow(r) : null;
}

export function findAgencyByName(db: DB, name: string): Agency | null {
  const r = db.prepare("SELECT * FROM agencies WHERE name = ? COLLATE NOCASE").get(name.trim()) as AgencyRow | undefined;
  return r ? fromRow(r) : null;
}

export function findAgencyByCustomer(db: DB, customerId: string): Agency | null {
  const r = db.prepare("SELECT * FROM agencies WHERE stripe_customer_id = ?").get(customerId) as AgencyRow | undefined;
  return r ? fromRow(r) : null;
}

export function getOrCreateAgency(db: DB, name: string): Agency {
  const existing = findAgencyByName(db, name);
  if (existing) return existing;
  const id = newId("agy");
  db.prepare("INSERT INTO agencies (id, name, created_at) VALUES (?, ?, ?)").run(id, name.trim(), now());
  return getAgency(db, id)!;
}

export function setAgencyBilling(db: DB, id: string, billingName: string, address: BillingAddress): void {
  db.prepare("UPDATE agencies SET billing_name = ?, billing_address_json = ? WHERE id = ?").run(billingName.trim(), JSON.stringify(address), id);
}

export function setAgencyCustomer(db: DB, id: string, customerId: string): void {
  db.prepare("UPDATE agencies SET stripe_customer_id = ? WHERE id = ?").run(customerId, id);
}

export interface SubscriptionRecord {
  id: string;
  agencyId: string;
  status: string;
  currentPeriodEnd: string | null;
}

export function upsertSubscription(db: DB, s: SubscriptionRecord): void {
  db.prepare(
    `INSERT INTO subscriptions (id, agency_id, status, current_period_end, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET status = excluded.status,
       current_period_end = COALESCE(excluded.current_period_end, subscriptions.current_period_end), updated_at = excluded.updated_at`,
  ).run(s.id, s.agencyId, s.status, s.currentPeriodEnd, now());
}

export function listSubscriptions(db: DB, agencyId: string): SubscriptionRecord[] {
  return (
    db.prepare("SELECT * FROM subscriptions WHERE agency_id = ? ORDER BY updated_at DESC").all(agencyId) as {
      id: string;
      agency_id: string;
      status: string;
      current_period_end: string | null;
    }[]
  ).map((r) => ({ id: r.id, agencyId: r.agency_id, status: r.status, currentPeriodEnd: r.current_period_end }));
}

// Active means Stripe says active (or trialing) and the paid period has not ended.
export function activeSubscription(db: DB, agencyId: string, at: string = now()): SubscriptionRecord | null {
  return (
    listSubscriptions(db, agencyId).find(
      (s) => (s.status === "active" || s.status === "trialing") && (!s.currentPeriodEnd || s.currentPeriodEnd > at),
    ) ?? null
  );
}

export function creditBalance(db: DB, agencyId: string): number {
  const r = db.prepare("SELECT COALESCE(SUM(delta), 0) AS n FROM credit_ledger WHERE agency_id = ?").get(agencyId) as { n: number };
  return r.n;
}

export function listLedger(db: DB, agencyId: string, limit = 20) {
  return db
    .prepare("SELECT delta, reason, source, order_id, created_at FROM credit_ledger WHERE agency_id = ? ORDER BY id DESC LIMIT ?")
    .all(agencyId, limit) as { delta: number; reason: string; source: string; order_id: string | null; created_at: string }[];
}

// Returns false if this source already granted (repeated webhooks are harmless).
export function grantCredits(db: DB, agencyId: string, credits: number, reason: string, source: string): boolean {
  const r = db
    .prepare("INSERT INTO credit_ledger (agency_id, delta, reason, source, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(source) DO NOTHING")
    .run(agencyId, credits, reason, source, now());
  return r.changes === 1;
}

export function creditSpentFor(db: DB, orderId: string): boolean {
  return db.prepare("SELECT 1 FROM credit_ledger WHERE source = ?").get(`order:${orderId}`) !== undefined;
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
export function acceptWithCredit(db: DB, orderId: string, buyerName: string, address: BillingAddress): Order {
  const order = getOrder(db, orderId);
  if (!order) throw new Error("Order not found");
  if (order.termsLockedAt) throw new Error("This order's terms are already locked");
  const covers = creditCovers(order);
  if (!covers.ok) throw new Error(covers.reason);
  if (order.status !== "draft" && order.status !== "offered") throw new Error(`Order is ${order.status}; a credit cannot be used`);
  const agency = findAgencyByName(db, getProject(db, order.projectId)!.agencyName);
  if (!agency || !activeSubscription(db, agency.id)) throw new Error("Your agency has no active subscription");
  if (creditBalance(db, agency.id) < 1) throw new Error("No licence credits left");
  if (!buyerName.trim()) throw new Error("Buyer name is required");
  const addrErr = validateBillingAddress(address);
  if (addrErr) throw new Error(addrErr);

  const listCents = quoteForOrder(order).listCents;
  const t = now();
  db.transaction(() => {
    db.prepare(
      `UPDATE orders SET kind = 'credit', price_cents = ?, price_reason = ?, updated_at = ? WHERE id = ?`,
    ).run(listCents, `Covered by one licence credit (list price ${dollars(listCents)})`, t, orderId);
    const updated = getOrder(db, orderId)!;
    const hash = hashTerms(termsOf(updated));
    db.prepare(
      `UPDATE orders SET status = 'accepted', buyer_name = ?, billing_country = ?, billing_address_json = ?,
         terms_hash = ?, terms_locked_at = ?, buyer_approved_at = ?, updated_at = ? WHERE id = ?`,
    ).run(buyerName.trim(), address.country, JSON.stringify(address), hash, t, t, t, orderId);
    db.prepare("INSERT INTO price_log (order_id, price_cents, reason, actor, created_at) VALUES (?, ?, ?, ?, ?)").run(
      orderId,
      listCents,
      "Buyer chose to use one licence credit",
      "buyer",
      t,
    );
    logEvent(db, orderId, "buyer_accepted_credit", { agencyId: agency.id, termsHash: hash });
  })();
  return getOrder(db, orderId)!;
}
