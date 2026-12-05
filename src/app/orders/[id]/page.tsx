import Link from "next/link";
import { notFound } from "next/navigation";
import { activeSubscription, creditBalance, creditCovers, findAgencyByName, type Agency } from "@/lib/credits";
import { getComposer, getDb, getTrack } from "@/lib/db";
import { dateRange, dateTime, shortDate } from "@/lib/format";
import { checkBillable, getOrder, licenceEndDate, listMessages, listOrdersForProject, quoteForOrder } from "@/lib/orders";
import { dollars } from "@/lib/pricing";
import { getProject } from "@/lib/projects";
import { getLicenceForOrder, licencePeriod } from "@/lib/release";
import type { BillingAddress, Order } from "@/lib/types";
import { acceptOrderAction, humanDecisionAction, negotiateAction, payAction, releaseAction, useCreditAction } from "../../actions";
import { PaymentWatcher, SubmitButton } from "../../components";
import { Crumbs, KeyValues, PageHeader, StatusPill, Timeline, UseChips } from "../../ui";

export const dynamic = "force-dynamic";
// Agent calls (discovery, negotiation, account) can take a minute; give server actions room.
export const maxDuration = 120;

function timeline(order: Order, requiresHuman: boolean): { steps: string[]; current: number } {
  if (order.kind === "credit") {
    const steps = ["Requested", "Credit approved", "Licensed"];
    return { steps, current: order.status === "released" ? 3 : order.status === "accepted" ? 2 : 1 };
  }
  const steps = ["Requested", ...(requiresHuman ? ["Human approval"] : []), "Offer", "Accepted", "Paid", "Licensed"];
  const next: Record<string, string> = {
    draft: "Offer",
    pending_human: "Human approval",
    offered: "Accepted",
    accepted: "Paid",
    paid: "Licensed",
  };
  return { steps, current: order.status === "released" ? steps.length : steps.indexOf(next[order.status] ?? "Requested") };
}

function AddressFields({ name, address }: { name: string; address?: BillingAddress | null }) {
  return (
    <>
      <label>
        Buyer name <span className="hint">person or company, shown on the licence</span>
        <input name="buyerName" required defaultValue={name} />
      </label>
      <label>
        Street address
        <input name="line1" required defaultValue={address?.line1} />
      </label>
      <div className="form-row">
        <label className="grow">
          City
          <input name="city" required defaultValue={address?.city} />
        </label>
        <label>
          Postcode
          <input name="postalCode" size={8} defaultValue={address?.postalCode} />
        </label>
        <label>
          Country
          <input
            name="country"
            required
            maxLength={2}
            size={4}
            placeholder="DE"
            pattern="[A-Za-z]{2}"
            title="Two-letter country code, e.g. DE"
            defaultValue={address?.country}
          />
        </label>
      </div>
    </>
  );
}

export default async function OrderPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; checkout?: string }>;
}) {
  const { id } = await params;
  const { error, checkout } = await searchParams;
  const db = await getDb();
  const order = await getOrder(db, id);
  if (!order) notFound();
  const project = (await getProject(db, order.projectId))!;
  const track = (await getTrack(db, order.trackId))!;
  const composer = (await getComposer(db, track.composerId))!;
  const q = quoteForOrder(order);
  const messages = await listMessages(db, id);
  const children = (await listOrdersForProject(db, project.id)).filter((o) => o.parentOrderId === id);
  const billable = checkBillable(order);
  const canNegotiate = order.status === "draft" || order.status === "offered";
  const agency: Agency | null = await findAgencyByName(db, project.agencyName);
  const subscribed = agency ? await activeSubscription(db, agency.id) : null;
  const credits = agency ? await creditBalance(db, agency.id) : 0;
  // A pre-agreed step is bought at its locked price, so a credit (priced at list) cannot stand in for it.
  const canUseCredit = canNegotiate && !order.ladderRef && creditCovers(order).ok;
  const licence = await getLicenceForOrder(db, id);
  const period = licence
    ? licencePeriod(licence, licence.issuedAt.slice(0, 10))
    : order.startDate
      ? { start: order.startDate, end: licenceEndDate(order.startDate, order.durationMonths) }
      : null;
  const blocked = await db.one<{ detail_json: string }>(
    "SELECT detail_json FROM event_log WHERE order_id = $1 AND kind = 'release_blocked' ORDER BY id DESC LIMIT 1",
    [id],
  );
  const blockedFailures: string[] = blocked ? JSON.parse(blocked.detail_json).failures : [];
  const tl = timeline(order, q.requiresHuman);
  const agencyLink = `/agencies/open?name=${encodeURIComponent(project.agencyName)}`;
  const kindLabel = order.kind === "upgrade" ? "Upgrade order" : order.kind === "credit" ? "Credit order" : "Licence order";

  const creditOption = canUseCredit && (
    <div className="alt-option">
      <h4>Or use a licence credit</h4>
      {subscribed && credits > 0 ? (
        <>
          <p className="muted small">
            You have {credits} credit{credits === 1 ? "" : "s"}. The licence is issued straight away; the credit is only deducted if every
            release check passes.
          </p>
          <form action={useCreditAction} className="stack">
            <input type="hidden" name="orderId" value={order.id} />
            <AddressFields name={agency?.billingName ?? project.agencyName} address={agency?.billingAddress} />
            <label className="check">
              <input type="checkbox" name="approve" /> I approve using 1 licence credit for these terms.
            </label>
            <div>
              <SubmitButton className="secondary" pendingText="Checking and issuing…">
                Use 1 licence credit
              </SubmitButton>
            </div>
          </form>
        </>
      ) : (
        <p className="muted small">
          {subscribed ? "No credits left this month." : "Subscribers can cover an order like this with a credit."}{" "}
          <Link href={agencyLink}>Agency account</Link>
        </p>
      )}
    </div>
  );

  let next: React.ReactNode = null;
  if (order.status === "cancelled") {
    next = (
      <section className="panel next">
        <h3>This order was cancelled</h3>
        <p className="muted">Nothing was charged. Request a new licence from the campaign if you still need these uses.</p>
      </section>
    );
  } else if (order.status === "pending_human") {
    next = (
      <section className="panel next approval">
        <div className="agent-label">Composer&apos;s representative · human approval</div>
        <h3>A person sets the price for this order</h3>
        <p>
          {q.humanReasons.join("; ")}. No agent can price it. Someone acting for {composer.name} reviews the request.
        </p>
        <p className="muted small">
          Demo: in the product only the rights team sees this panel; here you play that person. Guide: list {dollars(q.listCents)}, allowed{" "}
          {dollars(q.floorCents)} – {dollars(q.ceilingCents)}.
        </p>
        <form action={humanDecisionAction} className="stack">
          <input type="hidden" name="orderId" value={order.id} />
          <div className="form-row">
            <label className="grow">
              Your name
              <input name="approver" required placeholder="Rights team member" />
            </label>
            <label>
              Price (USD)
              <input name="price" inputMode="decimal" defaultValue={(q.listCents / 100).toFixed(2)} size={10} />
            </label>
          </div>
          <label>
            Note <span className="hint">optional, logged with the decision</span>
            <input name="note" placeholder="National TV, one 30s spot" />
          </label>
          <div className="row">
            <button type="submit" name="decision" value="approve">
              Approve as composer&apos;s representative
            </button>
            <button type="submit" name="decision" value="decline" className="secondary">
              Decline
            </button>
          </div>
        </form>
      </section>
    );
  } else if (order.status === "draft") {
    next = (
      <section className="panel next">
        <h3>Get a price</h3>
        <p className="muted">
          The negotiation agent offers a price from the price table, within the composer&apos;s limits. Nothing is charged until you approve
          and pay.
        </p>
        {messages.length === 0 ? (
          <form action={negotiateAction}>
            <input type="hidden" name="orderId" value={order.id} />
            <input type="hidden" name="message" value="Please make me an offer for this licence." />
            <SubmitButton pendingText="Agent is preparing an offer…">Ask for an offer</SubmitButton>
          </form>
        ) : (
          <p className="small">Continue in the chat below.</p>
        )}
        {creditOption}
      </section>
    );
  } else if (order.status === "offered") {
    next = (
      <section className="panel next">
        <h3>
          Approve <span className="gradient-text">{dollars(order.priceCents!)}</span> and these terms
        </h3>
        <p className="muted">
          {order.ladderRef
            ? "This price was pre-agreed when you accepted your licence, so there is nothing to negotiate. Accept, pay, and the licence is issued."
            : "Accepting locks the price and terms. Any later change of use, territory or dates needs a new order."}
        </p>
        <form action={acceptOrderAction} className="stack">
          <input type="hidden" name="orderId" value={order.id} />
          <AddressFields name={project.agencyName} address={agency?.billingAddress} />
          <label className="check">
            <input type="checkbox" name="approve" /> I approve this price and these terms.
          </label>
          <div>
            <SubmitButton>Accept and continue to payment</SubmitButton>
          </div>
        </form>
        {creditOption}
      </section>
    );
  } else if (order.status === "accepted" && order.kind !== "credit") {
    next = (
      <section className="panel next">
        <h3>Pay {dollars(order.priceCents!)} by card</h3>
        {checkout === "success" ? (
          <PaymentWatcher />
        ) : billable.ok ? (
          <>
            {checkout === "cancelled" && <p className="muted">Checkout was cancelled. You have not been charged.</p>}
            <p className="muted">You pay on Stripe&apos;s secure page. The order is marked paid only when Stripe confirms the payment to us.</p>
            <form action={payAction}>
              <input type="hidden" name="orderId" value={order.id} />
              <SubmitButton pendingText="Opening Stripe Checkout…">Pay {dollars(order.priceCents!)}</SubmitButton>
            </form>
            <p className="hint test-card">
              Test card <code>4242 4242 4242 4242</code>, any future date and CVC. Choose Complete on the 3D Secure screen.
            </p>
          </>
        ) : (
          <ul className="error">
            {billable.problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        )}
      </section>
    );
  } else if (!licence && (order.status === "paid" || order.status === "accepted")) {
    next = (
      <section className="panel next">
        <h3>Issuing your licence</h3>
        {blockedFailures.length > 0 ? (
          <>
            <p>The release service did not issue a licence. A person needs to look at this:</p>
            <ul className="error">
              {blockedFailures.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          </>
        ) : (
          <p className="muted">{order.status === "paid" ? "Payment confirmed." : "Credit approved."} The licence has not been issued yet.</p>
        )}
        <form action={releaseAction}>
          <input type="hidden" name="orderId" value={order.id} />
          <SubmitButton className="secondary" pendingText="Checking…">
            Run release checks
          </SubmitButton>
        </form>
        <p className="hint">Runs the same checks as the webhook. It cannot skip any of them.</p>
      </section>
    );
  } else if (licence && period) {
    next = (
      <section className="panel next done">
        <h3>Your licence is ready</h3>
        <p>
          Covers these uses {dateRange(period.start, period.end)}.{" "}
          {order.kind === "credit" ? "Paid with 1 licence credit." : `Paid ${dollars(order.amountPaidCents ?? order.priceCents!)}.`}
        </p>
        <div className="row">
          <a className="button" href={`/licences/${licence.id}/track`}>
            Download track (WAV)
          </a>
          <a className="button secondary-link" href={`/licences/${licence.id}/certificate`} target="_blank" rel="noreferrer">
            Certificate (PDF)
          </a>
          <Link href={`/licences/${licence.id}`}>Licence page</Link>
        </div>
      </section>
    );
  }

  return (
    <>
      <Crumbs items={[{ href: "/", label: "Campaigns" }, { href: `/projects/${project.id}`, label: project.name }]} />
      <PageHeader
        eyebrow={`${kindLabel} · ${order.id}`}
        title={track.title}
        meta={
          <>
            {composer.name} <StatusPill status={order.status} />
          </>
        }
      />
      {error && <p className="error">{error}</p>}
      {order.status !== "cancelled" && <Timeline steps={tl.steps} current={tl.current} />}

      <div className="layout">
        <div className="main-col">
          {next}

          <section className="panel chat">
            <div className="panel-head">
              <h3>Negotiation agent</h3>
              <span className="hint">Cannot go below the floor, change uses, or charge you</span>
            </div>
            <div className="messages">
              {messages.length === 0 && <p className="muted small">No messages yet.</p>}
              {messages.map((m, i) => (
                <div key={i} className={`msg ${m.role}`}>
                  <div className="who">{m.role === "buyer" ? "You" : "Negotiation agent"}</div>
                  <div className="pre">{m.content}</div>
                </div>
              ))}
            </div>
            {canNegotiate ? (
              <form action={negotiateAction} className="compose">
                <input type="hidden" name="orderId" value={order.id} />
                <textarea name="message" rows={2} required placeholder="Ask a question or make a counter-offer" />
                <SubmitButton pendingText="Replying…">Send</SubmitButton>
              </form>
            ) : (
              <p className="hint">Negotiation is closed for this order.</p>
            )}
          </section>
        </div>

        <aside className="side-col">
          <section className="panel summary">
            <div className="price-big">
              {order.priceCents === null ? <span className="muted">Not priced yet</span> : dollars(order.priceCents)}
              {order.kind === "credit" && <span className="hint"> · 1 credit</span>}
            </div>
            <UseChips uses={order.uses} />
            <KeyValues
              rows={[
                ["Licence period", period ? dateRange(period.start, period.end) : `${order.durationMonths} months from issue`],
                ["Exclusive", order.exclusive ? "Yes" : "No"],
                ["Buyer", order.buyerName ?? "—"],
                ["Billing country", order.billingCountry ?? "—"],
                ["Terms", order.termsLockedAt ? `Locked ${dateTime(order.termsLockedAt)}` : "Open"],
              ]}
            />
            {!q.requiresHuman && (
              <details className="breakdown">
                <summary>Price breakdown</summary>
                <ul>
                  {q.reasons.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
                <p className="hint">List price {dollars(q.listCents)} from the price table.</p>
              </details>
            )}
            <p className="hint description">{order.description}</p>
          </section>

          {order.ladder && (
            <section className="panel summary ladder-panel">
              <div className="agent-label">Pre-agreed options</div>
              <p className="hint">
                {order.termsLockedAt
                  ? `Locked prices if the campaign grows. Valid until ${shortDate(order.ladder.optionsUntil)}.`
                  : "If the campaign grows, these prices apply. They lock when you accept."}
              </p>
              <ul className="ladder-list">
                {order.ladder.steps.map((s) => (
                  <li key={s.id}>
                    <span className="small">{s.label}</span>
                    <strong>{dollars(s.priceCents)}</strong>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {order.ladderRef && (
            <section className="panel summary">
              <div className="agent-label">Pre-agreed step</div>
              <p className="small">
                Uses a locked price from <Link href={`/licences/${order.ladderRef.split(":")[0]}`}>licence {order.ladderRef.split(":")[0]}</Link>.
                No agent can change it.
              </p>
            </section>
          )}

          {order.paidAt && (
            <section className="panel summary">
              <h3>Payment</h3>
              <KeyValues
                rows={[
                  ["Amount", dollars(order.amountPaidCents ?? order.priceCents!)],
                  ["Confirmed", dateTime(order.paidAt)],
                  ["Stripe payment", <code key="pi">{order.stripePaymentIntentId}</code>],
                ]}
              />
            </section>
          )}

          {(order.parentOrderId || children.length > 0) && (
            <section className="panel summary">
              <h3>Related orders</h3>
              <ul className="plain">
                {order.parentOrderId && (
                  <li>
                    Upgrades <Link href={`/orders/${order.parentOrderId}`}>{order.parentOrderId}</Link>
                  </li>
                )}
                {children.map((c) => (
                  <li key={c.id}>
                    <Link href={`/orders/${c.id}`}>{c.id}</Link> <StatusPill status={c.status} />
                    <div>
                      <UseChips uses={c.uses} />
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </aside>
      </div>
    </>
  );
}
