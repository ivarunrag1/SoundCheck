// Turns coverage gaps into an upgrade order. Plain code: the gaps come from the coverage check,
// the price from the price table (or a person, for TV and film).

import { getComposer, getTrack, logEvent, type DB } from "./db";
import { newId, now } from "./ids";
import { optionsOpen } from "./ladder";
import { quote } from "./pricing";
import { getLicence } from "./release";
import { checkCoverage } from "./coverage";
import { createDraftOrder, describe, getOrder, listOrdersForProject } from "./orders";
import { durationForLines, permissionCovers, usesFromLines } from "./rules";
import type { MediaPlanLine, Order } from "./types";

const OPEN = new Set(["draft", "pending_human", "offered", "accepted", "paid"]);
const sameUses = (a: Order["uses"], b: Order["uses"]) =>
  a.length === b.length && a.every((u) => b.some((v) => v.channel === u.channel && v.territory === u.territory));

export interface UpgradeResult {
  order: Order;
  existing: boolean;
  skipped: { line: MediaPlanLine; reason: string }[]; // gaps the composer does not permit
}

export async function createUpgradeOrder(db: DB, projectId: string, trackId: string): Promise<UpgradeResult> {
  const report = (await checkCoverage(db, projectId)).find((r) => r.trackId === trackId);
  if (!report) throw new Error("No licence for this track in this campaign");
  // Gaps a pre-agreed ladder step covers are bought through that step, at its locked price.
  const gaps = report.lines.filter((l) => !l.covered && l.gap && !l.option);
  if (gaps.length === 0) {
    throw new Error(report.gapsWithOption ? "Use the pre-agreed options for these gaps" : "Every use is already covered");
  }

  const skipped = gaps.filter((g) => g.licensable && !g.licensable.ok).map((g) => ({ line: g.line, reason: g.licensable!.ok ? "" : g.licensable!.reason }));
  const gapLines = gaps.filter((g) => !g.licensable || g.licensable.ok).map((g) => g.gap!);
  if (gapLines.length === 0) throw new Error("The composer does not permit any of the missing uses for this track");

  const uses = usesFromLines(gapLines);
  const startDate = gapLines.map((l) => l.startDate).sort()[0];
  const durationMonths = durationForLines(gapLines);
  const orders = await listOrdersForProject(db, projectId);

  // Do not create a second upgrade for the same gaps while one is still open.
  const open = orders.find((o) => o.kind === "upgrade" && o.trackId === trackId && OPEN.has(o.status) && sameUses(o.uses, uses));
  if (open) return { order: open, existing: true, skipped };

  const parent = orders.filter((o) => o.trackId === trackId && o.status === "released").at(-1);
  const order = await createDraftOrder(
    db,
    { projectId, trackId, uses, durationMonths, startDate, kind: "upgrade", parentOrderId: parent?.id ?? null },
    "coverage_check",
  );
  return { order, existing: false, skipped };
}

export type ExerciseResult = { ok: true; order: Order; existing: boolean } | { ok: false; reason: string };

// Uses one pre-agreed step from a licence's ladder. The new order is offered at the locked price
// straight away: no negotiation and no human gate, because the composer agreed this price upfront.
// The buyer still accepts and pays, and release runs every check as usual.
export async function exerciseStep(db: DB, licenceId: string, stepId: string, actor: string): Promise<ExerciseResult> {
  const licence = await getLicence(db, licenceId);
  if (!licence) return { ok: false, reason: "Licence not found" };
  const ladder = licence.terms.ladder;
  const step = ladder?.steps.find((s) => s.id === stepId);
  if (!ladder || !step) return { ok: false, reason: "That is not a pre-agreed option on this licence" };
  if (!optionsOpen(ladder)) return { ok: false, reason: `The pre-agreed options expired on ${ladder.optionsUntil}` };

  const ref = `${licenceId}:${stepId}`;
  const live = await db.one<{ id: string }>("SELECT id FROM orders WHERE ladder_ref = $1 AND status <> 'cancelled'", [ref]);
  if (live) return { ok: true, order: (await getOrder(db, live.id))!, existing: true };

  // The composer's permission as it stands now must still cover the step.
  const track = (await getTrack(db, licence.trackId))!;
  const composer = (await getComposer(db, track.composerId))!;
  for (const use of step.uses) {
    const c = permissionCovers(composer.permission, use);
    if (!c.ok) return { ok: false, reason: c.reason };
  }
  if (quote({ uses: step.uses, durationMonths: step.durationMonths }).requiresHuman) {
    return { ok: false, reason: "This step needs a person to approve it" };
  }

  const id = newId("ord");
  const t = now();
  const today = t.slice(0, 10);
  const startDate = step.startDate > today ? step.startDate : today;
  const reason = `Pre-agreed step "${step.label}", locked when licence ${licenceId} was accepted`;
  const description = await describe(db, licence.trackId, step.uses, step.durationMonths, false);
  const created = await db.tx(async (tx) => {
    // The partial unique index on ladder_ref makes a double click create one order.
    const n = await tx.run(
      `INSERT INTO orders (id, project_id, track_id, parent_order_id, kind, status, uses_json, duration_months, start_date,
         price_cents, price_reason, description, ladder_ref, created_at, updated_at)
       VALUES ($1, $2, $3, $4, 'upgrade', 'offered', $5, $6, $7, $8, $9, $10, $11, $12, $12)
       ON CONFLICT (ladder_ref) WHERE ladder_ref IS NOT NULL AND status <> 'cancelled' DO NOTHING`,
      [id, licence.projectId, licence.trackId, licence.orderId, JSON.stringify(step.uses), step.durationMonths, startDate, step.priceCents, reason, description, ref, t],
    );
    if (n === 0) return false;
    await tx.run("INSERT INTO price_log (order_id, price_cents, reason, actor, created_at) VALUES ($1, $2, $3, $4, $5)", [
      id,
      step.priceCents,
      reason,
      "ladder",
      t,
    ]);
    await logEvent(tx, id, "ladder_step_exercised", { actor, licenceId, stepId, priceCents: step.priceCents });
    return true;
  });
  if (!created) {
    const order = await db.one<{ id: string }>("SELECT id FROM orders WHERE ladder_ref = $1 AND status <> 'cancelled'", [ref]);
    return { ok: true, order: (await getOrder(db, order!.id))!, existing: true };
  }
  return { ok: true, order: (await getOrder(db, id))!, existing: false };
}
