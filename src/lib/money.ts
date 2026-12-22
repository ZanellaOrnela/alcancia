export type Currency = "ARS" | "USD";

const MULTIPLIERS: Record<string, number> = {
  k: 1_000,
  mil: 1_000,
  luca: 1_000,
  lucas: 1_000,
  m: 1_000_000,
  palo: 1_000_000,
  palos: 1_000_000,
  millon: 1_000_000,
  millón: 1_000_000,
  millones: 1_000_000,
};

/**
 * Convierte "3.500", "3.500,50", "$2300", "850k", "1,5M", "20 lucas" a centavos.
 * La coma es el separador decimal (como en Argentina); el punto es de miles
 * cuando viene en grupos de tres ("1.250.000").
 */
export function parseAmount(raw: string): number | null {
  const text = raw.trim().toLowerCase().replace(/\s+/g, " ");
  const m = text.match(/^(?:\$|ars|usd|u\$s|us\$)?\s?(\d[\d.,]*)\s?(k|mil|lucas?|m|palos?|mill[oó]n|millones)?$/);
  if (!m) return null;
  const numberPart = m[1]!;
  const suffix = m[2];
  const value = parseNumber(numberPart);
  if (value === null) return null;
  const mult = suffix ? (MULTIPLIERS[suffix] ?? 1) : 1;
  const cents = Math.round(value * mult * 100);
  if (!Number.isFinite(cents) || cents <= 0 || cents > 1e15) return null;
  return cents;
}

function parseNumber(s: string): number | null {
  if (/[.,]$/.test(s)) s = s.slice(0, -1);
  const hasDot = s.includes(".");
  const hasComma = s.includes(",");
  let normalized: string;
  if (hasDot && hasComma) {
    const lastDot = s.lastIndexOf(".");
    const lastComma = s.lastIndexOf(",");
    normalized = lastComma > lastDot ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  } else if (hasComma) {
    if ((s.match(/,/g) ?? []).length > 1) normalized = s.replace(/,/g, "");
    else normalized = s.replace(",", ".");
  } else if (hasDot) {
    normalized = /^\d{1,3}(\.\d{3})+$/.test(s) ? s.replace(/\./g, "") : s;
    if ((normalized.match(/\./g) ?? []).length > 1) return null;
  } else {
    normalized = s;
  }
  if (!/^\d+(\.\d+)?$/.test(normalized)) return null;
  return Number(normalized);
}

const formatters = new Map<string, Intl.NumberFormat>();

export function formatMoney(cents: number, currency: Currency = "ARS"): string {
  const hasDecimals = cents % 100 !== 0;
  const key = `${currency}-${hasDecimals}`;
  let f = formatters.get(key);
  if (!f) {
    f = new Intl.NumberFormat("es-AR", {
      style: "currency",
      currency,
      minimumFractionDigits: hasDecimals ? 2 : 0,
      maximumFractionDigits: hasDecimals ? 2 : 0,
    });
    formatters.set(key, f);
  }
  return f.format(cents / 100).replace(/\u00a0/g, " ");
}

/** Reparte un total en N partes enteras; el resto de centavos va a las primeras. */
export function splitEvenly(totalCents: number, parts: number): number[] {
  if (!Number.isInteger(parts) || parts < 1) throw new Error("parts tiene que ser un entero >= 1");
  const base = Math.floor(totalCents / parts);
  const remainder = totalCents - base * parts;
  return Array.from({ length: parts }, (_, i) => base + (i < remainder ? 1 : 0));
}
