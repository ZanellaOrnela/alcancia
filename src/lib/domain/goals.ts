import { compareDates } from "../dates";

export type GoalProgress = {
  savedCents: number;
  remainingCents: number;
  percent: number;
  /** Meses que faltan hasta la fecha objetivo, contando el actual. null si no tiene fecha. */
  monthsLeft: number | null;
  /** Cuánto apartar por mes para llegar a tiempo. null si no tiene fecha o ya llegó. */
  perMonthCents: number | null;
  reached: boolean;
  overdue: boolean;
};

export function monthsBetween(today: string, target: string): number {
  const [ty, tm] = today.split("-").map(Number) as [number, number];
  const [gy, gm] = target.split("-").map(Number) as [number, number];
  return (gy - ty) * 12 + (gm - tm) + 1;
}

export function goalProgress(targetCents: number, savedCents: number, targetDate: string | null, today: string): GoalProgress {
  const remainingCents = Math.max(0, targetCents - savedCents);
  const reached = savedCents >= targetCents;
  const percent = Math.max(0, Math.min(100, Math.round((savedCents / targetCents) * 100)));
  if (!targetDate) return { savedCents, remainingCents, percent, monthsLeft: null, perMonthCents: null, reached, overdue: false };
  const overdue = !reached && compareDates(targetDate, today) < 0;
  const monthsLeft = Math.max(0, monthsBetween(today, targetDate));
  // Redondeado para arriba a cientos de pesos: así llegás seguro y el número se lee fácil
  const perMonthCents = reached ? null : monthsLeft > 0 ? Math.ceil(remainingCents / monthsLeft / 10000) * 10000 : remainingCents;
  return { savedCents, remainingCents, percent, monthsLeft, perMonthCents, reached, overdue };
}
