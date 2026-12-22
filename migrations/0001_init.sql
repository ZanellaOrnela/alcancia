-- Alcancía: esquema inicial
CREATE TABLE accounts (
  id serial PRIMARY KEY,
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('efectivo', 'banco', 'billetera', 'tarjeta_credito')),
  currency text NOT NULL DEFAULT 'ARS' CHECK (currency IN ('ARS', 'USD')),
  opening_balance_cents bigint NOT NULL DEFAULT 0,
  aliases text NOT NULL DEFAULT '',
  is_mercadopago boolean NOT NULL DEFAULT false,
  archived boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX accounts_name_idx ON accounts (lower(name));

CREATE TABLE categories (
  id serial PRIMARY KEY,
  name text NOT NULL,
  emoji text NOT NULL DEFAULT '•',
  kind text NOT NULL CHECK (kind IN ('gasto', 'ingreso')),
  keywords text NOT NULL DEFAULT '',
  archived boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX categories_name_idx ON categories (lower(name), kind);

CREATE TABLE installment_plans (
  id serial PRIMARY KEY,
  description text NOT NULL,
  total_cents bigint NOT NULL CHECK (total_cents > 0),
  installments_count integer NOT NULL CHECK (installments_count BETWEEN 1 AND 72),
  currency text NOT NULL DEFAULT 'ARS' CHECK (currency IN ('ARS', 'USD')),
  first_due_on date NOT NULL,
  account_id integer REFERENCES accounts (id) ON DELETE SET NULL,
  category_id integer REFERENCES categories (id) ON DELETE SET NULL,
  provider text NOT NULL DEFAULT '',
  external_id text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE recurring_rules (
  id serial PRIMARY KEY,
  description text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('gasto', 'ingreso')),
  amount_cents bigint NOT NULL CHECK (amount_cents > 0),
  currency text NOT NULL DEFAULT 'ARS' CHECK (currency IN ('ARS', 'USD')),
  frequency text NOT NULL CHECK (frequency IN ('semanal', 'mensual', 'anual')),
  anchor_day integer NOT NULL CHECK (anchor_day BETWEEN 1 AND 31),
  start_on date NOT NULL,
  end_on date,
  next_run_on date NOT NULL,
  account_id integer REFERENCES accounts (id) ON DELETE SET NULL,
  category_id integer REFERENCES categories (id) ON DELETE SET NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE transactions (
  id serial PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('gasto', 'ingreso', 'transferencia')),
  amount_cents bigint NOT NULL CHECK (amount_cents > 0),
  currency text NOT NULL DEFAULT 'ARS' CHECK (currency IN ('ARS', 'USD')),
  occurred_on date NOT NULL,
  description text NOT NULL DEFAULT '',
  account_id integer REFERENCES accounts (id) ON DELETE SET NULL,
  to_account_id integer REFERENCES accounts (id) ON DELETE SET NULL,
  category_id integer REFERENCES categories (id) ON DELETE SET NULL,
  source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'whatsapp', 'chat', 'mercadopago', 'csv', 'recurrente', 'cuota', 'demo')),
  external_id text UNIQUE,
  installment_plan_id integer REFERENCES installment_plans (id) ON DELETE CASCADE,
  installment_number integer,
  recurring_rule_id integer REFERENCES recurring_rules (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (kind <> 'transferencia' OR to_account_id IS NOT NULL)
);
CREATE INDEX transactions_occurred_on_idx ON transactions (occurred_on);
CREATE INDEX transactions_category_idx ON transactions (category_id);

CREATE TABLE budgets (
  id serial PRIMARY KEY,
  category_id integer NOT NULL UNIQUE REFERENCES categories (id) ON DELETE CASCADE,
  amount_cents bigint NOT NULL CHECK (amount_cents > 0),
  currency text NOT NULL DEFAULT 'ARS' CHECK (currency IN ('ARS', 'USD')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE messages (
  id serial PRIMARY KEY,
  channel text NOT NULL CHECK (channel IN ('whatsapp', 'chat')),
  direction text NOT NULL CHECK (direction IN ('in', 'out')),
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX messages_created_idx ON messages (created_at);

-- Eventos de webhooks ya procesados (WhatsApp y Mercado Pago reintentan).
CREATE TABLE processed_events (
  id text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ai_usage (
  day date PRIMARY KEY,
  count integer NOT NULL DEFAULT 0
);

CREATE TABLE login_attempts (
  id serial PRIMARY KEY,
  succeeded boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX login_attempts_created_idx ON login_attempts (created_at);

CREATE TABLE settings (
  key text PRIMARY KEY,
  value text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
