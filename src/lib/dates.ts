/** Fechas como texto "YYYY-MM-DD" (sin hora), siempre en la zona horaria de la app. */

export const DEFAULT_TZ = "America/Argentina/Cordoba";

export function todayIn(tz: string = DEFAULT_TZ, now: Date = new Date()): string {
  return toLocalDate(now, tz);
}

export function toLocalDate(instant: Date, tz: string = DEFAULT_TZ): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function isValidDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function parse(s: string): [number, number, number] {
  if (!isValidDate(s)) throw new Error(`Fecha inválida: ${s}`);
  return s.split("-").map(Number) as [number, number, number];
}

function fmt(y: number, m: number, d: number): string {
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Suma meses manteniendo el día; si el mes no lo tiene (31 de febrero), usa el último. */
export function addMonths(date: string, months: number, preferredDay?: number): string {
  const [y, m, d] = parse(date);
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const day = Math.min(preferredDay ?? d, daysInMonth(ny, nm));
  return fmt(ny, nm, day);
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = parse(date);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return fmt(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function addYears(date: string, years: number, preferredDay?: number): string {
  return addMonths(date, years * 12, preferredDay);
}

/** "2026-12" */
export function monthOf(date: string): string {
  return date.slice(0, 7);
}

export function isValidMonth(s: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
}

/** Primer día del mes y primer día del mes siguiente (rango semiabierto). */
export function monthRange(month: string): { start: string; end: string } {
  if (!isValidMonth(month)) throw new Error(`Mes inválido: ${month}`);
  const start = `${month}-01`;
  return { start, end: addMonths(start, 1) };
}

export function shiftMonth(month: string, delta: number): string {
  return monthOf(addMonths(`${month}-01`, delta));
}

const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

export function monthName(month: string): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return `${MONTHS[m - 1]} ${y}`;
}

export function shortDate(date: string): string {
  const [, m, d] = parse(date);
  return `${d}/${m}`;
}

export function dayOfMonth(date: string): number {
  return parse(date)[2];
}

export function compareDates(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
