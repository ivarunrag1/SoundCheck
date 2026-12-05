// Coverage check: plain code compares the confirmed media plan with the licences held.
// The AI only extracts the uses; the user confirms them; this decides what is covered.

import { getComposer, getTrack, type DB } from "./db";
import { PRICE_TABLE } from "./pricing";
import { getProject } from "./projects";
import { licencePeriod, listLicencesForProject, type Licence } from "./release";
import { permissionCovers, territoryCovers, type Check } from "./rules";
import { optionsOpen, stepCovers } from "./ladder";
import type { ComposerPermission, LadderStep, MediaPlanLine } from "./types";

export interface HeldLicence {
  id: string;
  uses: Licence["terms"]["uses"];
  start: string; // YYYY-MM-DD
  end: string; // YYYY-MM-DD, inclusive
}

export interface LineCoverage {
  line: MediaPlanLine;
  covered: boolean;
  coveredBy: string[]; // licence ids
  reason?: string; // why it is a gap
  gap?: MediaPlanLine; // the part that still needs licensing
  licensable?: Check; // whether the composer permits licensing the gap
  option?: OpenOption; // a pre-agreed ladder step that covers the whole gap
}

// A ladder step from a licence held, still inside its option window.
export interface OpenOption {
  licenceId: string;
  step: LadderStep;
  pendingOrderId?: string; // the step has been exercised and that order is not paid yet
}

export interface TrackCoverage {
  trackId: string;
  lines: LineCoverage[];
  gaps: number;
  gapsWithOption: number; // gaps a pre-agreed step covers
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// Merge date intervals that overlap or touch.
function merge(intervals: { start: string; end: string }[]): { start: string; end: string }[] {
  const sorted = [...intervals].sort((a, b) => a.start.localeCompare(b.start));
  const out: { start: string; end: string }[] = [];
  for (const i of sorted) {
    const last = out.at(-1);
    if (last && i.start <= addDays(last.end, 1)) {
      if (i.end > last.end) last.end = i.end;
    } else out.push({ ...i });
  }
  return out;
}

// Parts of [start, end] not inside any interval.
function uncovered(start: string, end: string, intervals: { start: string; end: string }[]): { start: string; end: string }[] {
  const out: { start: string; end: string }[] = [];
  let cursor = start;
  for (const i of merge(intervals)) {
    if (i.end < cursor) continue;
    if (i.start > end) break;
    if (i.start > cursor) out.push({ start: cursor, end: addDays(i.start, -1) });
    cursor = addDays(i.end, 1);
    if (cursor > end) return out;
  }
  if (cursor <= end) out.push({ start: cursor, end });
  return out;
}

const label = (l: { channel: MediaPlanLine["channel"] }) => PRICE_TABLE[l.channel].label;

// Pure comparison of media plan lines against licences for one track.
export function coverageFor(
  lines: MediaPlanLine[],
  licences: HeldLicence[],
  permission?: ComposerPermission,
  options: OpenOption[] = [],
): LineCoverage[] {
  return lines.map((line) => {
    const sameChannel = licences.filter((l) => l.uses.some((u) => u.channel === line.channel));
    const matching = sameChannel.filter((l) => l.uses.some((u) => u.channel === line.channel && territoryCovers(u.territory, line.territory)));
    const missing = uncovered(line.startDate, line.endDate, matching);

    if (missing.length === 0) {
      const coveredBy = matching.filter((l) => l.start <= line.endDate && l.end >= line.startDate).map((l) => l.id);
      return { line, covered: true, coveredBy };
    }

    let reason: string;
    if (sameChannel.length === 0) reason = `${label(line)} is not licensed`;
    else if (matching.length === 0) {
      const where = [...new Set(sameChannel.flatMap((l) => l.uses.filter((u) => u.channel === line.channel).map((u) => u.territory)))];
      reason = `${label(line)} is licensed for ${where.join(", ")}, not ${line.territory}`;
    } else {
      reason = `Licence period does not cover ${missing.map((m) => (m.start === m.end ? m.start : `${m.start} to ${m.end}`)).join(", ")}`;
    }
    const gap: MediaPlanLine = { ...line, startDate: missing[0].start, endDate: missing.at(-1)!.end };
    return {
      line,
      covered: false,
      coveredBy: [],
      reason,
      gap,
      licensable: permission ? permissionCovers(permission, line) : undefined,
      option: options.find((o) => stepCovers(o.step, gap)),
    };
  });
}

export function heldLicence(l: Licence): HeldLicence {
  const period = licencePeriod(l, l.issuedAt.slice(0, 10));
  return { id: l.id, uses: l.terms.uses, start: period.start, end: period.end };
}

// Coverage of the project's confirmed media plan, per licensed track.
export async function checkCoverage(db: DB, projectId: string): Promise<TrackCoverage[]> {
  const project = await getProject(db, projectId);
  if (!project || !project.mediaPlanConfirmedAt) return [];
  const licences = await listLicencesForProject(db, projectId);
  const trackIds = [...new Set(licences.map((l) => l.trackId))];
  const reports: TrackCoverage[] = [];
  for (const trackId of trackIds) {
    const track = await getTrack(db, trackId);
    const permission = track ? (await getComposer(db, track.composerId))?.permission : undefined;
    const held = licences.filter((l) => l.trackId === trackId);
    const lines = coverageFor(project.mediaPlan, held.map(heldLicence), permission, await openOptions(db, held));
    const gaps = lines.filter((l) => !l.covered);
    reports.push({ trackId, lines, gaps: gaps.length, gapsWithOption: gaps.filter((l) => l.option).length });
  }
  return reports;
}

// Steps from the licences held that can still be used, with any order already exercising them.
export async function openOptions(db: DB, licences: Licence[]): Promise<OpenOption[]> {
  const out: OpenOption[] = [];
  for (const l of licences) {
    const ladder = l.terms.ladder;
    if (!ladder || !optionsOpen(ladder)) continue;
    for (const step of ladder.steps) {
      const live = await db.one<{ id: string; status: string }>(
        "SELECT id, status FROM orders WHERE ladder_ref = $1 AND status <> 'cancelled'",
        [`${l.id}:${step.id}`],
      );
      // A released step order has its own licence, which the coverage check already counts.
      if (live?.status === "released") continue;
      out.push({ licenceId: l.id, step, pendingOrderId: live?.id });
    }
  }
  return out;
}
