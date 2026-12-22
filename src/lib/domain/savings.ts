/**
 * Sugerencias de ahorro: cuánto te sobra por mes en promedio, dónde gastaste
 * más que de costumbre y cuánto te falta para cada meta (en dólares también).
 */

export type MonthResult = { month: string; ingresos: number; gastos: number };

export type CategoryHistory = {
  categoryId: number | null;
  name: string;
  /** Lo gastado el último mes completo. */
  lastCents: number;
  /** Promedio de los tres meses anteriores a ese. */
  averageCents: number;
};

export type Cut = { categoryId: number | null; name: string; lastCents: number; averageCents: number; savingCents: number };

export type GoalInput = {
  id: number;
  name: string;
  currency: string;
  remainingCents: number;
  perMonthCents: number | null;
  targetDate: string | null;
  reached: boolean;
};

export type GoalPlan = {
  id: number;
  name: string;
  currency: string;
  remainingCents: number;
  /** Lo que falta, en pesos (si la meta es en dólares, al tipo de cambio). */
  remainingArsCents: number | null;
  /** Lo que hay que apartar por mes para llegar a la fecha, en pesos. */
  neededPerMonthArsCents: number | null;
  /** Meses para llegar apartando todo lo que te sobra en promedio. */
  monthsAtCapacity: number | null;
  /** Cuánto te falta por mes para llegar a tiempo (0 si te alcanza). */
  gapArsCents: number | null;
};

export type SavingsReport = {
  /** Lo que te sobró por mes en promedio (ingresos menos gastos). null si no hay historia. */
  capacityCents: number | null;
  monthsUsed: number;
  cuts: Cut[];
  cutsTotalCents: number;
  goals: GoalPlan[];
};

const MIN_CUT = 500_000; // $ 5.000: menos que eso no vale la pena marcarlo

export function savingsReport(input: {
  history: MonthResult[];
  categories: CategoryHistory[];
  goals: GoalInput[];
  /** Pesos por dólar, en centavos. */
  rateCents: number | null;
}): SavingsReport {
  const used = input.history.filter((m) => m.ingresos > 0 || m.gastos > 0);
  const capacityCents = used.length ? Math.round(used.reduce((a, m) => a + (m.ingresos - m.gastos), 0) / used.length) : null;

  const cuts = input.categories
    .filter((c) => c.averageCents > 0 && c.lastCents > c.averageCents * 1.15 && c.lastCents - c.averageCents >= MIN_CUT)
    .map((c) => ({ categoryId: c.categoryId, name: c.name, lastCents: c.lastCents, averageCents: c.averageCents, savingCents: c.lastCents - c.averageCents }))
    .sort((a, b) => b.savingCents - a.savingCents);
  const cutsTotalCents = cuts.reduce((a, c) => a + c.savingCents, 0);

  const toArs = (cents: number, currency: string) =>
    currency === "USD" ? (input.rateCents ? Math.round((cents * input.rateCents) / 100) : null) : cents;

  const goals = input.goals
    .filter((g) => !g.reached)
    .map((g): GoalPlan => {
      const remainingArsCents = toArs(g.remainingCents, g.currency);
      const neededPerMonthArsCents = g.perMonthCents !== null ? toArs(g.perMonthCents, g.currency) : null;
      const monthsAtCapacity =
        remainingArsCents !== null && capacityCents !== null && capacityCents > 0 ? Math.ceil(remainingArsCents / capacityCents) : null;
      const gapArsCents =
        neededPerMonthArsCents !== null && capacityCents !== null ? Math.max(0, neededPerMonthArsCents - Math.max(0, capacityCents)) : null;
      return { id: g.id, name: g.name, currency: g.currency, remainingCents: g.remainingCents, remainingArsCents, neededPerMonthArsCents, monthsAtCapacity, gapArsCents };
    });

  return { capacityCents, monthsUsed: used.length, cuts, cutsTotalCents, goals };
}
