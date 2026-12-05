// Postgres schema (Neon in production, PGlite locally and in tests). JSON values are stored as
// text; timestamps as ISO strings. Every statement is idempotent so it can run on each deploy.

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS composers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  city TEXT NOT NULL,
  permission_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tracks (
  id TEXT PRIMARY KEY,
  composer_id TEXT NOT NULL REFERENCES composers(id),
  title TEXT NOT NULL,
  mood TEXT NOT NULL,
  tags_json TEXT NOT NULL,
  bpm INTEGER NOT NULL,
  duration_sec INTEGER NOT NULL,
  file_path TEXT NOT NULL -- storage pathname, e.g. tracks/trk_x.wav
);

-- media_plan_text is what the user pasted; media_plan_json holds the uses the user confirmed.
-- discovery_json holds the discovery agent's latest proposal (uses and shortlist), unconfirmed.
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  agency_name TEXT NOT NULL,
  brief TEXT NOT NULL,
  video_path TEXT,
  media_plan_text TEXT NOT NULL DEFAULT '',
  media_plan_json TEXT NOT NULL DEFAULT '[]',
  media_plan_confirmed_at TEXT,
  discovery_json TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  track_id TEXT NOT NULL REFERENCES tracks(id),
  parent_order_id TEXT REFERENCES orders(id),
  kind TEXT NOT NULL CHECK (kind IN ('one_off', 'upgrade', 'credit')),
  status TEXT NOT NULL CHECK (status IN ('draft', 'pending_human', 'offered', 'accepted', 'paid', 'released', 'cancelled')),
  uses_json TEXT NOT NULL,
  duration_months INTEGER NOT NULL,
  start_date TEXT,
  exclusive INTEGER NOT NULL DEFAULT 0,
  political INTEGER NOT NULL DEFAULT 0,
  buyer_name TEXT,
  billing_country TEXT CHECK (billing_country IS NULL OR length(billing_country) = 2),
  billing_address_json TEXT,
  description TEXT,
  price_cents INTEGER CHECK (price_cents IS NULL OR price_cents > 0),
  currency TEXT NOT NULL DEFAULT 'usd',
  price_reason TEXT,
  terms_hash TEXT,
  terms_locked_at TEXT,
  buyer_approved_at TEXT,
  stripe_checkout_session_id TEXT UNIQUE,
  stripe_customer_id TEXT,
  stripe_payment_intent_id TEXT,
  amount_paid_cents INTEGER,
  currency_paid TEXT,
  paid_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- One licence per order: the UNIQUE constraint makes repeated webhooks harmless.
CREATE TABLE IF NOT EXISTS licences (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL UNIQUE REFERENCES orders(id),
  project_id TEXT NOT NULL REFERENCES projects(id),
  track_id TEXT NOT NULL REFERENCES tracks(id),
  terms_json TEXT NOT NULL,
  certificate_path TEXT,
  issued_at TEXT NOT NULL
);

-- Every price and its reason.
CREATE TABLE IF NOT EXISTS price_log (
  id SERIAL PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id),
  price_cents INTEGER NOT NULL,
  reason TEXT NOT NULL,
  actor TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Releases, refusals and other events worth auditing.
CREATE TABLE IF NOT EXISTS event_log (
  id SERIAL PRIMARY KEY,
  order_id TEXT REFERENCES orders(id),
  kind TEXT NOT NULL,
  detail_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- What the buyer and the negotiation agent said, for display. Agents hand over through the order record, not this.
CREATE TABLE IF NOT EXISTS negotiation_messages (
  id SERIAL PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id),
  role TEXT NOT NULL CHECK (role IN ('buyer', 'agent')),
  content TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- An agency (the paying customer for subscriptions). Matched to projects by name, case-insensitively.
CREATE TABLE IF NOT EXISTS agencies (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  stripe_customer_id TEXT UNIQUE,
  billing_name TEXT,
  billing_address_json TEXT,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS agencies_name_lower ON agencies (lower(name));

-- Mirror of Stripe subscriptions, updated only from verified webhooks.
CREATE TABLE IF NOT EXISTS subscriptions (
  id TEXT PRIMARY KEY, -- Stripe subscription id
  agency_id TEXT NOT NULL REFERENCES agencies(id),
  status TEXT NOT NULL,
  current_period_end TEXT,
  updated_at TEXT NOT NULL
);

-- Licence credits: append-only. Balance = SUM(delta). source is unique, so a paid invoice
-- grants once and an order spends at most once.
CREATE TABLE IF NOT EXISTS credit_ledger (
  id SERIAL PRIMARY KEY,
  agency_id TEXT NOT NULL REFERENCES agencies(id),
  delta INTEGER NOT NULL,
  reason TEXT NOT NULL,
  source TEXT NOT NULL UNIQUE,
  order_id TEXT REFERENCES orders(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS account_messages (
  id SERIAL PRIMARY KEY,
  agency_id TEXT NOT NULL REFERENCES agencies(id),
  role TEXT NOT NULL CHECK (role IN ('user', 'agent')),
  content TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Step-deal ladders (added after first release; idempotent for existing databases).
-- composers.ladder_json: the composer's ladder template. orders.ladder_json: the priced ladder
-- offered with an order. orders.ladder_ref: "<licenceId>:<stepId>" when an order exercises a step.
ALTER TABLE composers ADD COLUMN IF NOT EXISTS ladder_json TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS ladder_json TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS ladder_ref TEXT;
-- One live order per exercised step; a cancelled one frees the step again.
CREATE UNIQUE INDEX IF NOT EXISTS orders_ladder_ref_live ON orders (ladder_ref) WHERE ladder_ref IS NOT NULL AND status <> 'cancelled';

-- Stripe event ids already handled.
CREATE TABLE IF NOT EXISTS webhook_events (
  event_id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  received_at TEXT NOT NULL
);
`;
