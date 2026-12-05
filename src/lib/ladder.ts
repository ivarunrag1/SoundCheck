// Step-deal ladders: expansion steps a composer pre-agrees to sell with every licence.
// Prices are worked out here, in code, from the price table and the composer's factor, and are
// never below the floor. A ladder locks with the order's terms when the buyer accepts.

import { channelLabel, dateRange, territoryName } from "./format";
import { PRICE_TABLE, quote, type Quote } from "./pricing";
import { addDays, licenceEndDate, permissionCovers, territoryCovers } from "./rules";
import type { Composer, DurationMonths, Ladder, LadderStep, MediaPlanLine, Use } from "./types";

// How long after the licence starts its pre-agreed steps can be used.
export const OPTION_WINDOW_MONTHS = 12;

interface Base {
  uses: Use[];
  durationMonths: DurationMonths;
  startDate: string;
}

const unique = <T,>(xs: T[]) => [...new Set(xs)];

// List price times the composer's factor, kept within the floor and ceiling.
function stepPrice(list: number, floor: number, ceiling: number, factor: number): number {
  return Math.min(Math.max(Math.round(list * factor), floor), ceiling);
}

const priced = (q: Quote, factor: number) => stepPrice(q.listCents, q.floorCents, q.ceilingCents, factor);

export function buildLadder(composer: Composer, base: Base): Ladder | null {
  const channels = unique(base.uses.map((u) => u.channel));
  const territories = unique(base.uses.map((u) => u.territory));
  const baseEnd = licenceEndDate(base.startDate, base.durationMonths);
  const { factor } = composer.ladder;
  const steps: LadderStep[] = [];
  const permitted = (uses: Use[]) => uses.every((u) => permissionCovers(composer.permission, u).ok);

  for (const t of composer.ladder.steps) {
    if (t.kind === "add_channel") {
      // Only automatic channels go on a ladder; linear TV and film always go to a person.
      if (channels.includes(t.channel) || PRICE_TABLE[t.channel].requiresHuman) continue;
      const uses = territories.map((territory) => ({ channel: t.channel, territory }));
      if (!permitted(uses)) continue;
      steps.push({
        id: `add_channel:${t.channel}`,
        label: `Add ${channelLabel(t.channel)} in ${territories.map(territoryName).join(", ")}`,
        uses,
        startDate: base.startDate,
        durationMonths: base.durationMonths,
        priceCents: priced(quote({ uses, durationMonths: base.durationMonths }), factor),
      });
    } else if (t.kind === "extend") {
      const startDate = addDays(baseEnd, 1);
      steps.push({
        id: `extend:${t.months}`,
        label: `Extend ${t.months} months (${dateRange(startDate, licenceEndDate(startDate, t.months))})`,
        uses: base.uses,
        startDate,
        durationMonths: t.months,
        priceCents: priced(quote({ uses: base.uses, durationMonths: t.months }), factor),
      });
    } else {
      if (territories.some((x) => territoryCovers(x, t.territory))) continue;
      const uses = channels.map((channel) => ({ channel, territory: t.territory }));
      if (!permitted(uses)) continue;
      // Charge only the difference: the base already covers part of the wider territory.
      const wide = quote({ uses, durationMonths: base.durationMonths });
      const current = quote({ uses: base.uses, durationMonths: base.durationMonths });
      const list = wide.listCents - current.listCents;
      if (list <= 0) continue;
      steps.push({
        id: `expand:${t.territory}`,
        label: `Expand to ${territoryName(t.territory)}`,
        uses,
        startDate: base.startDate,
        durationMonths: base.durationMonths,
        priceCents: stepPrice(list, wide.floorCents - current.floorCents, wide.ceilingCents - current.ceilingCents, factor),
      });
    }
  }
  if (steps.length === 0) return null;
  return { steps, optionsUntil: licenceEndDate(base.startDate, OPTION_WINDOW_MONTHS) };
}

export function stepEndDate(step: LadderStep): string {
  return licenceEndDate(step.startDate, step.durationMonths);
}

// Does this step cover the whole of a gap line (channel, territory and dates)?
export function stepCovers(step: LadderStep, gap: MediaPlanLine): boolean {
  const hasUse = step.uses.some((u) => u.channel === gap.channel && territoryCovers(u.territory, gap.territory));
  return hasUse && step.startDate <= gap.startDate && stepEndDate(step) >= gap.endDate;
}

export function optionsOpen(ladder: Ladder, today: string = new Date().toISOString().slice(0, 10)): boolean {
  return today <= ladder.optionsUntil;
}
