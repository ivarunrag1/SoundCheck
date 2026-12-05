// Shared domain types. Money is always integer cents.

export const CHANNELS = ["youtube_ad", "social_ad", "web_video", "tv", "film"] as const;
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

export interface Composer {
  id: string;
  name: string;
  city: string;
  permission: ComposerPermission;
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
