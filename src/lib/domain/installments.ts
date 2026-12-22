import { addMonths, compareDates, dayOfMonth } from "../dates";
import { splitEvenly } from "../money";

export type ScheduledInstallment = { number: number; dueOn: string; amountCents: number };

/**
 * Arma el cronograma de cuotas: una por mes desde firstDueOn, mismo día de mes
 * (o el último día si el mes es más corto). Los centavos que sobran van en las
 * primeras cuotas, así la suma da exacto el total.
 */
export function buildSchedule(input: { totalCents: number; count: number; firstDueOn: string }): ScheduledInstallment[] {
  const amounts = splitEvenly(input.totalCents, input.count);
  const day = dayOfMonth(input.firstDueOn);
  return amounts.map((amountCents, i) => ({
    number: i + 1,
    dueOn: addMonths(input.firstDueOn, i, day),
    amountCents,
  }));
}

export type PlanProgress = {
  paidCount: number;
  remainingCount: number;
  paidCents: number;
  remainingCents: number;
  nextDueOn: string | null;
  finishesOn: string;
};

/** Cuotas con vencimiento hasta hoy (inclusive) cuentan como pagadas. */
export function planProgress(schedule: ScheduledInstallment[], today: string): PlanProgress {
  const paid = schedule.filter((s) => compareDates(s.dueOn, today) <= 0);
  const pending = schedule.filter((s) => compareDates(s.dueOn, today) > 0);
  const sum = (xs: ScheduledInstallment[]) => xs.reduce((a, s) => a + s.amountCents, 0);
  return {
    paidCount: paid.length,
    remainingCount: pending.length,
    paidCents: sum(paid),
    remainingCents: sum(pending),
    nextDueOn: pending[0]?.dueOn ?? null,
    finishesOn: schedule[schedule.length - 1]!.dueOn,
  };
}
