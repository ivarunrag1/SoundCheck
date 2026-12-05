// Price table and price rules. Rules live here, in code, not in agent prompts.
// All values are made-up examples for the hackathon demo.

import type { Channel, DurationMonths, Territory, Use } from "./types";

export interface ChannelPrice {
  label: string;
  baseCents: number;
  floorCents: number;
  ceilingCents: number;
  // TV and film are never priced automatically; a human approves.
  requiresHuman: boolean;
}

// Base, floor and ceiling are for one country and up to 3 months.
export const PRICE_TABLE: Record<Channel, ChannelPrice> = {
  youtube_ad: { label: "YouTube ad", baseCents: 4900, floorCents: 3900, ceilingCents: 9900, requiresHuman: false },
  social_ad: { label: "Social ad (Meta, TikTok)", baseCents: 4900, floorCents: 3900, ceilingCents: 9900, requiresHuman: false },
  web_video: { label: "Web video (organic)", baseCents: 2900, floorCents: 1900, ceilingCents: 5900, requiresHuman: false },
  ctv: { label: "Connected TV", baseCents: 25000, floorCents: 20000, ceilingCents: 60000, requiresHuman: false },
  tv: { label: "TV", baseCents: 40000, floorCents: 30000, ceilingCents: 90000, requiresHuman: true },
  film: { label: "Film", baseCents: 60000, floorCents: 45000, ceilingCents: 150000, requiresHuman: true },
};

// Wider territory costs more.
export const TERRITORY_MULTIPLIER = { country: 1, EU: 2, WORLD: 3.5 } as const;

// Longer duration costs more.
export const DURATION_MULTIPLIER: Record<DurationMonths, number> = { 3: 1, 6: 1.25, 12: 1.6, 24: 2.4 };

export const MAX_REPEAT_DISCOUNT_PCT = 15;

export function territoryKind(t: Territory): keyof typeof TERRITORY_MULTIPLIER {
  if (t === "EU" || t === "WORLD") return t;
  if (!/^[A-Z]{2}$/.test(t)) throw new Error(`Unknown territory: ${t}`);
  return "country";
}

export interface Quote {
  listCents: number;
  floorCents: number;
  ceilingCents: number;
  requiresHuman: boolean;
  humanReasons: string[];
  // Plain-language lines explaining the price; logged with every price.
  reasons: string[];
}

export interface QuoteInput {
  uses: Use[];
  durationMonths: DurationMonths;
  exclusive?: boolean;
  political?: boolean;
}

export function quote(input: QuoteInput): Quote {
  if (input.uses.length === 0) throw new Error("A quote needs at least one use");
  const durationMult = DURATION_MULTIPLIER[input.durationMonths];
  if (durationMult === undefined) throw new Error(`Unsupported duration: ${input.durationMonths}`);

  let listCents = 0;
  let floorCents = 0;
  let ceilingCents = 0;
  const reasons: string[] = [];
  const humanReasons: string[] = [];

  for (const use of input.uses) {
    const row = PRICE_TABLE[use.channel];
    if (!row) throw new Error(`Unknown channel: ${use.channel}`);
    const mult = TERRITORY_MULTIPLIER[territoryKind(use.territory)] * durationMult;
    const list = Math.round(row.baseCents * mult);
    listCents += list;
    floorCents += Math.round(row.floorCents * mult);
    ceilingCents += Math.round(row.ceilingCents * mult);
    reasons.push(
      `${row.label} in ${use.territory}, ${input.durationMonths} months: ` +
        `base ${dollars(row.baseCents)} × territory ${TERRITORY_MULTIPLIER[territoryKind(use.territory)]} × duration ${durationMult} = ${dollars(list)}`,
    );
    if (row.requiresHuman) humanReasons.push(`${row.label} use needs human approval`);
  }
  if (input.exclusive) humanReasons.push("Exclusive use needs human approval");
  if (input.political) humanReasons.push("Political use needs human approval");

  return { listCents, floorCents, ceilingCents, requiresHuman: humanReasons.length > 0, humanReasons, reasons };
}

export type PriceCheck = { ok: true } | { ok: false; reason: string };

// Every offered price must pass this check before it is written to an order.
export function checkOfferPrice(q: Quote, priceCents: number, opts: { repeatCustomer?: boolean } = {}): PriceCheck {
  if (!Number.isInteger(priceCents) || priceCents <= 0) return { ok: false, reason: "Price must be a positive whole number of cents" };
  if (priceCents < q.floorCents) return { ok: false, reason: `Price ${dollars(priceCents)} is below the floor of ${dollars(q.floorCents)}` };
  if (priceCents > q.ceilingCents) return { ok: false, reason: `Price ${dollars(priceCents)} is above the ceiling of ${dollars(q.ceilingCents)}` };
  // Below list price is only allowed as a repeat-agency discount, and then by 15% at most.
  if (priceCents < q.listCents) {
    if (!opts.repeatCustomer) return { ok: false, reason: "Discounts below list price are only for repeat agencies" };
    const minWithDiscount = Math.ceil(q.listCents * (1 - MAX_REPEAT_DISCOUNT_PCT / 100));
    if (priceCents < minWithDiscount) {
      return { ok: false, reason: `Repeat discount is ${MAX_REPEAT_DISCOUNT_PCT}% at most (minimum ${dollars(minWithDiscount)})` };
    }
  }
  return { ok: true };
}

export function dollars(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}
