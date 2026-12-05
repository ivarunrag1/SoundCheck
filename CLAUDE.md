# Project brief: pre-publish music licence check

## What we are building
Before an agency publishes, the product checks that its music licence covers the campaign, and fixes any gap in one payment.

- Customer: small advertising agencies outside India.
- Music: Indian composers, from a catalogue we have written permission to license.
- Context: hackathon using Stripe. Judged on originality, why a customer would buy, an end-to-end product, and depth of Stripe use.
- The customer pain is not yet validated. Do not invent customer quotes or traction.

## How a user works
1. Creates a project (campaign folder) with a brief, a video and a media plan.
2. Agents find tracks, list the planned uses and draft the request.
3. The user approves the price and terms, then pays.
4. The track and a licence certificate are released.
5. When the media plan changes, the product checks it again and offers an upgrade for any gap.

The user approves every payment. The check relies on the media plan the user supplies; it cannot see where a video is later published. Say this in the UI.

## Components
| Component | Does | Must never |
|---|---|---|
| Discovery agent | Reads the project, finds catalogue tracks, turns the media plan into a list of uses, drafts the request | Quote a final price, search the open web |
| Negotiation agent | Offers price and terms within the composer's limits, creates the order | Go below the floor, charge the buyer |
| Account agent | Starts Checkout or a subscription, answers billing and licence questions | Change agreed terms, mark a payment received |
| Release service (plain code, not an AI) | Verifies the rules, releases track and certificate | Make exceptions |

Rules live in code, not in prompts. Each agent only gets the tools its role allows.

## Order record (how agents hand over)
Agents share a structured record, not chat history: track, intended uses, territory, duration, buyer name, billing address (ISO 3166 alpha-2 country), description, price from the price table, buyer approval.

- Only the negotiation agent writes offered terms. They lock when the buyer accepts.
- Only a verified Stripe webhook marks an order paid.
- A change of use, territory or duration creates a new order.
- The billing tool rejects an order with missing fields or no approval.

## Release checks (all must pass)
- Webhook signature verified and payment status is paid.
- Amount and currency match the approved order.
- Terms unchanged since acceptance.
- Composer permission covers the use.
- Licence not already issued (repeated webhooks must be harmless).
- For credit orders: active subscription, covered use, enough credits. Re-check before issuing and deducting.

## Coverage check
Plain code compares the list of uses with the licence terms. The AI only extracts the uses; the user confirms the list before the comparison.

## Pricing (example values, made up)
- YouTube ad: base $49, floor $39, ceiling $99.
- Wider territory or longer duration costs more.
- Repeat agency discount: 15% at most.
- TV, film, exclusive and political uses: a human approves, never automatic.
- Refunds and disputes: human decision in v1.
- Log every price, its reason and every release.

## Stripe
- Sandbox only, cards only, test keys only.
- Checkout for one-off licences.
- Checkout or a Payment Link for upgrades.
- Billing subscription that grants licence credits. Check the current Stripe docs before choosing between Stripe billing credits and our own credit ledger.
- Webhooks drive release (`checkout.session.completed`) and credit grants.
- Indian account exporting services: collect customer name and billing address and send a description. Check https://docs.stripe.com/india-accept-international-payments before building payment code.

## Out of scope
Composer marketplace, payouts, Connect, escrow, Link, Radar rules, domestic (India) customers, scanning published videos.

## Suggested stack (a proposal, change if there is a better reason)
- Next.js with TypeScript, on port 4242, webhook at `POST /webhook`.
- SQLite for data, local files for sample tracks.
- Anthropic API with tool use for the three agents.

## Secrets
Keys go in `.env.local`, which the user fills in by hand: `STRIPE_SECRET_KEY` (test key), `STRIPE_WEBHOOK_SECRET`, `ANTHROPIC_API_KEY`. Add it to `.gitignore` before the first commit. Never print keys or put them in code. Commit a `.env.example` with empty values.

## Build order
Finish and demo each step before starting the next.

0. Skeleton: 5 to 10 placeholder tracks (generated test tones are fine), price table, data model.
1. Project folder, simple discovery, negotiation, order record.
2. Checkout and webhook.
3. Release service: track and certificate.
4. Coverage check against a new media plan.
5. Paid upgrade.
6. Account agent: subscription and spending a credit.

## Demo
1. Create a campaign folder and pick a track.
2. Approve price and terms, pay with a test card.
3. Track and certificate appear after the webhook.
4. Add TV in France to a YouTube Germany licence: the gap is flagged.
5. Pay for the upgrade.
6. Subscribe and use a credit.
Trust moment: ask the agent to go below the floor, or to add TV at the same price. It is refused.

## Tests that must exist
Price below floor rejected; unapproved order cannot be billed; duplicate webhook issues one licence; wrong amount releases nothing; uncovered use is flagged.
