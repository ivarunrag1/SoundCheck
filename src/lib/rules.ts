// Plain-code rules shared by agents' tools and the release service: territory coverage,
// composer permission and duration. No AI involved.

import { DURATIONS_MONTHS } from "./types";
import type { ComposerPermission, DurationMonths, MediaPlanLine, Territory, Use } from "./types";

export const EU_COUNTRIES = [
  "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE",
  "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE",
];

export function isValidTerritory(t: string): boolean {
  return t === "EU" || t === "WORLD" || /^[A-Z]{2}$/.test(t);
}

// Does a granted territory include the requested one?
export function territoryCovers(granted: Territory, requested: Territory): boolean {
  if (granted === "WORLD") return true;
  if (granted === requested) return true;
  if (granted === "EU") return EU_COUNTRIES.includes(requested);
  return false;
}

export type Check = { ok: true } | { ok: false; reason: string };

export function permissionCovers(
  p: ComposerPermission,
  use: Use,
  flags: { exclusive?: boolean; political?: boolean } = {},
): Check {
  if (!p.channels.includes(use.channel)) return { ok: false, reason: `Composer has not permitted ${use.channel} use` };
  if (!p.territories.some((g) => territoryCovers(g, use.territory))) {
    return { ok: false, reason: `Composer has not permitted use in ${use.territory}` };
  }
  if (flags.exclusive && !p.allowsExclusive) return { ok: false, reason: "Composer does not allow exclusive licences" };
  if (flags.political && !p.allowsPolitical) return { ok: false, reason: "Composer does not allow political use" };
  return { ok: true };
}

// Distinct uses from media plan lines.
export function usesFromLines(lines: MediaPlanLine[]): Use[] {
  const seen = new Map<string, Use>();
  for (const l of lines) seen.set(`${l.channel}|${l.territory}`, { channel: l.channel, territory: l.territory });
  return [...seen.values()];
}

// Smallest licence duration that covers every line, counted from the earliest start date.
export function durationForLines(lines: MediaPlanLine[]): DurationMonths {
  if (lines.length === 0) throw new Error("No media plan lines");
  const start = lines.map((l) => l.startDate).sort()[0];
  const end = lines.map((l) => l.endDate).sort().at(-1)!;
  const months = monthsBetween(start, end);
  const fit = DURATIONS_MONTHS.find((d) => d >= months);
  if (!fit) throw new Error(`Media plan runs ${months} months; the longest licence is 24 months`);
  return fit;
}

// Whole months from start to end, rounding any part month up.
export function monthsBetween(start: string, end: string): number {
  const a = new Date(`${start}T00:00:00Z`);
  const b = new Date(`${end}T00:00:00Z`);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) throw new Error(`Bad date: ${start} or ${end}`);
  if (b < a) throw new Error(`End date ${end} is before start date ${start}`);
  let months = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth());
  if (b.getUTCDate() >= a.getUTCDate()) months += 1;
  return Math.max(1, months);
}

// Last day the licence covers: startDate + durationMonths, minus one day.
export function licenceEndDate(startDate: string, durationMonths: number): string {
  const d = new Date(`${startDate}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + durationMonths);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
