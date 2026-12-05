import Link from "next/link";
import { notFound } from "next/navigation";
import { listAccountMessages } from "@/lib/agents/account";
import { checkCoverage } from "@/lib/coverage";
import { activeSubscription, creditBalance, getAgency, listLedger, listSubscriptions } from "@/lib/credits";
import { getDb } from "@/lib/db";
import { shortDate } from "@/lib/format";
import { PLAN } from "@/lib/plan";
import { dollars } from "@/lib/pricing";
import { listProjects } from "@/lib/projects";
import { listLicencesForProject } from "@/lib/release";
import { accountMessageAction, subscribeAction } from "../../actions";
import { PaymentWatcher, SubmitButton } from "../../components";
import { Linkified } from "../../linkify";
import { Crumbs, PageHeader, Stat } from "../../ui";

export const dynamic = "force-dynamic";
// Agent calls (discovery, negotiation, account) can take a minute; give server actions room.
export const maxDuration = 120;

export default async function AgencyPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; subscribed?: string }>;
}) {
  const { id } = await params;
  const { error, subscribed } = await searchParams;
  const db = await getDb();
  const agency = await getAgency(db, id);
  if (!agency) notFound();
  const sub = await activeSubscription(db, agency.id);
  const lastSub = (await listSubscriptions(db, agency.id))[0];
  const balance = await creditBalance(db, agency.id);
  const ledger = await listLedger(db, agency.id);
  const messages = await listAccountMessages(db, agency.id);
  const projects = (await listProjects(db)).filter((p) => p.agencyName.toLowerCase() === agency.name.toLowerCase());
  const licencesByProject = await Promise.all(projects.map((p) => listLicencesForProject(db, p.id)));
  const licenceCount = licencesByProject.reduce((n, l) => n + l.length, 0);
  const coverage = await Promise.all(projects.map((p) => checkCoverage(db, p.id)));
  const gaps = coverage.reduce((n, reports) => n + reports.reduce((m, r) => m + r.gaps, 0), 0);
  const a = agency.billingAddress;

  return (
    <>
      <Crumbs items={[{ href: "/", label: "Campaigns" }]} />
      <PageHeader eyebrow="Agency account" title={agency.name} meta={agency.billingName && a ? `${agency.billingName} · ${a.city}, ${a.country}` : "No billing details yet"} />
      {error && <p className="error">{error}</p>}

      <div className="stats">
        <Stat label={PLAN.name} value={sub ? "Active" : "Not subscribed"} sub={sub?.currentPeriodEnd ? `Paid until ${shortDate(sub.currentPeriodEnd)}` : `${dollars(PLAN.priceCents)}/month`} tone={sub ? "ok" : undefined} />
        <Stat label="Licence credits" value={balance} sub={`${PLAN.creditsPerPeriod} per month`} />
        <Stat label="Licences issued" value={licenceCount} sub={`${projects.length} campaign${projects.length === 1 ? "" : "s"}`} />
        <Stat label="Coverage gaps" value={gaps} sub={gaps ? "Upgrade from the campaign" : "All campaigns covered"} tone={gaps ? "bad" : "ok"} />
      </div>

      <div className="layout">
        <div className="main-col">
          <section className="panel chat">
            <div className="panel-head">
              <h3>Account agent</h3>
              <span className="hint">Billing and licence questions · cannot change terms, mark payments or spend credits</span>
            </div>
            <div className="messages">
              {messages.length === 0 && (
                <p className="muted small">Try &ldquo;How many credits do I have?&rdquo; or &ldquo;What does my licence cover?&rdquo;</p>
              )}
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
              <SubmitButton pendingText="Replying…">Send</SubmitButton>
            </form>
          </section>

          {projects.length > 0 && (
            <section>
              <div className="section-head">
                <h2>Campaigns</h2>
              </div>
              <ul className="campaign-grid">
                {projects.map((p, i) => (
                  <li key={p.id}>
                    <Link href={`/projects/${p.id}`} className="campaign-card">
                      <strong>{p.name}</strong>
                      <span className="hint">{licencesByProject[i].length} licence(s)</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        <aside className="side-col">
          <section className={`panel ${sub ? "credit" : ""}`}>
            <h3>{PLAN.name}</h3>
            {sub ? (
              <>
                <p className="big-number">
                  {balance} <span className="muted">credit{balance === 1 ? "" : "s"} left</span>
                </p>
                <p className="hint">
                  One credit covers one order of YouTube, social or web video uses up to {dollars(PLAN.maxListCentsPerCredit)} list price.
                </p>
              </>
            ) : subscribed === "1" ? (
              <PaymentWatcher />
            ) : (
              <>
                <p className="small">
                  <strong>{dollars(PLAN.priceCents)}/month</strong> for {PLAN.creditsPerPeriod} licence credits. One credit covers one order of
                  YouTube, social or web video uses up to {dollars(PLAN.maxListCentsPerCredit)} list price. TV and film are always paid
                  separately.
                </p>
                {lastSub && <p className="hint">Last subscription status: {lastSub.status}</p>}
                {subscribed === "cancelled" && <p className="hint">Checkout was cancelled. You have not been charged.</p>}
                <form action={subscribeAction} className="stack">
                  <input type="hidden" name="agencyId" value={agency.id} />
                  <label>
                    Billing name <span className="hint">company</span>
                    <input name="billingName" required defaultValue={agency.billingName ?? agency.name} />
                  </label>
                  <label>
                    Street address
                    <input name="line1" required defaultValue={a?.line1} />
                  </label>
                  <div className="form-row">
                    <label className="grow">
                      City
                      <input name="city" required defaultValue={a?.city} />
                    </label>
                    <label>
                      Country
                      <input name="country" required maxLength={2} size={4} placeholder="DE" pattern="[A-Za-z]{2}" defaultValue={a?.country} />
                    </label>
                  </div>
                  <label>
                    Postcode <span className="hint">optional</span>
                    <input name="postalCode" defaultValue={a?.postalCode} />
                  </label>
                  <SubmitButton pendingText="Opening Stripe Checkout…">Subscribe · {dollars(PLAN.priceCents)}/month</SubmitButton>
                  <p className="hint test-card">
                    Test card <code>4242 4242 4242 4242</code>, then Complete on the 3D Secure screen.
                  </p>
                </form>
              </>
            )}
          </section>

          {ledger.length > 0 && (
            <section className="panel summary">
              <h3>Credit activity</h3>
              <ul className="ledger">
                {ledger.map((l, i) => (
                  <li key={i}>
                    <span className={`delta ${l.delta > 0 ? "plus" : "minus"}`}>{l.delta > 0 ? `+${l.delta}` : l.delta}</span>
                    <span className="small">{l.order_id ? <Link href={`/orders/${l.order_id}`}>{l.reason}</Link> : l.reason}</span>
                    <span className="hint">{shortDate(l.created_at)}</span>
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
