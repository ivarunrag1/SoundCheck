import Link from "next/link";
import { notFound } from "next/navigation";
import { getComposer, getDb, getTrack } from "@/lib/db";
import { checkBillable, getOrder, listMessages, listOrdersForProject, quoteForOrder } from "@/lib/orders";
import { dollars, PRICE_TABLE } from "@/lib/pricing";
import { getProject } from "@/lib/projects";
import { getLicenceForOrder, licencePeriod } from "@/lib/release";
import { activeSubscription, creditBalance, creditCovers, findAgencyByName } from "@/lib/credits";
import { acceptOrderAction, humanDecisionAction, negotiateAction, payAction, releaseAction, useCreditAction } from "../../actions";
import { PaymentWatcher, SubmitButton } from "../../components";

export const dynamic = "force-dynamic";

export default async function OrderPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; checkout?: string }>;
}) {
  const { id } = await params;
  const { error, checkout } = await searchParams;
  const db = getDb();
  const order = getOrder(db, id);
  if (!order) notFound();
  const project = getProject(db, order.projectId)!;
  const track = getTrack(db, order.trackId)!;
  const composer = getComposer(db, track.composerId)!;
  const q = quoteForOrder(order);
  const messages = listMessages(db, id);
  const children = listOrdersForProject(db, project.id).filter((o) => o.parentOrderId === id);
  const billable = checkBillable(order);
  const canNegotiate = order.status === "draft" || order.status === "offered";
  const agency = findAgencyByName(db, project.agencyName);
  const subscribed = agency ? activeSubscription(db, agency.id) : null;
  const credits = agency ? creditBalance(db, agency.id) : 0;
  const creditCheck = creditCovers(order);
  const canUseCredit = (order.status === "draft" || order.status === "offered") && creditCheck.ok;
  const licence = getLicenceForOrder(db, id);
  const period = licence ? licencePeriod(licence, licence.issuedAt.slice(0, 10)) : null;
  const blocked = db
    .prepare("SELECT detail_json FROM event_log WHERE order_id = ? AND kind = 'release_blocked' ORDER BY id DESC LIMIT 1")
    .get(id) as { detail_json: string } | undefined;
  const blockedFailures: string[] = blocked ? JSON.parse(blocked.detail_json).failures : [];

  return (
    <>
      <p className="crumbs">
        <Link href="/">Campaigns</Link> / <Link href={`/projects/${project.id}`}>{project.name}</Link> /
      </p>
      <div className="row">
        <h1>{track.title}</h1>
        <span className={`pill ${order.status}`}>{order.status.replace("_", " ")}</span>
      </div>
      <p className="muted">
        {composer.name} · order {order.id}
        {order.parentOrderId && (
          <>
            {" "}
            · changes <Link href={`/orders/${order.parentOrderId}`}>{order.parentOrderId}</Link>
          </>
        )}
      </p>
      {error && <p className="error">{error}</p>}

      {order.kind === "upgrade" && (
        <p className="muted">
          Upgrade order: covers only the uses missing from your licence
          {order.parentOrderId && (
            <>
              {" "}
              (from order <Link href={`/orders/${order.parentOrderId}`}>{order.parentOrderId}</Link>)
            </>
          )}
          .
        </p>
      )}

      {order.status === "pending_human" && (
        <section className="panel approval">
          <div className="agent-label">Composer&apos;s representative · human approval</div>
          <p>
            {q.humanReasons.join("; ")}. No agent can price this order. A person acting for {composer.name} reviews the request and sets
            the price.
          </p>
          <p className="muted small">
            Demo: in the product this panel is only visible to the rights team. Here you play that person. Price table guide: list{" "}
            {dollars(q.listCents)}, allowed range {dollars(q.floorCents)} to {dollars(q.ceilingCents)}.
          </p>
          <form action={humanDecisionAction} className="stack narrow">
            <input type="hidden" name="orderId" value={order.id} />
            <div className="row">
              <label>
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
      )}

      {order.status === "cancelled" && <p className="error">This order was cancelled.</p>}

      <section className="grid2">
        <div className="panel">
          <h3>Order record</h3>
          <dl className="record">
            <dt>Track</dt>
            <dd>
              {track.title} — {composer.name}
            </dd>
            <dt>Uses</dt>
            <dd>{order.uses.map((u) => `${PRICE_TABLE[u.channel].label} in ${u.territory}`).join(", ")}</dd>
            <dt>Duration</dt>
            <dd>{order.durationMonths} months</dd>
            <dt>Exclusive</dt>
            <dd>{order.exclusive ? "Yes" : "No"}</dd>
            <dt>Price</dt>
            <dd>{order.priceCents === null ? <span className="muted">Not offered yet</span> : dollars(order.priceCents)}</dd>
            <dt>Buyer</dt>
            <dd>{order.buyerName ?? <span className="muted">—</span>}</dd>
            <dt>Billing country</dt>
            <dd>{order.billingCountry ?? <span className="muted">—</span>}</dd>
            <dt>Description</dt>
            <dd>{order.description}</dd>
            <dt>Buyer approval</dt>
            <dd>{order.buyerApprovedAt ? `Approved ${new Date(order.buyerApprovedAt).toLocaleString()}` : <span className="muted">Not yet</span>}</dd>
            <dt>Terms</dt>
            <dd>{order.termsLockedAt ? <span title={order.termsHash ?? ""}>Locked</span> : <span className="muted">Open</span>}</dd>
          </dl>
          {!q.requiresHuman && (
            <p className="muted small">
              List price from the price table: {dollars(q.listCents)}. {q.reasons.join(" ")}
            </p>
          )}
        </div>

        <div className="panel chat">
          <h3>Negotiation agent</h3>
          <p className="muted small">Offers price and terms within the composer's limits. It cannot go below the floor, change the uses, or charge you.</p>
          <div className="messages">
            {messages.length === 0 && <p className="muted">No messages yet.</p>}
            {messages.map((m, i) => (
              <div key={i} className={`msg ${m.role}`}>
                <div className="who">{m.role === "buyer" ? "You" : "Negotiation agent"}</div>
                <div className="pre">{m.content}</div>
              </div>
            ))}
          </div>
          {canNegotiate ? (
            <>
              {messages.length === 0 && (
                <form action={negotiateAction}>
                  <input type="hidden" name="orderId" value={order.id} />
                  <input type="hidden" name="message" value="Please make me an offer for this licence." />
                  <SubmitButton pendingText="Agent is preparing an offer…">Ask for an offer</SubmitButton>
                </form>
              )}
              <form action={negotiateAction} className="compose">
                <input type="hidden" name="orderId" value={order.id} />
                <textarea name="message" rows={2} required placeholder="Ask a question or make a counter-offer" />
                <SubmitButton pendingText="Agent is replying…">Send</SubmitButton>
              </form>
            </>
          ) : (
            <p className="muted small">Negotiation is closed for this order ({order.status.replace("_", " ")}).</p>
          )}
        </div>
      </section>

      {order.status === "offered" && (
        <section className="panel">
          <h3>Approve price and terms</h3>
          <p>
            Accepting locks the price ({dollars(order.priceCents!)}) and terms. Any later change of use, territory or duration needs a new order.
          </p>
          <form action={acceptOrderAction} className="stack narrow">
            <input type="hidden" name="orderId" value={order.id} />
            <label>
              Buyer name (person or company)
              <input name="buyerName" required defaultValue={project.agencyName} />
            </label>
            <label>
              Street address
              <input name="line1" required />
            </label>
            <label>
              Address line 2 <span className="hint">optional</span>
              <input name="line2" />
            </label>
            <div className="row">
              <label>
                City
                <input name="city" required />
              </label>
              <label>
                Postcode
                <input name="postalCode" size={8} />
              </label>
              <label>
                Country code
                <input name="country" required maxLength={2} size={3} placeholder="DE" pattern="[A-Za-z]{2}" title="ISO 3166 alpha-2, e.g. DE" />
              </label>
            </div>
            <label className="check">
              <input type="checkbox" name="approve" /> I approve this price and these terms.
            </label>
            <div>
              <SubmitButton>Accept</SubmitButton>
            </div>
          </form>
        </section>
      )}

      {canUseCredit && (
        <section className="panel credit">
          <h3>Use a licence credit</h3>
          {subscribed && credits > 0 ? (
            <>
              <p>
                Your agency has {credits} licence credit{credits === 1 ? "" : "s"}. Use one instead of paying by card. The licence is issued
                straight away; the credit is only deducted if every release check passes.
              </p>
              <form action={useCreditAction} className="stack narrow">
                <input type="hidden" name="orderId" value={order.id} />
                <label>
                  Buyer name (person or company)
                  <input name="buyerName" required defaultValue={agency?.billingName ?? project.agencyName} />
                </label>
                <label>
                  Street address
                  <input name="line1" required defaultValue={agency?.billingAddress?.line1} />
                </label>
                <div className="row">
                  <label>
                    City
                    <input name="city" required defaultValue={agency?.billingAddress?.city} />
                  </label>
                  <label>
                    Postcode
                    <input name="postalCode" size={8} defaultValue={agency?.billingAddress?.postalCode} />
                  </label>
                  <label>
                    Country code
                    <input name="country" required maxLength={2} size={3} pattern="[A-Za-z]{2}" defaultValue={agency?.billingAddress?.country} />
                  </label>
                </div>
                <label className="check">
                  <input type="checkbox" name="approve" /> I approve using 1 licence credit for these terms.
                </label>
                <div>
                  <SubmitButton pendingText="Checking and issuing…">Use 1 licence credit</SubmitButton>
                </div>
              </form>
            </>
          ) : (
            <p className="muted">
              {subscribed ? "No credits left this month." : "Agencies on the subscription can cover orders like this with a credit."}{" "}
              <Link href={`/agencies/open?name=${encodeURIComponent(project.agencyName)}`}>Agency account</Link>
            </p>
          )}
        </section>
      )}

      {order.kind === "credit" && order.status === "released" && (
        <p className="ok">Paid with 1 licence credit from the {project.agencyName} subscription.</p>
      )}

      {order.status === "accepted" && order.kind !== "credit" && (
        <section className="panel">
          <h3>Payment</h3>
          {checkout === "success" ? (
            <PaymentWatcher />
          ) : billable.ok ? (
            <>
              {checkout === "cancelled" && <p className="muted">Checkout was cancelled. You have not been charged.</p>}
              <p>
                You approved {dollars(order.priceCents!)} for these terms. You pay by card on Stripe&apos;s secure page; the order is
                marked paid only when Stripe confirms the payment to us.
              </p>
              <form action={payAction}>
                <input type="hidden" name="orderId" value={order.id} />
                <SubmitButton pendingText="Opening Stripe Checkout…">Pay {dollars(order.priceCents!)} by card</SubmitButton>
              </form>
              <p className="muted small">
                Stripe sandbox: use test card 4242 4242 4242 4242, any future date, any CVC. International cards need 3D Secure, so a
                test authentication screen appears; choose Complete.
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
      )}

      {(order.status === "paid" || order.status === "released") && (
        <section className="panel">
          <h3>Paid</h3>
          <p className="ok">
            Stripe confirmed {dollars(order.amountPaidCents ?? order.priceCents!)} on {new Date(order.paidAt!).toLocaleString()}.
          </p>
          <p className="muted small">
            Payment {order.stripePaymentIntentId} · Checkout session {order.stripeCheckoutSessionId}
          </p>
        </section>
      )}

      {licence && period && (
        <section className="panel">
          <h3>Licence issued</h3>
          <p className="ok">
            Licence <Link href={`/licences/${licence.id}`}>{licence.id}</Link> covers these uses from {period.start} to {period.end}.
          </p>
          <div className="row">
            <a className="button" href={`/licences/${licence.id}/track`}>
              Download track (WAV)
            </a>
            <a className="button secondary-link" href={`/licences/${licence.id}/certificate`} target="_blank" rel="noreferrer">
              Licence certificate (PDF)
            </a>
          </div>
        </section>
      )}

      {order.status === "paid" && !licence && (
        <section className="panel">
          <h3>Release</h3>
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
            <p className="muted">Paid. The licence has not been issued yet.</p>
          )}
          <form action={releaseAction}>
            <input type="hidden" name="orderId" value={order.id} />
            <SubmitButton className="secondary" pendingText="Checking…">
              Run release checks
            </SubmitButton>
          </form>
          <p className="muted small">Runs the same checks as the webhook. It cannot skip any of them.</p>
        </section>
      )}

      {children.length > 0 && (
        <section>
          <h2>Change orders</h2>
          <ul className="cards">
            {children.map((c) => (
              <li key={c.id}>
                <Link href={`/orders/${c.id}`}>{c.id}</Link> <span className={`pill ${c.status}`}>{c.status.replace("_", " ")}</span>
                <div className="muted">{c.uses.map((u) => `${PRICE_TABLE[u.channel].label} ${u.territory}`).join(", ")}</div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
