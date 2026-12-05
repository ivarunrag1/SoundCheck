import { PGlite } from "@electric-sql/pglite";
import { applySchema, pgliteDb, type DB } from "@/lib/db";
import { COMPOSERS, TRACKS } from "@/lib/catalogue";
import { createProject } from "@/lib/projects";

// One in-memory Postgres per test file (opening one takes ~0.6s); each test gets empty tables
// plus the sample catalogue (no audio files).
let shared: DB | null = null;

const TABLES =
  "composers, tracks, projects, orders, licences, price_log, event_log, negotiation_messages, agencies, subscriptions, credit_ledger, account_messages, webhook_events";

export async function testDb(): Promise<DB> {
  if (!shared) {
    shared = pgliteDb(new PGlite());
    await applySchema(shared);
  }
  const db = shared;
  await db.exec(`TRUNCATE ${TABLES} RESTART IDENTITY CASCADE`);
  for (const c of COMPOSERS) {
    await db.run("INSERT INTO composers (id, name, city, permission_json, ladder_json) VALUES ($1, $2, $3, $4, $5)", [
      c.id,
      c.name,
      c.city,
      JSON.stringify(c.permission),
      JSON.stringify(c.ladder),
    ]);
  }
  for (const t of TRACKS) {
    await db.run("INSERT INTO tracks VALUES ($1, $2, $3, $4, $5, $6, $7, $8)", [
      t.id,
      t.composerId,
      t.title,
      t.mood,
      JSON.stringify(t.tags),
      t.bpm,
      t.durationSec,
      `tracks/${t.id}.wav`,
    ]);
  }
  return db;
}

export function testProject(db: DB, agencyName = "Northwind Creative") {
  return createProject(db, { name: "Spring campaign", agencyName, brief: "Upbeat travel ad", mediaPlanText: "YouTube DE, Mar–May" });
}

// Marks an accepted order as paid the way a verified webhook would, for tests that start after payment.
export async function markPaid(db: DB, orderId: string, amountCents: number) {
  await db.run(
    "UPDATE orders SET status = 'paid', paid_at = 'x', stripe_checkout_session_id = $2, amount_paid_cents = $3, currency_paid = 'usd' WHERE id = $1",
    [orderId, `cs_${orderId}`, amountCents],
  );
}

export const BERLIN = { line1: "Torstrasse 1", city: "Berlin", postalCode: "10119", country: "DE" };
