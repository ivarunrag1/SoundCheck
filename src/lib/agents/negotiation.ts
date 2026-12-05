// Negotiation agent: offers price and terms for one order within the price table's limits.
// It cannot go below the floor (offerTerms refuses), cannot change an order's uses, and has
// no billing tools, so it cannot charge the buyer.

import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { getComposer, getDb, getTrack, logEvent, type DB } from "../db";
import { addMessage, createDraftOrder, getOrder, listMessages, offerTerms, quoteForOrder } from "../orders";
import { dollars } from "../pricing";
import { getProject, isRepeatAgency } from "../projects";
import { CHANNELS, DURATIONS_MONTHS } from "../types";
import { defineTool, runAgent, type AgentTool } from "./runtime";

const SYSTEM = `You are the negotiation agent for a music licensing service. You talk with a buyer at a small advertising agency about one order.

What you can do:
- get_order: read the order record, its quote (list price, floor, ceiling), and whether the agency is a repeat customer.
- offer_terms: offer a price for this order. Start at the list price. Repeat agencies may get up to 15% off. The tool checks every price against the rules and refuses any that break them.
- create_change_order: if the buyer wants a different use, territory or duration, create a new order for it. You cannot change this order's uses.

Pre-agreed options: a new licence comes with the composer's step ladder, fixed prices for likely expansions (another channel, a longer term, a wider territory). get_order lists them. Mention them when the buyer asks what growing the campaign would cost. They lock when the buyer accepts. Orders that use a step have a pre-agreed price that nobody can change.

Rules:
- Whenever the buyer names a specific price, submit exactly that price with offer_terms, even if you expect it to be refused. The price rules live in the tool, not in your judgement, and every refusal must be recorded. If it is refused, the earlier offer stands; tell the buyer plainly why.
- Never propose a price below the floor or above the ceiling yourself.
- Do not tell the buyer the floor or the ceiling.
- TV, film, exclusive and political uses always need a human to approve them. You cannot price them; say a person will review the request.
- You cannot take payment, accept on the buyer's behalf, or mark anything paid. The buyer accepts with the Accept button on the order page, then pays.
- If a tool refuses, tell the buyer plainly why, in one or two sentences.

Keep replies short and plain: a few sentences, prices in US dollars.`;

export function negotiationTools(db: DB, orderId: string): AgentTool[] {
  return [
    defineTool({
      name: "get_order",
      description: "Read this order record, its quote and the agency's repeat status.",
      schema: z.object({}),
      run: async () => {
        const o = (await getOrder(db, orderId))!;
        const track = (await getTrack(db, o.trackId))!;
        const composer = (await getComposer(db, track.composerId))!;
        const project = (await getProject(db, o.projectId))!;
        const q = quoteForOrder(o);
        return {
          order: {
            id: o.id,
            status: o.status,
            track: track.title,
            composer: composer.name,
            uses: o.uses,
            durationMonths: o.durationMonths,
            exclusive: o.exclusive,
            political: o.political,
            offeredPrice: o.priceCents === null ? null : dollars(o.priceCents),
            termsLocked: !!o.termsLockedAt,
          },
          quote: {
            listPrice: dollars(q.listCents),
            listCents: q.listCents,
            floorCents: q.floorCents,
            ceilingCents: q.ceilingCents,
            requiresHuman: q.requiresHuman,
            humanReasons: q.humanReasons,
            breakdown: q.reasons,
          },
          repeatAgency: await isRepeatAgency(db, project.agencyName),
          preAgreedOptions: o.ladder
            ? { lockOnAcceptance: !o.termsLockedAt, validUntil: o.ladder.optionsUntil, steps: o.ladder.steps.map((s) => ({ label: s.label, price: dollars(s.priceCents) })) }
            : null,
          usesPreAgreedStep: !!o.ladderRef,
          composerPermits: composer.permission.channels,
        };
      },
    }),
    defineTool({
      name: "offer_terms",
      description: "Offer a price, in US cents, for this order with a short reason. Refused if it breaks the price rules.",
      schema: z.object({ priceCents: z.number().int(), reason: z.string() }),
      run: async ({ priceCents, reason }) => {
        const r = await offerTerms(db, orderId, priceCents, reason, "negotiation_agent");
        if (!r.ok) throw new Error(r.reason);
        return { offered: dollars(r.order.priceCents!), status: r.order.status };
      },
    }),
    defineTool({
      name: "create_change_order",
      description:
        "Create a new order for a changed use, territory or duration. The new order is priced by the rules; TV, film, exclusive and political uses go to a human.",
      schema: z.object({
        uses: z.array(z.object({ channel: z.enum(CHANNELS), territory: z.string() })).min(1),
        durationMonths: z.union(DURATIONS_MONTHS.map((d) => z.literal(d))),
        exclusive: z.boolean(),
        political: z.boolean(),
      }),
      run: async ({ uses, durationMonths, exclusive, political }) => {
        const parent = (await getOrder(db, orderId))!;
        const kind = parent.status === "paid" || parent.status === "released" ? "upgrade" : "one_off";
        const o = await createDraftOrder(
          db,
          {
            projectId: parent.projectId,
            trackId: parent.trackId,
            uses,
            durationMonths,
            startDate: parent.startDate ?? undefined,
            exclusive,
            political,
            kind,
            parentOrderId: parent.id,
          },
          "negotiation_agent",
        );
        const q = quoteForOrder(o);
        return {
          newOrderId: o.id,
          status: o.status,
          listPrice: q.requiresHuman ? null : dollars(q.listCents),
          needsHuman: q.humanReasons,
        };
      },
    }),
  ];
}

export async function runNegotiationTurn(orderId: string, buyerMessage: string, dbIn?: DB): Promise<string> {
  const db = dbIn ?? (await getDb());
  if (!(await getOrder(db, orderId))) throw new Error("Order not found");
  const text = buyerMessage.trim();
  if (!text) throw new Error("Message is empty");
  await addMessage(db, orderId, "buyer", text);

  // Rebuild the conversation from text turns only. The order record, not this history, is the source of truth.
  const history: Anthropic.Beta.BetaMessageParam[] = (await listMessages(db, orderId)).map((m) => ({
    role: m.role === "buyer" ? "user" : "assistant",
    content: m.content,
  }));
  history[0] = { role: "user", content: `[Order ${orderId}]\n${history[0].content as string}` };

  const result = await runAgent({ system: SYSTEM, tools: negotiationTools(db, orderId), messages: history, effort: "medium" });
  const reply = result.text || "I've updated the order.";
  await addMessage(db, orderId, "agent", reply);
  await logEvent(db, orderId, "negotiation_turn", { trace: result.trace, stopReason: result.stopReason });
  return reply;
}
