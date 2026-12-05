// Release service: plain code, no AI. Verifies every release rule, then issues the licence that
// unlocks the full track and the certificate. It makes no exceptions: any failed check blocks
// the release and is logged for a human.

import { activeSubscription, creditBalance, creditCovers, findAgencyByName } from "./credits";
import { getComposer, getTrack, logEvent, type DB } from "./db";
import { newId, now } from "./ids";
import { getOrder, hashTerms, licenceEndDate, termsOf } from "./orders";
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

export function getLicence(db: DB, id: string): Licence | null {
  const r = db.prepare("SELECT * FROM licences WHERE id = ?").get(id) as LicenceRow | undefined;
  return r ? fromRow(r) : null;
}

export function getLicenceForOrder(db: DB, orderId: string): Licence | null {
  const r = db.prepare("SELECT * FROM licences WHERE order_id = ?").get(orderId) as LicenceRow | undefined;
  return r ? fromRow(r) : null;
}

export function listLicencesForProject(db: DB, projectId: string): Licence[] {
  return (db.prepare("SELECT * FROM licences WHERE project_id = ? ORDER BY issued_at").all(projectId) as LicenceRow[]).map(fromRow);
}

// Every rule a paid order must pass before release. Returns the list of failures (empty = pass).
export function releaseChecks(db: DB, order: Order): string[] {
  const failures: string[] = order.kind === "credit" ? creditChecks(db, order) : paymentChecks(order);

  // Terms unchanged since the buyer accepted.
  if (!order.termsHash || order.priceCents === null || hashTerms(termsOf(order)) !== order.termsHash) {
    failures.push("Terms changed since the buyer accepted");
  }

  // The composer's permission (as it stands now) covers every use.
  const track = getTrack(db, order.trackId);
  const composer = track && getComposer(db, track.composerId);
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
function creditChecks(db: DB, order: Order): string[] {
  const failures: string[] = [];
  if (order.status !== "accepted") failures.push(`Order is ${order.status}, not accepted`);
  if (!order.buyerApprovedAt) failures.push("Buyer has not approved using a credit");
  const project = getProject(db, order.projectId);
  const agency = project ? findAgencyByName(db, project.agencyName) : null;
  if (!agency) return [...failures, "No agency account for this campaign"];
  if (!activeSubscription(db, agency.id)) failures.push("No active subscription");
  const covers = creditCovers(order);
  if (!covers.ok) failures.push(covers.reason);
  if (creditBalance(db, agency.id) < 1) failures.push("No licence credits left");
  return failures;
}

export type ReleaseResult =
  | { ok: true; licence: Licence; alreadyIssued: boolean }
  | { ok: false; failures: string[] };

// Safe to call any number of times: an order gets at most one licence.
export function releaseOrder(db: DB, orderId: string): ReleaseResult {
  return db.transaction((): ReleaseResult => {
    const existing = getLicenceForOrder(db, orderId);
    if (existing) return { ok: true, licence: existing, alreadyIssued: true };

    const order = getOrder(db, orderId);
    if (!order) return { ok: false, failures: ["Order not found"] };
    const failures = releaseChecks(db, order);
    if (failures.length) {
      logEvent(db, orderId, "release_blocked", { failures });
      return { ok: false, failures };
    }

    const id = newId("lic");
    const issuedAt = now();
    const terms = termsOf(order);
    if (order.kind === "credit") {
      const agency = findAgencyByName(db, getProject(db, order.projectId)!.agencyName)!;
      db.prepare("INSERT INTO credit_ledger (agency_id, delta, reason, source, order_id, created_at) VALUES (?, -1, ?, ?, ?, ?)").run(
        agency.id,
        `Licence ${id} for order ${order.id}`,
        `order:${order.id}`,
        order.id,
        issuedAt,
      );
    }
    db.prepare(
      "INSERT INTO licences (id, order_id, project_id, track_id, terms_json, issued_at) VALUES (?, ?, ?, ?, ?, ?)",
    ).run(id, order.id, order.projectId, order.trackId, JSON.stringify(terms), issuedAt);
    db.prepare("UPDATE orders SET status = 'released', updated_at = ? WHERE id = ? AND status IN ('paid', 'accepted')").run(issuedAt, order.id);
    logEvent(db, order.id, "licence_released", { licenceId: id, termsHash: order.termsHash });
    return { ok: true, licence: getLicence(db, id)!, alreadyIssued: false };
  })();
}

export function licencePeriod(l: Licence, fallbackStart: string): { start: string; end: string } {
  const start = l.terms.startDate ?? fallbackStart;
  return { start, end: licenceEndDate(start, l.terms.durationMonths) };
}

export function setCertificatePath(db: DB, licenceId: string, filePath: string): void {
  db.prepare("UPDATE licences SET certificate_path = ? WHERE id = ?").run(filePath, licenceId);
}
