// Turns coverage gaps into an upgrade order. Plain code: the gaps come from the coverage check,
// the price from the price table (or a person, for TV and film).

import type { DB } from "./db";
import { checkCoverage } from "./coverage";
import { createDraftOrder, listOrdersForProject } from "./orders";
import { durationForLines, usesFromLines } from "./rules";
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
  const gaps = report.lines.filter((l) => !l.covered && l.gap);
  if (gaps.length === 0) throw new Error("Every use is already covered");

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
