import { addDays, compareDates, dayOfMonth, daysInMonth, monthRange } from "../dates";
import { upcoming, type RuleTiming } from "./recurrence";

/**
 * Proyección de fin de mes. Parte de lo que ya pasó en el mes (las cuotas del
 * mes ya están cargadas con su fecha, aunque sea futura) y le suma los fijos
 * que todavía no se cargaron.
 */
export type ProjectionInput = {
  today: string;
  month: string;
  ingresosCents: number; // todo el mes, incluidos los programados
  gastosCents: number; // todo el mes, incluidas las cuotas que vienen
  variableSpentSoFarCents: number; // gastos hasta hoy que no son cuotas ni fijos
  pendingIncomeCents: number; // fijos de ingreso que faltan este mes
  pendingExpenseCents: number; // fijos de gasto que faltan este mes
};

export type Projection = {
  /** Lo que queda libre si no gastás nada más fuera de fijos y cuotas. */
  freeCents: number;
  /** Lo libre repartido en los días que faltan, hoy incluido. */
  perDayCents: number;
  daysLeft: number;
  /** Cómo cerrarías el mes si seguís gastando al ritmo de estos días. */
  atCurrentPaceCents: number;
  pendingIncomeCents: number;
  pendingExpenseCents: number;
};

export function projectMonth(input: ProjectionInput): Projection {
  const [y, m] = input.month.split("-").map(Number) as [number, number];
  const total = daysInMonth(y, m);
  const { start } = monthRange(input.month);
  const inMonth = input.today.startsWith(input.month);
  const elapsed = inMonth ? dayOfMonth(input.today) : compareDates(input.today, start) < 0 ? 0 : total;
  const daysLeft = inMonth ? total - elapsed + 1 : elapsed === 0 ? total : 0;
  const freeCents = input.ingresosCents + input.pendingIncomeCents - input.gastosCents - input.pendingExpenseCents;
  // Redondeado a pesos: los centavos acá solo ensucian
  const perDayCents = daysLeft > 0 ? Math.max(0, Math.floor(freeCents / daysLeft / 100) * 100) : 0;
  // El ritmo de gasto variable de estos días, aplicado a los días que faltan (sin contar hoy dos veces).
  const pace = elapsed > 0 ? input.variableSpentSoFarCents / elapsed : 0;
  const remainingAfterToday = inMonth ? total - elapsed : 0;
  const atCurrentPaceCents = Math.round((freeCents - pace * remainingAfterToday) / 100) * 100;
  return {
    freeCents,
    perDayCents,
    daysLeft,
    atCurrentPaceCents,
    pendingIncomeCents: input.pendingIncomeCents,
    pendingExpenseCents: input.pendingExpenseCents,
  };
}

/**
 * Fechas de un fijo que todavía no se cargaron y caen dentro del mes.
 * Todo lo que es anterior a nextRunOn ya está en movimientos.
 */
export function pendingDatesInMonth(rule: RuleTiming, month: string): string[] {
  const { start, end } = monthRange(month);
  const lastDay = addDays(end, -1);
  return upcoming(rule, 40).filter((d) => compareDates(d, start) >= 0 && compareDates(d, lastDay) <= 0);
}
