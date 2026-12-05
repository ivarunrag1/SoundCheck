// Account agent: starts Checkout for an order or the subscription, and answers billing and licence
// questions for one agency. It cannot change agreed terms, mark anything paid, or spend credits:
// it has no tools that do, and the buyer spends a credit with a button.

import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { startCheckout, startSubscriptionCheckout } from "../billing";
import { activeSubscription, creditBalance, creditCovers, getAgency, listLedger } from "../credits";
import { getDb, getTrack, logEvent, type DB } from "../db";
import { now } from "../ids";
import { checkBillable, getOrder, listOrdersForProject } from "../orders";
import { PLAN } from "../plan";
import { dollars, PRICE_TABLE } from "../pricing";
import { listProjects } from "../projects";
import { getLicenceForOrder, licencePeriod } from "../release";
import { appUrl, getStripe } from "../stripe";
import { defineTool, runAgent, type AgentTool } from "./runtime";

const SYSTEM = `You are the account agent for a music licensing service used by small advertising agencies. You help one agency with billing and licences.

What you can do:
- get_account: the agency's subscription, licence credit balance, recent credit activity, and what one credit covers.
- list_orders: the agency's orders with status, price, licence and period, and whether each can be paid by card or with a credit.
- start_order_checkout: create a Stripe Checkout link for an accepted order. The buyer still pays on Stripe's page.
- start_subscription_checkout: create a Stripe Checkout link for the ${PLAN.name} (${dollars(PLAN.priceCents)}/month, ${PLAN.creditsPerPeriod} licence credits per month).

Rules:
- You cannot change agreed price or terms, mark a payment received, or spend a credit. To use a credit, the buyer clicks "Use 1 licence credit" on the order page.
- Never invent a status, price, licence or balance. Use the tools and report what they return.
- When a tool returns a Checkout link, give it to the user as a plain URL on its own line.
- Licences cover only the uses, territories and dates listed, based on the media plan the agency supplied. Say so if asked whether something is covered.
Keep replies short and plain.`;

function agencyOrders(db: DB, agencyName: string) {
  return listProjects(db)
    .filter((p) => p.agencyName.toLowerCase() === agencyName.toLowerCase())
    .flatMap((p) => listOrdersForProject(db, p.id).map((o) => ({ o, project: p })));
}

export function accountTools(db: DB, agencyId: string): AgentTool[] {
  const agency = () => getAgency(db, agencyId)!;
  return [
    defineTool({
      name: "get_account",
      description: "Read the agency's subscription status, credit balance, recent credit activity and what a credit covers.",
      schema: z.object({}),
      run: () => {
        const a = agency();
        const sub = activeSubscription(db, a.id);
        return {
          agency: a.name,
          billingDetailsOnFile: !!(a.billingName && a.billingAddress),
          subscription: sub ? { status: sub.status, paidUntil: sub.currentPeriodEnd } : null,
          plan: { name: PLAN.name, price: `${dollars(PLAN.priceCents)}/month`, creditsPerMonth: PLAN.creditsPerPeriod },
          creditBalance: creditBalance(db, a.id),
          recentCreditActivity: listLedger(db, a.id, 10),
          oneCreditCovers: `One order of YouTube, social or web video uses with a list price up to ${dollars(PLAN.maxListCentsPerCredit)}. Not TV, film, exclusive or political uses.`,
        };
      },
    }),
    defineTool({
      name: "list_orders",
      description: "List the agency's orders across its campaigns.",
      schema: z.object({}),
      run: () =>
        agencyOrders(db, agency().name).map(({ o, project }) => {
          const licence = getLicenceForOrder(db, o.id);
          const period = licence ? licencePeriod(licence, licence.issuedAt.slice(0, 10)) : null;
          const covers = creditCovers(o);
          return {
            orderId: o.id,
            campaign: project.name,
            track: getTrack(db, o.trackId)?.title,
            uses: o.uses.map((u) => `${PRICE_TABLE[u.channel].label} ${u.territory}`),
            kind: o.kind,
            status: o.status,
            price: o.priceCents === null ? null : dollars(o.priceCents),
            licence: licence ? { id: licence.id, from: period!.start, to: period!.end } : null,
            canPayByCard: checkBillable(o).ok,
            creditCanCover: covers.ok ? true : covers.reason,
          };
        }),
    }),
    defineTool({
      name: "start_order_checkout",
      description: "Create a Stripe Checkout link for one of the agency's accepted orders.",
      schema: z.object({ orderId: z.string() }),
      run: async ({ orderId }) => {
        const o = getOrder(db, orderId);
        if (!o || !agencyOrders(db, agency().name).some((x) => x.o.id === orderId)) throw new Error("No such order for this agency");
        return { checkoutUrl: await startCheckout(db, getStripe(), orderId, appUrl()) };
      },
    }),
    defineTool({
      name: "start_subscription_checkout",
      description: `Create a Stripe Checkout link for the ${PLAN.name}. Needs the agency's billing details on file.`,
      schema: z.object({}),
      run: async () => ({ checkoutUrl: await startSubscriptionCheckout(db, getStripe(), agencyId, appUrl()) }),
    }),
  ];
}

export function listAccountMessages(db: DB, agencyId: string) {
  return db.prepare("SELECT role, content FROM account_messages WHERE agency_id = ? ORDER BY id").all(agencyId) as {
    role: "user" | "agent";
    content: string;
  }[];
}

export async function runAccountTurn(agencyId: string, message: string, db: DB = getDb()): Promise<string> {
  if (!getAgency(db, agencyId)) throw new Error("Agency not found");
  const text = message.trim();
  if (!text) throw new Error("Message is empty");
  db.prepare("INSERT INTO account_messages (agency_id, role, content, created_at) VALUES (?, 'user', ?, ?)").run(agencyId, text, now());

  const history: Anthropic.Beta.BetaMessageParam[] = listAccountMessages(db, agencyId).map((m) => ({
    role: m.role === "user" ? "user" : "assistant",
    content: m.content,
  }));
  const result = await runAgent({ system: SYSTEM, tools: accountTools(db, agencyId), messages: history, effort: "medium" });
  const reply = result.text || "Done.";
  db.prepare("INSERT INTO account_messages (agency_id, role, content, created_at) VALUES (?, 'agent', ?, ?)").run(agencyId, reply, now());
  logEvent(db, null, "account_turn", { agencyId, trace: result.trace, stopReason: result.stopReason });
  return reply;
}
