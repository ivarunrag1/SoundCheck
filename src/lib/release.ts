// Release service: plain code, no AI. Verifies every release rule, then issues the licence that
// unlocks the full track and the certificate. It makes no exceptions: any failed check blocks
// the release and is logged for a human.

import { activeSubscription, creditBalance, creditCovers, findAgencyByName } from "./credits";
import { getComposer, getTrack, logEvent, type DB } from "./db";
import { newId, now } from "./ids";
import { getOrderForUpdate, hashTerms, licenceEndDate, termsOf } from "./orders";
import { getProject } from "./projects";
import { permissionCovers } from "./rules";
import type { Order, OrderTerms } from "./types";

export interface Licence {
  id: string;
  orderId: string;
  projectId: string;
  trackId: string;
  terms: OrderTerms;
  certificatePath: string | null;
  issuedAt: string;
}

interface LicenceRow {
  id: string;
  order_id: string;
  project_id: string;
  track_id: string;
  terms_json: string;
  certificate_path: string | null;
  issued_at: string;
}

function fromRow(r: LicenceRow): Licence {
  return {
    id: r.id,
    orderId: r.order_id,
    projectId: r.project_id,
    trackId: r.track_id,
    terms: JSON.parse(r.terms_json),
    certificatePath: r.certificate_path,
    issuedAt: r.issued_at,
  };
}

export async function getLicence(db: DB, id: string): Promise<Licence | null> {
  const r = await db.one<LicenceRow>("SELECT * FROM licences WHERE id = $1", [id]);
  return r ? fromRow(r) : null;
}

export async function getLicenceForOrder(db: DB, orderId: string): Promise<Licence | null> {
  const r = await db.one<LicenceRow>("SELECT * FROM licences WHERE order_id = $1", [orderId]);
  return r ? fromRow(r) : null;
}

export async function listLicencesForProject(db: DB, projectId: string): Promise<Licence[]> {
  return (await db.query<LicenceRow>("SELECT * FROM licences WHERE project_id = $1 ORDER BY issued_at", [projectId])).map(fromRow);
}

// Every rule a paid order must pass before release. Returns the list of failures (empty = pass).
export async function releaseChecks(db: DB, order: Order): Promise<string[]> {
  const failures: string[] = order.kind === "credit" ? await creditChecks(db, order) : paymentChecks(order);

  // Terms unchanged since the buyer accepted.
  if (!order.termsHash || order.priceCents === null || hashTerms(termsOf(order)) !== order.termsHash) {
    failures.push("Terms changed since the buyer accepted");
  }

  // The composer's permission (as it stands now) covers every use.
  const track = await getTrack(db, order.trackId);
  const composer = track && (await getComposer(db, track.composerId));
  if (!composer) failures.push("Track or composer not found");
  else {
    for (const use of order.uses) {
      const c = permissionCovers(composer.permission, use, { exclusive: order.exclusive, political: order.political });
      if (!c.ok) failures.push(c.reason);
    }
  }

  return failures;
}

function paymentChecks(order: Order): string[] {
  const failures: string[] = [];
  // Payment: status 'paid' is only ever set by a verified Stripe webhook (payments.ts).
  if (order.status !== "paid") failures.push(`Order is ${order.status}, not paid`);
  if (!order.paidAt || !order.stripeCheckoutSessionId) failures.push("No verified payment recorded");
  // Amount and currency match the approved order.
  if (order.amountPaidCents !== order.priceCents) failures.push(`Paid ${order.amountPaidCents} but approved ${order.priceCents}`);
  if (order.currencyPaid !== order.currency) failures.push(`Paid in ${order.currencyPaid} but approved in ${order.currency}`);
  return failures;
}

// Credit orders: active subscription, a use credits cover, and at least one credit left.
// Checked inside the same transaction that deducts the credit and issues the licence.
async function creditChecks(db: DB, order: Order): Promise<string[]> {
  const failures: string[] = [];
  if (order.status !== "accepted") failures.push(`Order is ${order.status}, not accepted`);
  if (!order.buyerApprovedAt) failures.push("Buyer has not approved using a credit");
  const project = await getProject(db, order.projectId);
  const agency = project ? await findAgencyByName(db, project.agencyName) : null;
  if (!agency) return [...failures, "No agency account for this campaign"];
  if (!(await activeSubscription(db, agency.id))) failures.push("No active subscription");
  const covers = creditCovers(order);
  if (!covers.ok) failures.push(covers.reason);
  if ((await creditBalance(db, agency.id)) < 1) failures.push("No licence credits left");
  return failures;
}

export type ReleaseResult =
  | { ok: true; licence: Licence; alreadyIssued: boolean }
  | { ok: false; failures: string[] };

// Safe to call any number of times: an order gets at most one licence.
export async function releaseOrder(db: DB, orderId: string): Promise<ReleaseResult> {
  return db.tx(async (t): Promise<ReleaseResult> => {
    // Lock the order first: a second release for the same order waits here, then sees the licence.
    const order = await getOrderForUpdate(t, orderId);
    if (!order) return { ok: false, failures: ["Order not found"] };
    const existing = await getLicenceForOrder(t, orderId);
    if (existing) return { ok: true, licence: existing, alreadyIssued: true };

    // Credit orders also lock the agency, so two orders cannot both spend the last credit.
    const project = (await getProject(t, order.projectId))!;
    const agency = order.kind === "credit" ? await findAgencyByName(t, project.agencyName) : null;
    if (agency) await t.one("SELECT id FROM agencies WHERE id = $1 FOR UPDATE", [agency.id]);

    const failures = await releaseChecks(t, order);
    if (failures.length) {
      await logEvent(t, orderId, "release_blocked", { failures });
      return { ok: false, failures };
    }

    const id = newId("lic");
    const issuedAt = now();
    const terms = termsOf(order);
    if (agency) {
      await t.run("INSERT INTO credit_ledger (agency_id, delta, reason, source, order_id, created_at) VALUES ($1, -1, $2, $3, $4, $5)", [
        agency.id,
        `Licence ${id} for order ${order.id}`,
        `order:${order.id}`,
        order.id,
        issuedAt,
      ]);
    }
    await t.run("INSERT INTO licences (id, order_id, project_id, track_id, terms_json, issued_at) VALUES ($1, $2, $3, $4, $5, $6)", [
      id,
      order.id,
      order.projectId,
      order.trackId,
      JSON.stringify(terms),
      issuedAt,
    ]);
    await t.run("UPDATE orders SET status = 'released', updated_at = $1 WHERE id = $2 AND status IN ('paid', 'accepted')", [issuedAt, order.id]);
    await logEvent(t, order.id, "licence_released", { licenceId: id, termsHash: order.termsHash });
    return { ok: true, licence: (await getLicence(t, id))!, alreadyIssued: false };
  });
}

export function licencePeriod(l: Licence, fallbackStart: string): { start: string; end: string } {
  const start = l.terms.startDate ?? fallbackStart;
  return { start, end: licenceEndDate(start, l.terms.durationMonths) };
}

export async function setCertificatePath(db: DB, licenceId: string, filePath: string): Promise<void> {
  await db.run("UPDATE licences SET certificate_path = $1 WHERE id = $2", [filePath, licenceId]);
}
