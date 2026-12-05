import Link from "next/link";
import { notFound } from "next/navigation";
import { getComposer, getDb, getTrack } from "@/lib/db";
import { checkBillable, getOrder, listMessages, listOrdersForProject, quoteForOrder } from "@/lib/orders";
import { dollars, PRICE_TABLE } from "@/lib/pricing";
import { getProject } from "@/lib/projects";
import { acceptOrderAction, negotiateAction } from "../../actions";
import { SubmitButton } from "../../components";

export const dynamic = "force-dynamic";

export default async function OrderPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { id } = await params;
  const { error } = await searchParams;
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

      {order.status === "pending_human" && (
        <p className="notice">
          A person must approve this order before it can be priced: {q.humanReasons.join("; ")}. The agents cannot price it.
        </p>
      )}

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

      {order.status === "accepted" && (
        <section className="panel">
          <h3>Ready for payment</h3>
          {billable.ok ? (
            <p className="ok">All billing checks pass. Payment with Stripe Checkout comes in step 2.</p>
          ) : (
            <ul className="error">
              {billable.problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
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
