// Shared domain types. Money is always integer cents.

// ctv is connected TV (streaming ads); tv is linear broadcast, which always needs a person.
export const CHANNELS = ["youtube_ad", "social_ad", "web_video", "ctv", "tv", "film"] as const;
export type Channel = (typeof CHANNELS)[number];

// A territory is an ISO 3166 alpha-2 country code, or a region: "EU" or "WORLD".
export type Territory = string;

export const DURATIONS_MONTHS = [3, 6, 12, 24] as const;
export type DurationMonths = (typeof DURATIONS_MONTHS)[number];

// One planned use of a track: a channel in a territory.
export interface Use {
  channel: Channel;
  territory: Territory;
}

export interface ComposerPermission {
  channels: Channel[];
  territories: Territory[];
  allowsExclusive: boolean;
  allowsPolitical: boolean;
  // Reference to the signed permission letter we hold for this composer.
  documentRef: string;
}

// The expansion steps a composer pre-agrees to sell with every licence ("step deal").
export type LadderStepKind =
  | { kind: "add_channel"; channel: Channel } // the same territories and dates, another channel
  | { kind: "extend"; months: DurationMonths } // the same uses, for longer
  | { kind: "expand"; territory: "EU" | "WORLD" }; // the same channels, a wider territory

export interface LadderTemplate {
  steps: LadderStepKind[];
  // Multiplier on the price table's list price for pre-agreed steps. Never priced below the floor.
  factor: number;
}

// One step of a ladder, priced in dollars for a specific licence.
export interface LadderStep {
  id: string; // stable within the ladder, e.g. "add_channel:ctv"
  label: string;
  uses: Use[];
  startDate: string; // YYYY-MM-DD
  durationMonths: DurationMonths;
  priceCents: number;
}

// The ladder attached to an order. It locks with the terms when the buyer accepts.
export interface Ladder {
  steps: LadderStep[];
  optionsUntil: string; // last day a step can be used, YYYY-MM-DD
}

export interface Composer {
  id: string;
  name: string;
  city: string;
  permission: ComposerPermission;
  ladder: LadderTemplate;
}

export interface Track {
  id: string;
  composerId: string;
  title: string;
  mood: string;
  tags: string[];
  bpm: number;
  durationSec: number;
  filePath: string;
}

export type OrderKind = "one_off" | "upgrade" | "credit";

export type OrderStatus =
  | "draft" // discovery agent drafted the request
  | "pending_human" // needs human approval (TV, film, exclusive, political)
  | "offered" // negotiation agent offered price and terms
  | "accepted" // buyer accepted; terms locked
  | "paid" // verified Stripe webhook only
  | "released" // release service issued the licence
  | "cancelled";

// The terms that lock when the buyer accepts. Hashed to detect later changes.
export interface OrderTerms {
  trackId: string;
  uses: Use[];
  durationMonths: DurationMonths;
  exclusive: boolean;
  political: boolean;
  priceCents: number;
  currency: "usd";
  startDate?: string; // absent on orders created before start dates existed
  ladder?: Ladder; // absent on orders without pre-agreed steps
}

// The structured record agents hand over. Not chat history.
export interface Order {
  id: string;
  projectId: string;
  trackId: string;
  parentOrderId: string | null;
  kind: OrderKind;
  status: OrderStatus;
  uses: Use[];
  durationMonths: DurationMonths;
  startDate: string | null; // YYYY-MM-DD; the licence runs from here for durationMonths
  exclusive: boolean;
  political: boolean;
  buyerName: string | null;
  billingCountry: string | null; // ISO 3166 alpha-2
  billingAddress: BillingAddress | null;
  description: string | null;
  priceCents: number | null;
  currency: "usd";
  priceReason: string | null;
  termsHash: string | null;
  termsLockedAt: string | null;
  buyerApprovedAt: string | null;
  ladder: Ladder | null; // pre-agreed expansion steps offered with this order
  ladderRef: string | null; // set when this order exercises a step: "<licenceId>:<stepId>"
  stripeCheckoutSessionId: string | null;
  stripeCustomerId: string | null;
  stripePaymentIntentId: string | null;
  amountPaidCents: number | null; // as reported by the verified webhook
  currencyPaid: string | null;
  paidAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BillingAddress {
  line1: string;
  line2?: string;
  city: string;
  postalCode?: string;
  state?: string;
  country: string; // ISO 3166 alpha-2
}

// One line of the media plan the user supplies.
export interface MediaPlanLine {
  channel: Channel;
  territory: Territory;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
}

// What the discovery agent proposed. Nothing here is used until the user confirms it.
export interface DiscoveryResult {
  proposedLines: MediaPlanLine[];
  notes: string[]; // media plan items it could not map to a licensable use
  shortlist: { trackId: string; reason: string }[];
  summary: string;
  ranAt: string;
}

export interface Project {
  id: string;
  name: string;
  agencyName: string;
  brief: string;
  videoPath: string | null;
  mediaPlanText: string;
  mediaPlan: MediaPlanLine[]; // confirmed by the user
  mediaPlanConfirmedAt: string | null;
  discovery: DiscoveryResult | null;
  createdAt: string;
}
