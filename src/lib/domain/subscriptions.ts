import { normalize } from "../text";

/**
 * Busca gastos que se repiten todos los meses y todavía no están agendados
 * como fijos (Netflix, el gimnasio, el celular). Mira el detalle del gasto: si
 * aparece en al menos 3 de los últimos 4 meses con montos parecidos, es un
 * candidato.
 */

export type TxForDetection = {
  description: string;
  amountCents: number;
  currency: string;
  occurredOn: string;
  kind: string;
  categoryId: number | null;
  accountId: number | null;
  installmentPlanId: number | null;
  recurringRuleId: number | null;
  source: string;
};

export type Candidate = {
  key: string;
  description: string;
  amountCents: number;
  currency: string;
  categoryId: number | null;
  accountId: number | null;
  /** Día del mes en que suele salir. */
  day: number;
  months: string[];
  lastOn: string;
};

const NOISE = /\b(pago|debito|debito automatico|compra|suscripcion|cuota|mensual|mes|de|del|la|el|en)\b/g;

export function detectionKey(description: string): string {
  return normalize(description)
    .replace(/\(.*?\)/g, " ")
    .replace(/[0-9]+/g, " ")
    .replace(/[^a-z\s]/g, " ")
    .replace(NOISE, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function detectSubscriptions(
  txs: TxForDetection[],
  opts: {
    months: string[];
    ruleKeys: string[];
    ignored: string[];
    minMonths?: number;
    /** Categorías donde lo normal es pagar todos los meses (servicios, casa, gimnasio): se aceptan montos más distintos. */
    subscriptionCategoryIds?: number[];
  },
): Candidate[] {
  const minMonths = opts.minMonths ?? 3;
  const groups = new Map<string, TxForDetection[]>();
  for (const t of txs) {
    if (t.kind !== "gasto" || t.installmentPlanId || t.recurringRuleId || t.source === "recurrente") continue;
    if (!opts.months.includes(t.occurredOn.slice(0, 7))) continue;
    const key = detectionKey(t.description);
    if (key.length < 3) continue;
    const k = `${key}|${t.currency}`;
    groups.set(k, [...(groups.get(k) ?? []), t]);
  }
  const out: Candidate[] = [];
  for (const [k, list] of groups) {
    const key = k.split("|")[0]!;
    if (opts.ignored.includes(key) || opts.ruleKeys.some((r) => r === key || r.includes(key) || key.includes(r))) continue;
    const months = [...new Set(list.map((t) => t.occurredOn.slice(0, 7)))].sort();
    if (months.length < minMonths) continue;
    // Un gasto por mes, de montos parecidos (hasta 25% de diferencia): el súper de todas las semanas no cuenta
    if (list.length > months.length + 1) continue;
    const last = [...list].sort((a, b) => (a.occurredOn < b.occurredOn ? 1 : -1))[0]!;
    const amounts = list.map((t) => t.amountCents);
    const days = list.map((t) => Number(t.occurredOn.slice(8, 10)));
    const likely = last.categoryId !== null && (opts.subscriptionCategoryIds ?? []).includes(last.categoryId);
    // En categorías de suscripción alcanza con montos parecidos; en el resto (súper, delivery) pedimos
    // casi el mismo monto y el mismo día del mes, para no confundir compras habituales con un débito fijo.
    if (Math.max(...amounts) > Math.min(...amounts) * (likely ? 1.25 : 1.05)) continue;
    if (!likely && Math.max(...days) - Math.min(...days) > 3) continue;
    out.push({
      key,
      description: last.description.replace(/\s*\(.*?\)\s*/g, " ").trim(),
      amountCents: last.amountCents,
      currency: last.currency,
      categoryId: last.categoryId,
      accountId: last.accountId,
      day: Number(last.occurredOn.slice(8, 10)),
      months,
      lastOn: last.occurredOn,
    });
  }
  return out.sort((a, b) => b.amountCents - a.amountCents);
}
