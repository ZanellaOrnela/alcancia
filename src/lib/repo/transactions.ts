import { and, desc, eq, gte, lt, lte, sql, type SQL } from "drizzle-orm";
import type { Db } from "../db/client";
import { rows } from "../db/rows";
import { accounts, categories, transactions, type Transaction, type TxSource } from "../db/schema";
import { isValidDate, monthRange, shiftMonth } from "../dates";
import type { Currency } from "../money";

export type NewTransaction = {
  kind: Transaction["kind"];
  amountCents: number;
  currency?: Currency;
  occurredOn: string;
  description?: string;
  accountId?: number | null;
  toAccountId?: number | null;
  categoryId?: number | null;
  source?: TxSource;
  externalId?: string | null;
  installmentPlanId?: number | null;
  installmentNumber?: number | null;
  recurringRuleId?: number | null;
};

export function validateNewTransaction(t: NewTransaction): void {
  if (!Number.isInteger(t.amountCents) || t.amountCents <= 0) throw new Error("El monto tiene que ser mayor a cero");
  if (!isValidDate(t.occurredOn)) throw new Error("Fecha inválida");
  if (t.kind === "transferencia" && !t.toAccountId) throw new Error("Una transferencia necesita cuenta de destino");
  if (t.kind === "transferencia" && t.toAccountId === t.accountId) throw new Error("Origen y destino son la misma cuenta");
}

export async function createTransaction(db: Db, t: NewTransaction): Promise<Transaction> {
  validateNewTransaction(t);
  const [row] = await db
    .insert(transactions)
    .values({
      ...t,
      description: (t.description ?? "").slice(0, 200),
      currency: t.currency ?? "ARS",
      categoryId: t.kind === "transferencia" ? null : (t.categoryId ?? null),
    })
    .returning();
  return row!;
}

/** Inserta salvo que ya exista otro con el mismo external_id. Devuelve null si ya estaba. */
export async function createTransactionOnce(db: Db, t: NewTransaction & { externalId: string }): Promise<Transaction | null> {
  validateNewTransaction(t);
  const inserted = await db
    .insert(transactions)
    .values({ ...t, description: (t.description ?? "").slice(0, 200), currency: t.currency ?? "ARS" })
    .onConflictDoNothing({ target: transactions.externalId })
    .returning();
  return inserted[0] ?? null;
}

export async function deleteTransaction(db: Db, id: number): Promise<boolean> {
  const deleted = await db.delete(transactions).where(eq(transactions.id, id)).returning({ id: transactions.id });
  return deleted.length > 0;
}

export type TxRow = Transaction & { categoryName: string | null; categoryEmoji: string | null; accountName: string | null };

export async function listTransactions(
  db: Db,
  filter: { month?: string; categoryId?: number; accountId?: number; upTo?: string; limit?: number } = {},
): Promise<TxRow[]> {
  const conds: SQL[] = [];
  if (filter.month) {
    const { start, end } = monthRange(filter.month);
    conds.push(gte(transactions.occurredOn, start), lt(transactions.occurredOn, end));
  }
  if (filter.upTo) conds.push(lte(transactions.occurredOn, filter.upTo));
  if (filter.categoryId) conds.push(eq(transactions.categoryId, filter.categoryId));
  if (filter.accountId) conds.push(eq(transactions.accountId, filter.accountId));
  const result = await db
    .select({
      tx: transactions,
      categoryName: categories.name,
      categoryEmoji: categories.emoji,
      accountName: accounts.name,
    })
    .from(transactions)
    .leftJoin(categories, eq(categories.id, transactions.categoryId))
    .leftJoin(accounts, eq(accounts.id, transactions.accountId))
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(desc(transactions.occurredOn), desc(transactions.id))
    .limit(filter.limit ?? 500);
  return result.map((r) => ({ ...r.tx, categoryName: r.categoryName, categoryEmoji: r.categoryEmoji, accountName: r.accountName }));
}

/** Último movimiento cargado desde un canal (para "borrar el último"). */
export async function lastCreated(db: Db, sources: TxSource[]): Promise<Transaction | null> {
  const [row] = await db
    .select()
    .from(transactions)
    .where(sql`${transactions.source} IN (${sql.join(sources.map((s) => sql`${s}`), sql`, `)})`)
    .orderBy(desc(transactions.createdAt), desc(transactions.id))
    .limit(1);
  return row ?? null;
}

// ---------- Reportes ----------

export type Totals = { ingresos: number; gastos: number; balance: number };

export async function monthTotals(db: Db, month: string, currency: Currency = "ARS"): Promise<Totals> {
  const { start, end } = monthRange(month);
  const [r] = await db
    .select({
      ingresos: sql<number>`coalesce(sum(case when ${transactions.kind} = 'ingreso' then ${transactions.amountCents} end), 0)::bigint`,
      gastos: sql<number>`coalesce(sum(case when ${transactions.kind} = 'gasto' then ${transactions.amountCents} end), 0)::bigint`,
    })
    .from(transactions)
    .where(and(gte(transactions.occurredOn, start), lt(transactions.occurredOn, end), eq(transactions.currency, currency)));
  const ingresos = Number(r?.ingresos ?? 0);
  const gastos = Number(r?.gastos ?? 0);
  return { ingresos, gastos, balance: ingresos - gastos };
}

export type CategoryTotal = { categoryId: number | null; name: string; emoji: string; totalCents: number };

export async function categoryTotals(
  db: Db,
  month: string,
  kind: "gasto" | "ingreso" = "gasto",
  currency: Currency = "ARS",
): Promise<CategoryTotal[]> {
  const { start, end } = monthRange(month);
  const result = await db
    .select({
      categoryId: transactions.categoryId,
      name: categories.name,
      emoji: categories.emoji,
      total: sql<number>`sum(${transactions.amountCents})::bigint`,
    })
    .from(transactions)
    .leftJoin(categories, eq(categories.id, transactions.categoryId))
    .where(
      and(
        gte(transactions.occurredOn, start),
        lt(transactions.occurredOn, end),
        eq(transactions.kind, kind),
        eq(transactions.currency, currency),
      ),
    )
    .groupBy(transactions.categoryId, categories.name, categories.emoji);
  return result
    .map((r) => ({ categoryId: r.categoryId, name: r.name ?? "Sin categoría", emoji: r.emoji ?? "•", totalCents: Number(r.total) }))
    .sort((a, b) => b.totalCents - a.totalCents);
}

export async function spentInCategory(db: Db, categoryId: number, month: string, currency: Currency = "ARS"): Promise<number> {
  const { start, end } = monthRange(month);
  const [r] = await db
    .select({ total: sql<number>`coalesce(sum(${transactions.amountCents}), 0)::bigint` })
    .from(transactions)
    .where(
      and(
        eq(transactions.categoryId, categoryId),
        eq(transactions.kind, "gasto"),
        eq(transactions.currency, currency),
        gte(transactions.occurredOn, start),
        lt(transactions.occurredOn, end),
      ),
    );
  return Number(r?.total ?? 0);
}

export async function cashflow(db: Db, lastMonth: string, count = 6, currency: Currency = "ARS") {
  const months = Array.from({ length: count }, (_, i) => shiftMonth(lastMonth, i - count + 1));
  return Promise.all(months.map(async (m) => ({ month: m, ...(await monthTotals(db, m, currency)) })));
}

export type AccountBalance = { accountId: number; name: string; kind: string; currency: string; balanceCents: number };

/** Saldo de cada cuenta contando movimientos hasta `today` (las cuotas futuras no cuentan). */
export async function accountBalances(db: Db, today: string): Promise<AccountBalance[]> {
  const result = await db.execute<{ id: number; name: string; kind: string; currency: string; balance: string | number }>(sql`
    SELECT a.id, a.name, a.kind, a.currency,
      a.opening_balance_cents
      + coalesce((SELECT sum(CASE WHEN t.kind = 'ingreso' THEN t.amount_cents
                                  WHEN t.kind IN ('gasto', 'transferencia') THEN -t.amount_cents END)
                  FROM transactions t WHERE t.account_id = a.id AND t.occurred_on <= ${today}), 0)
      + coalesce((SELECT sum(t.amount_cents) FROM transactions t
                  WHERE t.to_account_id = a.id AND t.kind = 'transferencia' AND t.occurred_on <= ${today}), 0)
      AS balance
    FROM accounts a WHERE a.archived = false ORDER BY a.id`);
  return rows<{ id: number; name: string; kind: string; currency: string; balance: string | number }>(result).map((r) => ({
    accountId: Number(r.id),
    name: r.name,
    kind: r.kind,
    currency: r.currency,
    balanceCents: Number(r.balance),
  }));
}
