// Display helpers: turn codes and ISO dates into what people read.

import { PRICE_TABLE } from "./pricing";
import type { OrderStatus, Territory, Use } from "./types";

const regionNames = new Intl.DisplayNames(["en"], { type: "region" });

export function territoryName(t: Territory): string {
  if (t === "WORLD") return "Worldwide";
  if (t === "EU") return "European Union";
  try {
    return regionNames.of(t) ?? t;
  } catch {
    return t;
  }
}

export function useLabel(u: Use): string {
  return `${PRICE_TABLE[u.channel].label} · ${territoryName(u.territory)}`;
}

export function channelLabel(c: Use["channel"]): string {
  return PRICE_TABLE[c].label;
}

// "1 Mar 2027"
export function shortDate(iso: string): string {
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso);
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

// "1 Mar – 31 May 2027", or across years "1 Dec 2026 – 4 Mar 2027"
export function dateRange(start: string, end: string): string {
  const a = new Date(`${start}T00:00:00Z`);
  const b = new Date(`${end}T00:00:00Z`);
  const sameYear = a.getUTCFullYear() === b.getUTCFullYear();
  const left = a.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }), timeZone: "UTC" });
  return `${left} – ${shortDate(end)}`;
}

export function dateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export const STATUS_LABEL: Record<OrderStatus, string> = {
  draft: "Draft",
  pending_human: "Awaiting approval",
  offered: "Offer ready",
  accepted: "Ready to pay",
  paid: "Paid",
  released: "Licensed",
  cancelled: "Cancelled",
};
