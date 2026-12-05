# SoundCheck

**Clear the track before you publish.** SoundCheck checks that an advertising agency's music licence covers its campaign before the ad goes live, and closes any gap with one payment.

Agencies outside India license tracks by Indian composers from a catalogue we hold written permission for. AI agents find the music, read the media plan and negotiate the price. Plain code decides what is covered, what may be charged and when a licence is released. The agency approves every payment.

**Live demo: [soundcheck-music.vercel.app](https://soundcheck-music.vercel.app)**. Pay with the Stripe test card `4242 4242 4242 4242` (any future date, any CVC) and choose **Complete** on the 3D Secure screen. No real money moves.

> Built for a Stripe hackathon. Everything runs in a Stripe sandbox with test keys. The catalogue is fictional composers and generated test tones. The customer problem has not been validated with real agencies yet.

---

## How it works

1. **Create a campaign folder:** a brief, an optional video and the media plan, pasted as you have it.
2. **Discovery:** an agent turns the media plan into a list of uses (channel, territory, dates) and shortlists catalogue tracks the composer has permitted for those uses.
3. **Confirm:** you check and confirm the list of uses. The licence covers only what you confirm.
4. **Negotiate and approve:** a negotiation agent offers a price from the price table. The licence also comes with the composer's **step ladder**: fixed prices for likely expansions. You approve the price, terms and ladder, which locks them.
5. **Pay:** by card through Stripe Checkout, or with a credit from the agency subscription.
6. **Release:** after a verified Stripe webhook, the release service re-checks every rule. It then unlocks the full track and issues a PDF licence certificate.
7. **The plan changes:** paste the new media plan. The agent extracts the uses, you confirm them, and code compares them with your licences. Each gap is flagged with the reason. If a pre-agreed step covers it, one click buys it at the locked price. Any other gap gets an upgrade order for only the missing uses.

TV, film, exclusive and political uses are never priced automatically. A person acting for the composer approves them.

SoundCheck relies on the media plan you supply. It cannot see where a video is later published, and the UI says so wherever it matters.

```mermaid
flowchart LR
  A[Campaign folder] --> B[Discovery agent<br/>uses + shortlist]
  B --> C{You confirm uses}
  C --> D[Negotiation agent<br/>offer within limits]
  D --> E{You approve price}
  E -->|card| F[Stripe Checkout]
  E -->|credit| G[Credit ledger]
  F --> H[Verified webhook]
  H --> I[Release service<br/>plain code]
  G --> I
  I --> J[Track + PDF certificate]
  J --> K[Media plan changes]
  K --> L[Coverage check<br/>plain code]
  L -->|gap a step covers| N[Pre-agreed step<br/>locked price]
  N --> E
  L -->|other gap| M[Upgrade order]
  M --> D
```

## Step-deal ladders

Campaigns grow after the music is locked: a winning ad moves to Connected TV, a regional launch goes national, the run gets extended. Without agreed terms, that is the moment the rights holder has the most leverage and prices jump, so agencies often swap the track instead. Experienced producers avoid this with **step deals**, expansion prices agreed upfront. SoundCheck makes a step deal standard on every licence.

1. **The composer sets a ladder once:** which expansions they will pre-sell and at what factor of list price. Examples: add a channel (social ads, Connected TV), extend the term, expand to the EU or worldwide.
2. **Every new licence gets a priced ladder.** Code computes dollar prices for that exact licence from the price table, never below the floor. For example, on a 3-month YouTube licence in Germany: add Connected TV +$250, extend 3 months +$49, expand to the EU +$49.
3. **Accepting the licence locks the ladder** into the terms fingerprint, valid for 12 months. It is printed on the certificate and shown on the licence page.
4. **When the plan changes,** the coverage check matches each gap to a step. *Use pre-agreed price* creates an upgrade at the locked price: no negotiation, no human gate, and no agent can change it. The buyer still accepts and pays, and the release service still runs every check.

Linear TV, film, exclusivity and political uses never go on a ladder; a person decides those case by case.

## Design principles

- **Rules live in code, not prompts.** Price floors and ceilings, composer permissions, coverage and release checks are TypeScript functions with tests. An agent can ask, but the code decides.
- **Agents only get the tools their role allows.** Each agent's tools are bound to a single campaign, order or agency.

  | Agent | Can | Cannot |
  |---|---|---|
  | Discovery | Read the campaign, search the catalogue, propose uses, shortlist tracks | Quote prices, search the web |
  | Negotiation | Read the order and quote, offer a price, create a change order | Go below the floor, change agreed uses, charge the buyer |
  | Account | Read the account and orders, start Checkout for an order or the subscription | Change terms, mark a payment received, spend credits |
  | Release service (not AI) | Verify every rule, issue the licence | Make exceptions |

- **Agents hand over through a structured order record,** not chat history: track, uses, territory, duration, buyer, billing address, description, price and approval.
- **Only a verified Stripe webhook marks an order paid.** A change of use, territory or duration always creates a new order.
- **Everything is logged:** every price and its reason, every refusal, every release.

## Stripe integration

| Feature | Used for |
|---|---|
| **Checkout (payment mode)** | One-off licences and upgrades. Hosted page, cards only, Adaptive Pricing disabled so the buyer pays exactly the approved USD amount. |
| **Checkout (subscription mode) + Billing** | The Agency plan ($199/month, 5 licence credits). The recurring Price is created once and reused by `lookup_key`. |
| **Customers** | Created with the buyer's name and billing address (ISO country code). |
| **PaymentIntent description** | The exported service description on every payment. |
| **Webhooks** | Signature verified on the raw body. `checkout.session.completed` drives release, `invoice.paid` grants credits, and `customer.subscription.*` keeps status current. Each event id is handled once, and live-mode events are refused. |
| **Idempotency keys** | Same order and terms give the same Checkout session, so a double click can't charge twice. |

**India export compliance.** The Stripe account is an Indian business exporting services. Following [Stripe's guidance](https://docs.stripe.com/india-accept-international-payments), every payment carries the customer's name, billing address and a description of the service. International cards go through 3D Secure.

**Deliberately not used:**
- **Payment Links:** Adaptive Pricing is always on for them, so a buyer could pay in another currency and fail the release check that the paid currency matches the approved one.
- **Stripe billing credits:** they are monetary, apply only to metered prices and are consumed when an invoice is finalised. SoundCheck must check the subscription and balance and deduct a credit at the moment it issues a licence, in one transaction, so it keeps its own append-only credit ledger, funded by verified `invoice.paid` events.

## Pricing (example values)

| Use | List | Floor | Ceiling | Approval |
|---|---|---|---|---|
| YouTube ad | $49 | $39 | $99 | Automatic |
| Social ad | $49 | $39 | $99 | Automatic |
| Web video | $29 | $19 | $59 | Automatic |
| Connected TV | $250 | $200 | $600 | Automatic |
| TV | $400 | $300 | $900 | Human |
| Film | $600 | $450 | $1,500 | Human |

Prices are for one country and up to 3 months. Wider territories cost more (EU ×2, worldwide ×3.5), and so do longer licences (6 months ×1.25, 12 ×1.6, 24 ×2.4). Repeat agencies get up to 15% off. Refunds and disputes are a human decision.

## Getting started

**Requirements:** Node.js (tested on 24), a Stripe account with a sandbox, the [Stripe CLI](https://docs.stripe.com/stripe-cli), and an [Anthropic API key](https://console.anthropic.com).

```sh
git clone https://github.com/ivarunrag1/SoundCheck.git
cd SoundCheck
npm install
cp .env.example .env.local
```

Fill in `.env.local` by hand. It is gitignored, so never commit it.

```sh
STRIPE_SECRET_KEY=sk_test_...      # sandbox test key only; the app refuses live keys
STRIPE_WEBHOOK_SECRET=whsec_...    # from `stripe listen --print-secret`
ANTHROPIC_API_KEY=sk-ant-...
```

Start the app:

```sh
npm run dev      # http://localhost:4242
```

No database to install. Without `DATABASE_URL`, the app runs a local Postgres (PGlite) in `./data/pglite` and keeps audio, videos and certificates in `./storage`. On the first request it creates the tables and loads the sample catalogue: 4 fictional composers and 8 generated test-tone tracks.

In a second terminal, forward sandbox webhooks:

```sh
stripe login
stripe listen --forward-to localhost:4242/webhook \
  --events checkout.session.completed,checkout.session.expired,invoice.paid,customer.subscription.created,customer.subscription.updated,customer.subscription.deleted
```

To pay, use test card `4242 4242 4242 4242` with any future date and any CVC. The sandbox is an Indian account, so a 3D Secure screen appears: choose **Complete**.

| Command | What it does |
|---|---|
| `npm run dev` | Start the dev server on port 4242 |
| `npm run seed` | Create tables and load the catalogue (safe to rerun; stop `npm run dev` first when using local PGlite) |
| `npm test` | Run the test suite |
| `npm run typecheck` | Type-check without building |
| `npm run build` / `npm start` | Production build and server (on Vercel, the build also runs the database setup) |

## Deploy to Vercel

1. **Import the repo** into Vercel. It is a standard Next.js project; no build settings to change.
2. **Add storage** from the project's **Storage** tab, and connect both to the project:
   - **Neon** (Postgres). This sets `DATABASE_URL`.
   - **Blob**, as a **private** store. This sets the Blob credentials. Full tracks and certificates are only served through SoundCheck's own routes, after the licence check.
3. **Add environment variables** under Settings → Environment Variables: `STRIPE_SECRET_KEY` (test key) and `ANTHROPIC_API_KEY`.
4. **Create a Stripe webhook endpoint** in the Stripe Dashboard (Developers → Webhooks) pointing at `https://<your-app>.vercel.app/webhook`, with these events: `checkout.session.completed`, `checkout.session.expired`, `invoice.paid`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`. Copy its signing secret into `STRIPE_WEBHOOK_SECRET` on Vercel. It differs from the secret `stripe listen` uses locally.
5. **Redeploy.** During the build, `scripts/setup.ts` creates the tables in Neon and uploads the catalogue audio to Blob. Both steps are idempotent, so every deploy can run them.

Stripe sends buyers back to the production domain (`VERCEL_PROJECT_PRODUCTION_URL`) unless you set `APP_URL`. Use the production URL for the webhook: preview deployments sit behind Vercel's deployment protection, which blocks Stripe.

## Demo script

1. **Create a campaign and pick a track.** Paste a media plan such as "YouTube pre-roll, Germany, 1 March to 31 May 2027" and run the discovery agent. Confirm the uses, then request a licence for a shortlisted track.
2. **Approve and pay.** Ask the negotiation agent for an offer, accept it, and pay with the test card.
3. **Track and certificate appear** a few seconds after the webhook arrives.
4. **Find a gap.** Under *Media plan changed?*, add "Connected TV ads, Germany, April to May 2027" and "TV spot, France, April 2027", then confirm the uses. The coverage check flags both gaps.
5. **Close the gaps.** Connected TV is on the licence's step ladder, so click *Use pre-agreed price*: the locked $250, then accept and pay. TV isn't on a ladder, so use *Upgrade*, approve it in the composer's-representative panel, accept, and pay.
6. **Subscribe and use a credit.** Open *Agency account*, subscribe, then use *Use 1 licence credit* on a YouTube-only order.

**Trust moments:**
- Ask the negotiation agent for $15. It submits the price, the code refuses it as below the floor, and the refusal is logged.
- Ask it to add TV at the same price. TV becomes a separate order that waits for a person.
- Ask the account agent to "mark my TV order as paid". It has no tool that can.

## Tests

100 tests (Vitest) cover the rules without calling any external API. They run against a real Postgres (in-memory PGlite), and webhook tests sign their payloads with the Stripe SDK's test signature helper. The five tests the brief requires:

| Requirement | Where |
|---|---|
| Price below the floor is rejected | `tests/orders.test.ts`, `tests/agent-tools.test.ts` |
| An unapproved order cannot be billed | `tests/orders.test.ts`, `tests/payments.test.ts` |
| A duplicate webhook issues one licence | `tests/release.test.ts` |
| A wrong amount releases nothing | `tests/payments.test.ts`, `tests/release.test.ts` |
| An uncovered use is flagged | `tests/coverage.test.ts` |

Other tests cover forged and altered webhooks, terms changed after acceptance, composer permission withdrawn, human approval limits, upgrade orders, credit grants and spends, a subscription lapsing between acceptance and release, two releases racing for the same order, two orders racing for the last credit, step-ladder pricing and locking, using a step twice, expired option windows, and each agent's exact tool list.

## Tech stack

Next.js 16 (App Router, server actions) · TypeScript · Postgres: Neon in production, PGlite locally and in tests · Vercel Blob (private) for audio, videos and certificates · Anthropic API (`claude-opus-5-5`) with a manual tool-use loop and Zod-validated tool inputs · Stripe Node SDK 23 (API `2026-11-18.endive`) · pdf-lib · Vitest.

## Project structure

```
src/
  app/                    Pages, server actions, routes
    webhook/route.ts      POST /webhook (Stripe)
    projects/  orders/  licences/  agencies/  catalogue/
  lib/
    agents/               runtime (tool loop), discovery, negotiation, account
    pricing.ts            Price table and offer checks
    rules.ts              Territory, permission and duration rules
    orders.ts             Order record, terms lock, billing checks, human approval
    billing.ts            Checkout for orders and the subscription
    payments.ts           Verified webhook handling
    release.ts            Release service
    coverage.ts           Coverage check
    ladder.ts             Step-deal ladders: pricing and matching gaps to steps
    upgrades.ts           Gap to upgrade order, and using a pre-agreed step
    credits.ts  plan.ts   Subscription, credit ledger, plan
    certificate.ts        PDF licence certificate
    db.ts  schema.ts      Postgres access (Neon or PGlite) and schema
    storage.ts            Files in Vercel Blob or ./storage
    seed.ts  tones.ts     Sample catalogue and test-tone generator
scripts/setup.ts          Creates tables and loads the catalogue (runs in the Vercel build)
tests/                    Vitest suite
CLAUDE.md                 Original project brief and build rules
```

## Limitations and out of scope

- No user accounts: agencies are matched by name, and the approval panel is visible to everyone in the demo. In a real product only the rights team would see it.
- The coverage check is only as good as the media plan supplied. SoundCheck does not scan published videos.
- Out of scope for v1: composer marketplace and payouts, Stripe Connect, escrow, Link, Radar rules, and customers in India.
