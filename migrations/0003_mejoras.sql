-- Tarjetas de crédito: día de cierre y de vencimiento del resumen
ALTER TABLE accounts ADD COLUMN closing_day integer CHECK (closing_day BETWEEN 1 AND 31);
ALTER TABLE accounts ADD COLUMN due_day integer CHECK (due_day BETWEEN 1 AND 31);

-- Gastos compartidos: personas con las que dividís gastos
CREATE TABLE people (
  id serial PRIMARY KEY,
  name text NOT NULL,
  aliases text NOT NULL DEFAULT '',
  shares_by_default boolean NOT NULL DEFAULT true,
  archived boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX people_name_idx ON people (lower(name));

-- Cada renglón mueve lo que esa persona te debe: positivo = te debe más, negativo = te debe menos (o le debés vos)
CREATE TABLE shared_items (
  id serial PRIMARY KEY,
  person_id integer NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  amount_cents bigint NOT NULL CHECK (amount_cents <> 0),
  currency text NOT NULL DEFAULT 'ARS' CHECK (currency IN ('ARS', 'USD')),
  description text NOT NULL DEFAULT '',
  occurred_on date NOT NULL,
  transaction_id integer REFERENCES transactions(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX shared_items_person_idx ON shared_items (person_id);

-- Metas de ahorro
CREATE TABLE goals (
  id serial PRIMARY KEY,
  name text NOT NULL,
  target_cents bigint NOT NULL CHECK (target_cents > 0),
  currency text NOT NULL DEFAULT 'ARS' CHECK (currency IN ('ARS', 'USD')),
  target_date date,
  archived boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX goals_name_idx ON goals (lower(name)) WHERE archived = false;

CREATE TABLE goal_contributions (
  id serial PRIMARY KEY,
  goal_id integer NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
  amount_cents bigint NOT NULL CHECK (amount_cents <> 0),
  occurred_on date NOT NULL,
  note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX goal_contributions_goal_idx ON goal_contributions (goal_id);

ALTER TABLE people ENABLE ROW LEVEL SECURITY;
ALTER TABLE shared_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE goals ENABLE ROW LEVEL SECURITY;
ALTER TABLE goal_contributions ENABLE ROW LEVEL SECURITY;
