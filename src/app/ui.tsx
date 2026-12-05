// Small presentational building blocks shared by the pages (server components).

import Link from "next/link";
import { channelLabel, STATUS_LABEL, territoryName } from "@/lib/format";
import type { OrderStatus, Use } from "@/lib/types";

export function StatusPill({ status }: { status: OrderStatus }) {
  return <span className={`pill ${status}`}>{STATUS_LABEL[status]}</span>;
}

export function Crumbs({ items }: { items: { href: string; label: string }[] }) {
  return (
    <nav className="crumbs" aria-label="Breadcrumb">
      {items.map((i) => (
        <span key={i.href}>
          <Link href={i.href}>{i.label}</Link>
          <span className="sep">/</span>
        </span>
      ))}
    </nav>
  );
}

export function PageHeader({
  title,
  eyebrow,
  meta,
  actions,
}: {
  title: React.ReactNode;
  eyebrow?: React.ReactNode;
  meta?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <header className="page-header">
      <div>
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        {meta && <div className="page-meta">{meta}</div>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}

// Uses as compact chips: "YouTube ad · Germany".
export function UseChips({ uses }: { uses: Use[] }) {
  return (
    <span className="chips">
      {uses.map((u) => (
        <span key={`${u.channel}|${u.territory}`} className={`chip ch-${u.channel}`}>
          {channelLabel(u.channel)} <span className="chip-sub">{territoryName(u.territory)}</span>
        </span>
      ))}
    </span>
  );
}

export function Stat({ label, value, sub, tone }: { label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: "ok" | "warn" | "bad" }) {
  return (
    <div className={`stat ${tone ?? ""}`}>
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  );
}

export type StepState = "done" | "current" | "todo" | "review";

// A numbered workflow step with a state chip.
export function Step({
  n,
  title,
  state,
  summary,
  children,
  id,
}: {
  n: number;
  title: string;
  state: StepState;
  summary?: React.ReactNode;
  children?: React.ReactNode;
  id?: string;
}) {
  const label = { done: "Done", current: "Next", todo: "Later", review: "Needs review" }[state];
  return (
    <section className={`step step-${state}`} id={id}>
      <div className="step-head">
        <span className="step-n">{state === "done" ? "✓" : n}</span>
        <h2>{title}</h2>
        <span className={`step-state ${state}`}>{label}</span>
      </div>
      {summary && <div className="step-summary">{summary}</div>}
      {children && <div className="step-body">{children}</div>}
    </section>
  );
}

// Horizontal progress line, e.g. Requested → Offer → Accepted → Paid → Licensed.
export function Timeline({ steps, current }: { steps: string[]; current: number }) {
  return (
    <ol className="timeline">
      {steps.map((s, i) => (
        <li key={s} className={i < current ? "done" : i === current ? "current" : ""}>
          <span className="dot" />
          <span className="t-label">{s}</span>
        </li>
      ))}
    </ol>
  );
}

export function KeyValues({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="kv">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}
