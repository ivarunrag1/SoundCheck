// The order record: the structured hand-over between agents. Every write goes through here,
// and every rule is checked here, so no agent prompt can change the outcome.

import { createHash } from "node:crypto";
import { getComposer, getTrack, logEvent, type DB } from "./db";
import { newId, now } from "./ids";
import { buildLadder } from "./ladder";
import { checkOfferPrice, dollars, quote, PRICE_TABLE, type Quote } from "./pricing";
import { getProject, isRepeatAgency } from "./projects";
import { permissionCovers } from "./rules";
import type { BillingAddress, DurationMonths, Order, OrderKind, OrderTerms, Use } from "./types";

interface OrderRow {
  id: string;
  project_id: string;
  track_id: string;
  parent_order_id: string | null;
  kind: OrderKind;
  status: Order["status"];
  uses_json: string;
  duration_months: number;
  start_date: string | null;
  exclusive: number;
  political: number;
  buyer_name: string | null;
  billing_country: string | null;
  billing_address_json: string | null;
  description: string | null;
  price_cents: number | null;
  currency: "usd";
  price_reason: string | null;
  terms_hash: string | null;
  terms_locked_at: string | null;
  buyer_approved_at: string | null;
  stripe_checkout_session_id: string | null;
  ladder_json: string | null;
  ladder_ref: string | null;
  stripe_customer_id: string | null;
  stripe_payment_intent_id: string | null;
  amount_paid_cents: number | null;
  currency_paid: string | null;
  paid_at: string | null;
  created_at: string;
  updated_at: string;
}

function fromRow(r: OrderRow): Order {
  return {
    id: r.id,
    projectId: r.project_id,
    trackId: r.track_id,
    parentOrderId: r.parent_order_id,
    kind: r.kind,
    status: r.status,
    uses: JSON.parse(r.uses_json),
    durationMonths: r.duration_months as DurationMonths,
    startDate: r.start_date,
    exclusive: r.exclusive === 1,
    political: r.political === 1,
    buyerName: r.buyer_name,
    billingCountry: r.billing_country,
    billingAddress: r.billing_address_json ? JSON.parse(r.billing_address_json) : null,
    description: r.description,
    priceCents: r.price_cents,
    currency: r.currency,
    priceReason: r.price_reason,
    termsHash: r.terms_hash,
    termsLockedAt: r.terms_locked_at,
    buyerApprovedAt: r.buyer_approved_at,
    ladder: r.ladder_json ? JSON.parse(r.ladder_json) : null,
    ladderRef: r.ladder_ref,
    stripeCheckoutSessionId: r.stripe_checkout_session_id,
    stripeCustomerId: r.stripe_customer_id,
    stripePaymentIntentId: r.stripe_payment_intent_id,
    amountPaidCents: r.amount_paid_cents,
    currencyPaid: r.currency_paid,
    paidAt: r.paid_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export async function getOrder(db: DB, id: string): Promise<Order | null> {
  const r = await db.one<OrderRow>("SELECT * FROM orders WHERE id = $1", [id]);
  return r ? fromRow(r) : null;
}

// Reads the order and locks its row until the transaction ends, so concurrent writers wait.
export async function getOrderForUpdate(db: DB, id: string): Promise<Order | null> {
  const r = await db.one<OrderRow>("SELECT * FROM orders WHERE id = $1 FOR UPDATE", [id]);
  return r ? fromRow(r) : null;
}

export async function listOrdersForProject(db: DB, projectId: string): Promise<Order[]> {
  return (await db.query<OrderRow>("SELECT * FROM orders WHERE project_id = $1 ORDER BY created_at, id", [projectId])).map(fromRow);
}

export function quoteForOrder(o: Pick<Order, "uses" | "durationMonths" | "exclusive" | "political">): Quote {
  return quote({ uses: o.uses, durationMonths: o.durationMonths, exclusive: o.exclusive, political: o.political });
}

// The service description sent to Stripe and printed on the certificate.
export async function describe(db: DB, trackId: string, uses: Use[], durationMonths: number, exclusive: boolean): Promise<string> {
  const track = (await getTrack(db, trackId))!;
  const composer = (await getComposer(db, track.composerId))!;
  const useText = uses.map((u) => `${PRICE_TABLE[u.channel].label} (${u.territory})`).join(", ");
  return (
    `Music synchronisation licence: "${track.title}" by ${composer.name}. ` +
    `${useText}; ${durationMonths} months; ${exclusive ? "exclusive" : "non-exclusive"}.`
  );
}

export interface DraftInput {
  projectId: string;
  trackId: string;
  uses: Use[];
  durationMonths: DurationMonths;
  startDate?: string; // defaults to today
  exclusive?: boolean;
  political?: boolean;
  kind?: OrderKind;
  parentOrderId?: string | null;
}

// Creates a draft order. Fails if the composer's permission does not cover every use.
export async function createDraftOrder(db: DB, input: DraftInput, actor: string): Promise<Order> {
  const project = await getProject(db, input.projectId);
  if (!project) throw new Error("Project not found");
  const track = await getTrack(db, input.trackId);
  if (!track) throw new Error("Track not found");
  const composer = (await getComposer(db, track.composerId))!;
  if (input.uses.length === 0) throw new Error("An order needs at least one use");
  const flags = { exclusive: !!input.exclusive, political: !!input.political };
  for (const use of input.uses) {
    const check = permissionCovers(composer.permission, use, flags);
    if (!check.ok) throw new Error(check.reason);
  }

  const q = quoteForOrder({ uses: input.uses, durationMonths: input.durationMonths, ...flags });
  const id = newId("ord");
  const t = now();
  const startDate = input.startDate && input.startDate > t.slice(0, 10) ? input.startDate : t.slice(0, 10);
  const description = await describe(db, input.trackId, input.uses, input.durationMonths, flags.exclusive);
  // New licences come with the composer's pre-agreed expansion steps; upgrades do not.
  const kind = input.kind ?? "one_off";
  const ladder = kind === "one_off" && !flags.exclusive ? buildLadder(composer, { uses: input.uses, durationMonths: input.durationMonths, startDate }) : null;
  await db.run(
    `INSERT INTO orders (id, project_id, track_id, parent_order_id, kind, status, uses_json, duration_months, start_date,
       exclusive, political, description, ladder_json, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
    [
    id,
    input.projectId,
    input.trackId,
    input.parentOrderId ?? null,
    kind,
    q.requiresHuman ? "pending_human" : "draft",
    JSON.stringify(input.uses),
    input.durationMonths,
    startDate,
    flags.exclusive ? 1 : 0,
    flags.political ? 1 : 0,
    description,
    ladder ? JSON.stringify(ladder) : null,
    t,
    t,
    ],
  );
  await logEvent(db, id, "order_created", { actor, uses: input.uses, durationMonths: input.durationMonths, humanReasons: q.humanReasons });
  return (await getOrder(db, id))!;
}

export type OfferResult = { ok: true; order: Order } | { ok: false; reason: string };

// Only the negotiation agent's offer_terms tool calls this.
export async function offerTerms(db: DB, orderId: string, priceCents: number, reason: string, actor: string): Promise<OfferResult> {
  const order = await getOrder(db, orderId);
  if (!order) return { ok: false, reason: "Order not found" };
  if (order.termsLockedAt) return { ok: false, reason: "Terms are locked: the buyer has already accepted. A change needs a new order." };
  if (order.status !== "draft" && order.status !== "offered") return { ok: false, reason: `Order is ${order.status}; it cannot be priced` };
  if (order.ladderRef) return { ok: false, reason: "This order uses a pre-agreed price from the licence's step ladder. It cannot be changed." };

  const q = quoteForOrder(order);
  // TV, film, exclusive and political orders are priced only by a person, before and after approval.
  if (q.requiresHuman) return { ok: false, reason: "This order needs human approval; it cannot be priced automatically." };
  const project = (await getProject(db, order.projectId))!;
  const repeat = await isRepeatAgency(db, project.agencyName);
  const check = checkOfferPrice(q, priceCents, { repeatCustomer: repeat });
  if (!check.ok) {
    await logEvent(db, orderId, "offer_rejected", { actor, priceCents, reason: check.reason });
    return { ok: false, reason: check.reason };
  }

  const fullReason = `${reason.trim() || "Offer"} | ${q.reasons.join("; ")}${repeat ? " | repeat agency" : ""}`;
  const updated = await db.tx(async (t) => {
    // Re-check the state in the same statement, so acceptance in between cannot be overwritten.
    const n = await t.run(
      `UPDATE orders SET price_cents = $1, price_reason = $2, status = 'offered', updated_at = $3
       WHERE id = $4 AND status IN ('draft', 'offered') AND terms_locked_at IS NULL`,
      [priceCents, fullReason, now(), orderId],
    );
    if (n === 0) return false;
    await t.run("INSERT INTO price_log (order_id, price_cents, reason, actor, created_at) VALUES ($1, $2, $3, $4, $5)", [
      orderId,
      priceCents,
      fullReason,
      actor,
      now(),
    ]);
    return true;
  });
  if (!updated) return { ok: false, reason: "The order changed while pricing it. Please try again." };
  return { ok: true, order: (await getOrder(db, orderId))! };
}

// A person acting for the composer approves a human-only order (TV, film, exclusive, political)
// at a price within the composer's limits. The buyer still accepts and pays as usual.
export async function approveByHuman(db: DB, orderId: string, priceCents: number, approver: string, note: string): Promise<OfferResult> {
  const order = await getOrder(db, orderId);
  if (!order) return { ok: false, reason: "Order not found" };
  if (order.status !== "pending_human") return { ok: false, reason: `Order is ${order.status}, not waiting for approval` };
  if (!approver.trim()) return { ok: false, reason: "Approver name is required" };
  const q = quoteForOrder(order);
  if (!Number.isInteger(priceCents) || priceCents < q.floorCents || priceCents > q.ceilingCents) {
    return { ok: false, reason: `Price must be between ${dollars(q.floorCents)} and ${dollars(q.ceilingCents)}` };
  }
  const actor = `human:${approver.trim()}`;
  const reason = `Approved by the composer's representative (${approver.trim()})${note.trim() ? `: ${note.trim()}` : ""} | ${q.reasons.join("; ")}`;
  const updated = await db.tx(async (t) => {
    const n = await t.run(
      "UPDATE orders SET price_cents = $1, price_reason = $2, status = 'offered', updated_at = $3 WHERE id = $4 AND status = 'pending_human'",
      [priceCents, reason, now(), orderId],
    );
    if (n === 0) return false;
    await t.run("INSERT INTO price_log (order_id, price_cents, reason, actor, created_at) VALUES ($1, $2, $3, $4, $5)", [
      orderId,
      priceCents,
      reason,
      actor,
      now(),
    ]);
    await logEvent(t, orderId, "human_approved", { approver: approver.trim(), priceCents, note });
    return true;
  });
  if (!updated) return { ok: false, reason: "The order is no longer waiting for approval" };
  return { ok: true, order: (await getOrder(db, orderId))! };
}

export async function declineByHuman(db: DB, orderId: string, approver: string, note: string): Promise<OfferResult> {
  const order = await getOrder(db, orderId);
  if (!order) return { ok: false, reason: "Order not found" };
  if (order.status !== "pending_human") return { ok: false, reason: `Order is ${order.status}, not waiting for approval` };
  if (!approver.trim()) return { ok: false, reason: "Approver name is required" };
  const n = await db.run("UPDATE orders SET status = 'cancelled', updated_at = $1 WHERE id = $2 AND status = 'pending_human'", [now(), orderId]);
  if (n === 0) return { ok: false, reason: "The order is no longer waiting for approval" };
  await logEvent(db, orderId, "human_declined", { approver: approver.trim(), note });
  return { ok: true, order: (await getOrder(db, orderId))! };
}

export function termsOf(o: Order): OrderTerms {
  if (o.priceCents === null) throw new Error("Order has no price");
  // Fixed key order and sorted uses so the hash is stable.
  return {
    trackId: o.trackId,
    uses: [...o.uses].sort((a, b) => `${a.channel}|${a.territory}`.localeCompare(`${b.channel}|${b.territory}`)),
    durationMonths: o.durationMonths,
    exclusive: o.exclusive,
    political: o.political,
    priceCents: o.priceCents,
    currency: o.currency,
    // Only orders that have a start date hash it, so terms accepted before start dates existed still verify.
    ...(o.startDate ? { startDate: o.startDate } : {}),
    // The ladder is part of the deal: accepting locks its prices with the rest of the terms.
    ...(o.ladder ? { ladder: o.ladder } : {}),
  };
}

export { licenceEndDate } from "./rules";

export function hashTerms(t: OrderTerms): string {
  return createHash("sha256").update(JSON.stringify(t)).digest("hex");
}

export function validateBillingAddress(a: BillingAddress): string | null {
  if (!a.line1?.trim() || !a.city?.trim()) return "Billing address needs a street and city";
  if (!/^[A-Z]{2}$/.test(a.country)) return "Country must be an ISO 3166 alpha-2 code";
  if (a.country === "IN") return "Customers in India are out of scope";
  return null;
}

// The buyer accepts the offered price and terms. This locks the terms.
export async function acceptOrder(db: DB, orderId: string, buyerName: string, address: BillingAddress): Promise<Order> {
  const order = await getOrder(db, orderId);
  if (!order) throw new Error("Order not found");
  if (order.status !== "offered" || order.priceCents === null) throw new Error("There is no offer to accept");
  if (!buyerName.trim()) throw new Error("Buyer name is required");
  const addrErr = validateBillingAddress(address);
  if (addrErr) throw new Error(addrErr);

  const t = now();
  const hash = hashTerms(termsOf(order));
  // The price must still be the one the buyer saw; a re-offer in between makes this a no-op.
  const n = await db.run(
    `UPDATE orders SET status = 'accepted', buyer_name = $1, billing_country = $2, billing_address_json = $3,
       terms_hash = $4, terms_locked_at = $5, buyer_approved_at = $6, updated_at = $7
     WHERE id = $8 AND status = 'offered' AND price_cents = $9`,
    [buyerName.trim(), address.country, JSON.stringify(address), hash, t, t, t, orderId, order.priceCents],
  );
  if (n === 0) throw new Error("The offer changed. Please review the new price.");
  await logEvent(db, orderId, "buyer_accepted", { priceCents: order.priceCents, termsHash: hash });
  return (await getOrder(db, orderId))!;
}

export type BillableCheck = { ok: true } | { ok: false; problems: string[] };

// The billing tool calls this before starting any payment. It rejects missing fields or no approval.
export function checkBillable(o: Order): BillableCheck {
  const problems: string[] = [];
  if (o.kind === "credit") problems.push("This order is paid with a licence credit, not by card");
  if (o.status !== "accepted") problems.push(`Order is ${o.status}, not accepted`);
  if (!o.buyerApprovedAt) problems.push("Buyer has not approved the price and terms");
  if (!o.buyerName) problems.push("Missing buyer name");
  if (!o.billingAddress) problems.push("Missing billing address");
  else {
    const addrErr = validateBillingAddress(o.billingAddress);
    if (addrErr) problems.push(addrErr);
  }
  if (!o.billingCountry || o.billingCountry !== o.billingAddress?.country) problems.push("Billing country missing or inconsistent");
  if (!o.description) problems.push("Missing description");
  if (!o.priceCents) problems.push("Missing price");
  if (o.uses.length === 0) problems.push("No uses");
  if (!o.termsHash || (o.priceCents && hashTerms(termsOf(o)) !== o.termsHash)) problems.push("Terms changed since acceptance");
  return problems.length ? { ok: false, problems } : { ok: true };
}

export function priceSummary(o: Order): string {
  return o.priceCents === null ? "not priced" : dollars(o.priceCents);
}

export async function listMessages(db: DB, orderId: string): Promise<{ role: "buyer" | "agent"; content: string; createdAt: string }[]> {
  const rows = await db.query<{ role: "buyer" | "agent"; content: string; created_at: string }>(
    "SELECT role, content, created_at FROM negotiation_messages WHERE order_id = $1 ORDER BY id",
    [orderId],
  );
  return rows.map((r) => ({ role: r.role, content: r.content, createdAt: r.created_at }));
}

export async function addMessage(db: DB, orderId: string, role: "buyer" | "agent", content: string): Promise<void> {
  await db.run("INSERT INTO negotiation_messages (order_id, role, content, created_at) VALUES ($1, $2, $3, $4)", [
    orderId,
    role,
    content,
    now(),
  ]);
}
