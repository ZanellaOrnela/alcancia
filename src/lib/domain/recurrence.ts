import { addDays, addMonths, addYears, compareDates } from "../dates";

export type Frequency = "semanal" | "mensual" | "anual";

export type RuleTiming = {
  frequency: Frequency;
  anchorDay: number;
  nextRunOn: string;
  endOn: string | null;
};

export function advance(date: string, frequency: Frequency, anchorDay: number): string {
  switch (frequency) {
    case "semanal":
      return addDays(date, 7);
    case "mensual":
      return addMonths(date, 1, anchorDay);
    case "anual":
      return addYears(date, 1, anchorDay);
  }
}

/**
 * Fechas que tocan entre nextRunOn y hoy (inclusive), y la próxima fecha
 * después de hoy. Tiene un tope para no generar miles si la app estuvo apagada.
 */
export function dueOccurrences(rule: RuleTiming, today: string, max = 60): { dates: string[]; nextRunOn: string } {
  const dates: string[] = [];
  let cursor = rule.nextRunOn;
  while (compareDates(cursor, today) <= 0 && dates.length < max) {
    if (rule.endOn && compareDates(cursor, rule.endOn) > 0) break;
    dates.push(cursor);
    cursor = advance(cursor, rule.frequency, rule.anchorDay);
  }
  return { dates, nextRunOn: cursor };
}

/** Próximas N fechas a partir de nextRunOn (para mostrar en pantalla). */
export function upcoming(rule: RuleTiming, count: number): string[] {
  const out: string[] = [];
  let cursor = rule.nextRunOn;
  while (out.length < count) {
    if (rule.endOn && compareDates(cursor, rule.endOn) > 0) break;
    out.push(cursor);
    cursor = advance(cursor, rule.frequency, rule.anchorDay);
  }
  return out;
}

/** Equivalente mensual, para sumar gastos fijos. */
export function monthlyEquivalent(amountCents: number, frequency: Frequency): number {
  if (frequency === "mensual") return amountCents;
  if (frequency === "anual") return Math.round(amountCents / 12);
  return Math.round((amountCents * 52) / 12);
}
