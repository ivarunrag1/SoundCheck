import Link from "next/link";
import { notFound } from "next/navigation";
import { listAccountMessages } from "@/lib/agents/account";
import { activeSubscription, creditBalance, getAgency, listLedger, listSubscriptions } from "@/lib/credits";
import { getDb } from "@/lib/db";
import { PLAN } from "@/lib/plan";
import { dollars } from "@/lib/pricing";
import { listProjects } from "@/lib/projects";
import { accountMessageAction, subscribeAction } from "../../actions";
import { PaymentWatcher, SubmitButton } from "../../components";
import { Linkified } from "../../linkify";

export const dynamic = "force-dynamic";

export default async function AgencyPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; subscribed?: string }>;
}) {
  const { id } = await params;
  const { error, subscribed } = await searchParams;
  const db = getDb();
  const agency = getAgency(db, id);
  if (!agency) notFound();
  const sub = activeSubscription(db, agency.id);
  const lastSub = listSubscriptions(db, agency.id)[0];
  const balance = creditBalance(db, agency.id);
  const ledger = listLedger(db, agency.id);
  const messages = listAccountMessages(db, agency.id);
  const projects = listProjects(db).filter((p) => p.agencyName.toLowerCase() === agency.name.toLowerCase());
  const a = agency.billingAddress;

  return (
    <>
      <p className="crumbs">
        <Link href="/">Campaigns</Link> /
      </p>
      <h1>{agency.name}</h1>
      <p className="muted">Agency account · {projects.length} campaign(s)</p>
      {error && <p className="error">{error}</p>}

      <section className="grid2">
        <div className="panel">
          <h3>{PLAN.name}</h3>
          {sub ? (
            <>
              <p className="ok">
                Active{sub.currentPeriodEnd && <> · paid until {new Date(sub.currentPeriodEnd).toLocaleDateString()}</>}
              </p>
              <p className="big-number">
                {balance} <span className="muted">licence credit{balance === 1 ? "" : "s"} left</span>
              </p>
            </>
          ) : subscribed === "1" ? (
            <PaymentWatcher />
          ) : (
            <>
              <p>
                {dollars(PLAN.priceCents)} a month for {PLAN.creditsPerPeriod} licence credits. One credit covers one order of YouTube,
                social or web video uses up to {dollars(PLAN.maxListCentsPerCredit)} list price. TV, film, exclusive and political uses
                are always paid and approved separately.
              </p>
              {lastSub && <p className="muted small">Last subscription status: {lastSub.status}</p>}
              {subscribed === "cancelled" && <p className="muted">Checkout was cancelled. You have not been charged.</p>}
              <form action={subscribeAction} className="stack narrow">
                <input type="hidden" name="agencyId" value={agency.id} />
                <label>
                  Billing name (company)
                  <input name="billingName" required defaultValue={agency.billingName ?? agency.name} />
                </label>
                <label>
                  Street address
                  <input name="line1" required defaultValue={a?.line1} />
                </label>
                <div className="row">
                  <label>
                    City
                    <input name="city" required defaultValue={a?.city} />
                  </label>
                  <label>
                    Postcode
                    <input name="postalCode" size={8} defaultValue={a?.postalCode} />
                  </label>
                  <label>
                    Country code
                    <input name="country" required maxLength={2} size={3} placeholder="DE" pattern="[A-Za-z]{2}" defaultValue={a?.country} />
                  </label>
                </div>
                <div>
                  <SubmitButton pendingText="Opening Stripe Checkout…">Subscribe for {dollars(PLAN.priceCents)}/month</SubmitButton>
                </div>
                <p className="muted small">Stripe sandbox: card 4242 4242 4242 4242, then Complete on the 3D Secure screen.</p>
              </form>
            </>
          )}
          {ledger.length > 0 && (
            <>
              <h3>Credit activity</h3>
              <table>
                <tbody>
                  {ledger.map((l, i) => (
                    <tr key={i}>
                      <td className="num">{l.delta > 0 ? `+${l.delta}` : l.delta}</td>
                      <td>
                        {l.order_id ? <Link href={`/orders/${l.order_id}`}>{l.reason}</Link> : l.reason}
                      </td>
                      <td className="muted small">{new Date(l.created_at).toLocaleDateString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </div>

        <div className="panel chat">
          <h3>Account agent</h3>
          <p className="muted small">
            Answers billing and licence questions and creates Checkout links. It cannot change agreed terms, mark payments received, or
            spend your credits.
          </p>
          <div className="messages">
            {messages.length === 0 && <p className="muted">Try: &ldquo;How many credits do I have?&rdquo; or &ldquo;What does my licence cover?&rdquo;</p>}
            {messages.map((m, i) => (
              <div key={i} className={`msg ${m.role === "user" ? "buyer" : "agent"}`}>
                <div className="who">{m.role === "user" ? "You" : "Account agent"}</div>
                <div className="pre">
                  <Linkified text={m.content} />
                </div>
              </div>
            ))}
          </div>
          <form action={accountMessageAction} className="compose">
            <input type="hidden" name="agencyId" value={agency.id} />
            <textarea name="message" rows={2} required placeholder="Ask about billing, credits or licences" />
            <SubmitButton pendingText="Agent is replying…">Send</SubmitButton>
          </form>
        </div>
      </section>

      {projects.length > 0 && (
        <>
          <h2>Campaigns</h2>
          <ul className="cards">
            {projects.map((p) => (
              <li key={p.id}>
                <Link href={`/projects/${p.id}`}>{p.name}</Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
