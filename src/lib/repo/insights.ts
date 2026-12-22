import type { Db } from "../db/client";
import { addDays, compareDates, dayOfMonth, daysInMonth, monthRange, shiftMonth } from "../dates";
import { inflationFactor, type Ipc } from "./ipc";
import { detectSubscriptions, detectionKey, type Candidate } from "../domain/subscriptions";
import { getSetting, setSetting } from "./kv";
import { savingsReport, type CategoryHistory, type SavingsReport } from "../domain/savings";
import { listGoals } from "./goals";
import { currentRate } from "./rates";
import { listTransactions } from "./transactions";
import { pendingDatesInMonth, projectMonth, type Projection } from "../domain/projection";
import { lastClosedPeriod, statementPeriod, type StatementPeriod } from "../domain/statement";
import { listAccounts, listCategories } from "./catalog";
import { normalize } from "../text";
import { listRecurringRules } from "./plans";
import { accountSpendBetween, categoryTotalsRange, monthTotals, rangeTotals, variableSpent } from "./transactions";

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

export type CategoryDelta = { categoryId: number | null; name: string; currentCents: number; previousCents: number; deltaCents: number };

export type MonthComparison = {
  month: string;
  previousMonth: string;
  /** Si el mes está en curso, se compara hasta el mismo día del mes anterior. */
  untilDay: number | null;
  currentCents: number;
  previousCents: number;
  /** Variación de gastos en % (null si el mes anterior no tuvo gastos). */
  pct: number | null;
  /** La misma variación descontando la inflación, si hay IPC. */
  realPct: number | null;
  categories: CategoryDelta[];
};

/** Gastos de un mes contra el anterior, por categoría. */
export async function compareWithPrevious(db: Db, month: string, today: string, ipc: Ipc | null = null): Promise<MonthComparison> {
  const previousMonth = shiftMonth(month, -1);
  const cur = monthRange(month);
  const prev = monthRange(previousMonth);
  const inProgress = today.startsWith(month);
  let curEnd = cur.end;
  let prevEnd = prev.end;
  let untilDay: number | null = null;
  if (inProgress) {
    untilDay = dayOfMonth(today);
    curEnd = addDays(today, 1);
    const [py, pm] = previousMonth.split("-").map(Number) as [number, number];
    prevEnd = addDays(`${previousMonth}-${String(Math.min(untilDay, daysInMonth(py, pm))).padStart(2, "0")}`, 1);
  }
  const [a, b, ca, cb] = await Promise.all([
    rangeTotals(db, cur.start, curEnd),
    rangeTotals(db, prev.start, prevEnd),
    categoryTotalsRange(db, cur.start, curEnd),
    categoryTotalsRange(db, prev.start, prevEnd),
  ]);
  const ids = new Set([...ca, ...cb].map((c) => c.categoryId ?? -1));
  const categories: CategoryDelta[] = [...ids].map((id) => {
    const x = ca.find((c) => (c.categoryId ?? -1) === id);
    const y = cb.find((c) => (c.categoryId ?? -1) === id);
    const currentCents = x?.totalCents ?? 0;
    const previousCents = y?.totalCents ?? 0;
    return { categoryId: id === -1 ? null : id, name: x?.name ?? y?.name ?? "Sin categoría", currentCents, previousCents, deltaCents: currentCents - previousCents };
  });
  categories.sort((p, q) => q.deltaCents - p.deltaCents);
  const pct = b.gastos > 0 ? Math.round(((a.gastos - b.gastos) / b.gastos) * 100) : null;
  const factor = ipc ? inflationFactor(ipc, previousMonth, month) : null;
  const realPct = b.gastos > 0 && factor ? Math.round(((a.gastos - b.gastos * factor) / (b.gastos * factor)) * 100) : null;
  return { month, previousMonth, untilDay, currentCents: a.gastos, previousCents: b.gastos, pct, realPct, categories };
}

const IGNORED_KEY = "fijos_ignorados";

async function ignoredKeys(db: Db): Promise<string[]> {
  try {
    const v = JSON.parse((await getSetting(db, IGNORED_KEY)) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export async function ignoreCandidate(db: Db, key: string): Promise<void> {
  const list = await ignoredKeys(db);
  if (!list.includes(key)) await setSetting(db, IGNORED_KEY, JSON.stringify([...list, key].slice(-200)));
}

/** Gastos que se repiten todos los meses y no están agendados como fijos. */
export async function subscriptionCandidates(db: Db, today: string): Promise<Candidate[]> {
  const month = today.slice(0, 7);
  const months = [0, 1, 2, 3].map((i) => shiftMonth(month, -i));
  const from = `${months[months.length - 1]}-01`;
  const [txs, rules, ignored] = await Promise.all([listTransactions(db, { from, to: today, limit: 5000 }), listRecurringRules(db), ignoredKeys(db)]);
  const ruleKeys = rules.filter((r) => r.rule.active).map((r) => detectionKey(r.rule.description)).filter(Boolean);
  const cats = await listCategories(db, "gasto");
  const subscriptionCategoryIds = cats
    .filter((c) => ["servicios y suscripciones", "casa", "deporte", "educacion"].includes(normalize(c.name)))
    .map((c) => c.id);
  return detectSubscriptions(txs, { months, ruleKeys, ignored, subscriptionCategoryIds });
}

function variableByCategory(db: Db, month: string) {
  const { start, end } = monthRange(month);
  return categoryTotalsRange(db, start, end, "ARS", true);
}

/** Sugerencias de ahorro con los últimos meses completos. Los recortes miran solo el gasto variable. */
export async function savingsSuggestions(db: Db, today: string): Promise<SavingsReport & { lastMonth: string }> {
  const month = today.slice(0, 7);
  const lastMonth = shiftMonth(month, -1);
  const historyMonths = [1, 2, 3].map((i) => shiftMonth(month, -i));
  const baseMonths = [2, 3, 4].map((i) => shiftMonth(month, -i));
  const [history, last, base, goals, rate] = await Promise.all([
    Promise.all(historyMonths.map(async (m) => ({ month: m, ...(await monthTotals(db, m)) }))),
    variableByCategory(db, lastMonth),
    Promise.all(baseMonths.map((m) => variableByCategory(db, m))),
    listGoals(db, today),
    currentRate(db),
  ]);
  const baseWithData = base.filter((list) => list.length > 0);
  const ids = new Set([...last, ...base.flat()].map((c) => c.categoryId ?? -1));
  const categories: CategoryHistory[] = [...ids].map((id) => {
    const lastRow = last.find((c) => (c.categoryId ?? -1) === id);
    const sum = baseWithData.reduce((a, list) => a + (list.find((c) => (c.categoryId ?? -1) === id)?.totalCents ?? 0), 0);
    const name = lastRow?.name ?? base.flat().find((c) => (c.categoryId ?? -1) === id)?.name ?? "Sin categoría";
    return { categoryId: id === -1 ? null : id, name, lastCents: lastRow?.totalCents ?? 0, averageCents: baseWithData.length ? Math.round(sum / baseWithData.length) : 0 };
  });
  const report = savingsReport({
    history,
    categories,
    goals: goals.map((g) => ({ id: g.id, name: g.name, currency: g.currency, remainingCents: g.remainingCents, perMonthCents: g.perMonthCents, targetDate: g.targetDate, reached: g.reached })),
    rateCents: rate?.buyCents ?? null,
  });
  return { ...report, lastMonth };
}
