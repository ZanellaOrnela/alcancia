import { addDays, addMonths, compareDates, daysInMonth } from "../dates";

/**
 * Ciclo de una tarjeta de crédito. Un resumen junta lo que se compró después
 * del cierre anterior y hasta el cierre (inclusive), y vence el primer "día de
 * vencimiento" que cae después del cierre.
 */
export type StatementPeriod = { from: string; closesOn: string; dueOn: string };

function onDay(year: number, month: number, day: number): string {
  const d = Math.min(day, daysInMonth(year, month));
  return `${year}-${String(month).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** El cierre que viene: hoy si cierra hoy, si no el próximo. */
export function nextClosing(today: string, closingDay: number): string {
  const [y, m] = today.split("-").map(Number) as [number, number];
  const thisMonth = onDay(y, m, closingDay);
  if (compareDates(today, thisMonth) <= 0) return thisMonth;
  const next = addMonths(`${y}-${String(m).padStart(2, "0")}-01`, 1);
  const [ny, nm] = next.split("-").map(Number) as [number, number];
  return onDay(ny, nm, closingDay);
}

function shiftClosing(closesOn: string, closingDay: number, months: number): string {
  const first = addMonths(`${closesOn.slice(0, 7)}-01`, months);
  const [y, m] = first.split("-").map(Number) as [number, number];
  return onDay(y, m, closingDay);
}

export function dueAfter(closesOn: string, dueDay: number): string {
  const [y, m] = closesOn.split("-").map(Number) as [number, number];
  const sameMonth = onDay(y, m, dueDay);
  if (compareDates(sameMonth, closesOn) > 0) return sameMonth;
  const next = addMonths(`${closesOn.slice(0, 7)}-01`, 1);
  const [ny, nm] = next.split("-").map(Number) as [number, number];
  return onDay(ny, nm, dueDay);
}

/** El resumen abierto (offset 0), el siguiente (1), etc. */
export function statementPeriod(today: string, closingDay: number, dueDay: number, offset = 0): StatementPeriod {
  const closesOn = shiftClosing(nextClosing(today, closingDay), closingDay, offset);
  const previous = shiftClosing(closesOn, closingDay, -1);
  return { from: addDays(previous, 1), closesOn, dueOn: dueAfter(closesOn, dueDay) };
}

/** El último resumen ya cerrado, que puede estar por vencer. */
export function lastClosedPeriod(today: string, closingDay: number, dueDay: number): StatementPeriod {
  return statementPeriod(today, closingDay, dueDay, -1);
}
