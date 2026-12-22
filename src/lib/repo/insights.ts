import type { Db } from "../db/client";
import { compareDates } from "../dates";
import { pendingDatesInMonth, projectMonth, type Projection } from "../domain/projection";
import { lastClosedPeriod, statementPeriod, type StatementPeriod } from "../domain/statement";
import { listAccounts } from "./catalog";
import { listRecurringRules } from "./plans";
import { accountSpendBetween, monthTotals, variableSpent } from "./transactions";

/** Proyección de fin de mes en pesos. */
export async function monthProjection(db: Db, today: string, month: string): Promise<Projection> {
  const [totals, variable, rules] = await Promise.all([monthTotals(db, month), variableSpent(db, month, today), listRecurringRules(db)]);
  let pendingIncomeCents = 0;
  let pendingExpenseCents = 0;
  for (const { rule } of rules) {
    if (!rule.active || rule.currency !== "ARS") continue;
    const dates = pendingDatesInMonth(rule, month);
    const sum = dates.length * rule.amountCents;
    if (rule.kind === "ingreso") pendingIncomeCents += sum;
    else pendingExpenseCents += sum;
  }
  return projectMonth({
    today,
    month,
    ingresosCents: totals.ingresos,
    gastosCents: totals.gastos,
    variableSpentSoFarCents: variable,
    pendingIncomeCents,
    pendingExpenseCents,
  });
}

export type CardStatement = {
  accountId: number;
  name: string;
  currency: string;
  /** El que está abierto ahora (se sigue sumando hasta el cierre). */
  open: StatementPeriod & { totalCents: number; cuotasCents: number };
  /** El último cerrado, si todavía no venció. */
  closed: (StatementPeriod & { totalCents: number }) | null;
  /** Lo que ya está comprometido en cuotas para el resumen siguiente. */
  nextCuotasCents: number;
};

/** Resúmenes de las tarjetas de crédito que tienen cargado el día de cierre y de vencimiento. */
export async function cardStatements(db: Db, today: string): Promise<CardStatement[]> {
  const cards = (await listAccounts(db)).filter((a) => a.kind === "tarjeta_credito" && a.closingDay && a.dueDay);
  return Promise.all(
    cards.map(async (a) => {
      const open = statementPeriod(today, a.closingDay!, a.dueDay!);
      const next = statementPeriod(today, a.closingDay!, a.dueDay!, 1);
      const last = lastClosedPeriod(today, a.closingDay!, a.dueDay!);
      const [openSum, nextSum, lastSum] = await Promise.all([
        accountSpendBetween(db, a.id, open.from, open.closesOn),
        accountSpendBetween(db, a.id, next.from, next.closesOn),
        accountSpendBetween(db, a.id, last.from, last.closesOn),
      ]);
      const closed = compareDates(last.dueOn, today) >= 0 && lastSum.totalCents > 0 ? { ...last, totalCents: lastSum.totalCents } : null;
      return {
        accountId: a.id,
        name: a.name,
        currency: a.currency,
        open: { ...open, totalCents: openSum.totalCents, cuotasCents: openSum.cuotasCents },
        closed,
        nextCuotasCents: nextSum.cuotasCents,
      };
    }),
  );
}
