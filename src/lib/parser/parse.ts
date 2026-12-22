import { addDays, isValidDate, monthOf, shiftMonth } from "../dates";
import { parseAmount, type Currency } from "../money";
import { containsWord, escapeRegex, normalize } from "../text";
import type { Intent, QueryKind } from "./intent";

const AMOUNT_RE = /(?:\$\s?|u\$s\s?|us\$\s?|usd\s?)?\d[\d.,]*(?:\s?(?:k|mil|lucas?|palos?|mill[oó]n|millones)\b|m\b)?/gi;

const INCOME_RE =
  /\b(cobre|cobro|cobramos|me pagaron|me pagan|me pago|ingreso|ingresaron|entro|entraron|recibi|me transfirieron|me depositaron|me mandaron|deposito|vendi|gane|sueldo|aguinaldo)\b/;
const EXPENSE_VERBS_RE =
  /\b(gaste|gasto|pague|pago|compre|compro|compra|abone|saque|salio|salieron|me cobraron|me debitaron|debito|carga|cargue)\b/;
const TRANSFER_RE = /\b(pase|pasar|paso|transferi|transferir|movi|mover)\b/;

const MONTHS: Record<string, number> = {
  enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8,
  septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12,
};

const STOPWORDS = new Set([
  "en", "de", "del", "el", "la", "los", "las", "un", "una", "con", "por", "para", "al", "a", "y", "que", "me", "mi", "mis",
  "hoy", "ayer", "anteayer", "pesos", "peso", "ars", "usd", "dolares", "dolar", "lucas", "luca", "k", "mil", "todos", "meses",
  "mes", "cada", "semana", "ano", "fijo", "mensual", "semanal", "anual", "cuotas", "cuota", "sin", "interes", "total", "pago",
  "gaste", "gasto", "pague", "compre", "compro", "compra", "abone", "cobre", "cobro", "recibi", "ingreso", "entro", "entraron",
  "me", "pagaron", "transfirieron", "depositaron", "mandaron", "salio", "salieron", "cobraron", "debitaron", "vendi", "gane",
  "anote", "anota", "anotame", "carga", "cargue", "son", "fue", "fueron", "es", "le", "lo",
]);

const SHARED_RE = /\b(compartido|compartida|compartidos|a medias|mitad y mitad|dividido|dividida|dividilo|dividir|entre (?:los|las) (?:dos|tres|cuatro|cinco)|entre todos|entre todas)\b/;
const SHARED_RE_G = new RegExp(SHARED_RE.source, "g");
const AMT = "(\\$?\\s?\\d[\\d.,]*\\s?(?:k|mil|lucas?|palos?|millones|millon)?)";
// "meta auto 15 mil dólares", "meta auto usd 15000"
const CUR_BEFORE = "(?:(?:usd|u\\$s|us\\$)\\s?)?";
const CUR_AFTER = "(?:\\s?(?:usd|u\\$s|us\\$|dolares|dolar|verdes))?";
const MONTH_NAMES = "enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre";

/**
 * people y goals: nombres (normalizados) de las personas con las que compartís
 * gastos y de tus metas, para entender "Sofi me pagó 10k" o "aparté 20k para la moto".
 */
export type ParseContext = { today: string; people?: string[]; goals?: string[] };

export function parseMessage(raw: string, ctx: ParseContext): Intent {
  const original = raw.trim().slice(0, 500);
  const t = normalize(original).replace(/[¡!¿?]/g, "").trim();
  if (!t) return { type: "ayuda" };

  if (/^(ayuda|help|menu|comandos|hola|buenas|que podes hacer|como funciona|start|\/start)$/.test(t)) return { type: "ayuda" };
  if (/^(deshacer|deshace|borra(r)? (el |lo )?ultimo|borra(r)? eso|borralo|elimina(r)? (el )?ultimo|me equivoque|undo)$/.test(t)) {
    return { type: "deshacer" };
  }

  const budget = t.match(/^presupuesto (?:de |para |en )?(.+?) (?:de |en |a )?(\$?\s?\d[\d.,]*\s?(?:k|mil|lucas?)?)$/);
  if (budget) {
    const amount = parseAmount(budget[2]!.replace(/\s+(lucas?)$/, "$1"));
    if (amount) return { type: "presupuesto", categoryText: budget[1]!.trim(), amountCents: amount };
  }

  const currency: Currency = /\b(usd|u\$s|us\$|dolares|dolar|verdes)\b/.test(t) ? "USD" : "ARS";

  const special = parsePeopleAndGoals(t, original, ctx, currency);
  if (special) return special;
  const shared = SHARED_RE.test(t);

  // Quitar frases que llevan números pero no son el monto
  let work = ` ${t} `;
  let date: string | null = null;
  const dateResult = extractDate(work, ctx.today);
  if (dateResult) {
    date = dateResult.date;
    work = dateResult.rest;
  }

  let count: number | null = null;
  let perInstallment = false;
  let perAmount: number | null = null;
  const perMatch = work.match(/\b(\d{1,2})\s+cuotas?(?:\s+sin\s+interes)?\s+de\s+(\$?\s?\d[\d.,]*\s?(?:k|mil|lucas?)?)/);
  if (perMatch) {
    count = Number(perMatch[1]);
    perAmount = parseAmount(perMatch[2]!.replace(/\s+(lucas?)$/, "$1"));
    perInstallment = perAmount !== null;
    work = work.replace(perMatch[0], " ");
  } else {
    const countMatch = work.match(/\b(?:en|a)?\s*(\d{1,2})\s+cuotas?\b/);
    if (countMatch) {
      count = Number(countMatch[1]);
      work = work.replace(countMatch[0], " ");
    }
  }

  const amountMatches = [...work.matchAll(AMOUNT_RE)]
    .map((m) => ({ text: m[0], index: m.index ?? 0, cents: parseAmount(m[0].replace(/\s+(lucas?|palos?|mil|millones|mill[oó]n)$/, "$1")) }))
    .filter((m) => m.cents !== null);
  const firstAmount = amountMatches[0];

  // ----- Consultas (sin monto) -----
  if (!firstAmount && perAmount === null) {
    const q = parseQuery(t, ctx.today);
    if (q) return q;
    return { type: "desconocido", text: original };
  }

  const amountCents = perAmount ?? firstAmount!.cents!;
  if (firstAmount) work = work.slice(0, firstAmount.index) + " " + work.slice(firstAmount.index + firstAmount.text.length);

  // ----- Transferencia entre cuentas -----
  if (TRANSFER_RE.test(t) && !/\bme transfirieron\b/.test(t)) {
    const m = work.match(/\bde\s+(.+?)\s+(?:a|al|hacia)\s+(.+?)\s*$/);
    if (m) {
      return { type: "transferencia", amountCents, currency, fromText: m[1]!.trim(), toText: m[2]!.trim(), date };
    }
  }

  if (shared) work = work.replace(SHARED_RE_G, " ");
  const kind: "gasto" | "ingreso" = INCOME_RE.test(t) && !EXPENSE_VERBS_RE.test(t.split(" ")[0] ?? "") ? "ingreso" : "gasto";
  const description = cleanDescription(work, originalWords(original));

  // ----- Cuotas -----
  if (count !== null && count >= 2 && kind === "gasto") {
    const provider = /\bgo ?cuotas\b/.test(t) ? "GoCuotas" : /\b(mercado pago|mp|mercadopago)\b/.test(t) ? "Mercado Pago" : "";
    return {
      type: "cuotas",
      amountCents,
      perInstallment,
      count,
      currency,
      description: description.replace(/\bgo ?cuotas\b/g, "").trim() || "Compra en cuotas",
      provider,
      firstDueOn: date,
      text: original,
    };
  }

  // ----- Fijos -----
  const frequency = /\b(todos los meses|por mes|cada mes|mensual|mensualmente|al mes|fijo mensual)\b/.test(t)
    ? "mensual"
    : /\b(todas las semanas|por semana|cada semana|semanal|semanalmente)\b/.test(t)
      ? "semanal"
      : /\b(todos los anos|por ano|cada ano|anual|anualmente|al ano)\b/.test(t)
        ? "anual"
        : null;
  if (frequency) {
    return { type: "recurrente", kind, amountCents, currency, frequency, description: description || "Fijo", startOn: date, text: original };
  }

  return { type: "movimiento", kind, amountCents, currency, description, date, text: original, ...(shared && kind === "gasto" ? { shared: true } : {}) };
}

function amountIn(s: string): number | null {
  for (const m of s.matchAll(AMOUNT_RE)) {
    const cents = parseAmount(m[0].replace(/\s+(lucas?|palos?|mil|millones|mill[oó]n)$/, "$1"));
    if (cents !== null) return cents;
  }
  return null;
}

function amountOf(s: string): number | null {
  return parseAmount(s.trim().replace(/\s+(lucas?|palos?|mil|millones|mill[oó]n)$/, "$1"));
}

function withoutAmounts(s: string): string {
  return s.replace(AMOUNT_RE, " ");
}

/** "diciembre", "marzo 2027", "fin de año", "15/3/2027", "3/2027" → fecha objetivo. */
export function parseTargetDate(raw: string | undefined, today: string): string | null {
  if (!raw) return null;
  const s = normalize(raw).replace(/^(el|de|del)\s+/, "").trim();
  const [ty, tm] = today.split("-").map(Number) as [number, number];
  const lastDay = (y: number, m: number) => fmt(y, m, new Date(Date.UTC(y, m, 0)).getUTCDate());
  if (/^fin de ano$/.test(s)) return lastDay(ty, 12);
  const full = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (full) {
    const y = Number(full[3]!.length === 2 ? `20${full[3]}` : full[3]);
    const d = fmt(y, Number(full[2]), Number(full[1]));
    return isValidDate(d) && d > today ? d : null;
  }
  const my = s.match(/^(\d{1,2})\/(\d{4})$/);
  if (my) {
    const m = Number(my[1]);
    return m >= 1 && m <= 12 ? lastDay(Number(my[2]), m) : null;
  }
  const named = s.match(new RegExp(`^(${MONTH_NAMES})(?:\\s+(?:de\\s+|del\\s+)?(\\d{4}))?$`));
  if (named) {
    const m = MONTHS[named[1]!]!;
    const y = named[2] ? Number(named[2]) : m < tm ? ty + 1 : ty;
    return lastDay(y, m);
  }
  return null;
}

function parsePeopleAndGoals(t: string, original: string, ctx: ParseContext, currency: Currency): Intent | null {
  const originals = originalWords(original);
  let work = ` ${t} `;
  let date: string | null = null;
  const d = extractDate(work, ctx.today);
  if (d) {
    date = d.date;
    work = d.rest;
  }
  work = work.replace(/\s+/g, " ").trim();

  // ----- Personas con las que compartís gastos -----
  const names = [...new Set(ctx.people ?? [])].filter(Boolean).sort((a, b) => b.length - a.length);
  if (names.length) {
    const who = `(${names.map(escapeRegex).join("|")})`;
    const paidMe = work.match(new RegExp(`^${who} me (?:pago|devolvio|transfirio|paso|mando|dio|deposito|giro)\\b(.*)$`))
      ?? work.match(new RegExp(`^me (?:pago|devolvio|transfirio|paso|mando|dio|deposito|giro) ${who}\\b(.*)$`));
    if (paidMe) {
      const cents = amountIn(paidMe[2]!);
      if (cents) return { type: "pago_compartido", direction: "in", personText: paidMe[1]!, amountCents: cents, currency, date };
    }
    const paidThem = work.match(new RegExp(`^(?:le )?(?:pague|devolvi|transferi|pase|mande|di|gire|deposite)\\b(.*?)\\ba ${who}\\b(.*)$`));
    if (paidThem) {
      const cents = amountIn(`${paidThem[1]} ${paidThem[3]}`);
      if (cents) return { type: "pago_compartido", direction: "out", personText: paidThem[2]!, amountCents: cents, currency, date };
    }
    const theyPaid = work.match(new RegExp(`^${who} (?:pago|puso|gasto|compro|pidio|garpo|abono)\\b(.*)$`));
    if (theyPaid) {
      const rest = theyPaid[2]!;
      const cents = amountIn(rest);
      if (cents) {
        const description = cleanDescription(withoutAmounts(rest.replace(SHARED_RE_G, " ")), originals);
        return { type: "gasto_ajeno", personText: theyPaid[1]!, amountCents: cents, currency, description, date, text: original };
      }
    }
  }

  // ----- Metas de ahorro -----
  const create =
    t.match(new RegExp(`^(?:nueva |crear |crea |armar |arma |armame )?meta (?:de ahorro )?(?:para |de )?(?:la |el |un |una |mi )?(.+?) (?:de )?${CUR_BEFORE}${AMT}${CUR_AFTER}(?: (?:para|en|antes de|a) (.+))?$`)) ??
    t.match(new RegExp(`^quiero (?:juntar|ahorrar) ${CUR_BEFORE}${AMT}${CUR_AFTER} para (?:la |el |un |una |mi )?(.+?)(?: (?:para|en|antes de) ((?:fin de ano|${MONTH_NAMES}|\\d).*))?$`));
  if (create) {
    const isQuiero = t.startsWith("quiero");
    const nameRaw = isQuiero ? create[2]! : create[1]!;
    const amountRaw = isQuiero ? create[1]! : create[2]!;
    const cents = amountOf(amountRaw);
    const name = nameRaw.split(" ").map((w) => originals.get(w) ?? w).join(" ").trim();
    if (cents && name) return { type: "meta_nueva", name, amountCents: cents, currency, targetDate: parseTargetDate(create[3], ctx.today) };
  }

  const goalNames = ctx.goals ?? [];
  const knownGoal = (text: string) => goalNames.some((g) => g && (containsWord(text, g) || containsWord(g, text)));
  const add = t.match(new RegExp(`^(aparte|ahorre|guarde|separe|puse|meti|sume|agregue) ${AMT} (?:para|en|a) (?:la |el |mi )?(?:meta )?(?:de la |del |de )?(.+)$`));
  if (add) {
    const cents = amountOf(add[2]!);
    const goalText = add[3]!.trim();
    const strong = /^(aparte|ahorre|guarde|separe)$/.test(add[1]!);
    if (cents && (strong || knownGoal(goalText))) return { type: "meta_aporte", goalText, amountCents: cents, date };
  }
  const take = t.match(new RegExp(`^(?:saque|use|retire|gaste) ${AMT} (?:de|del) (?:la |el |mi )?(?:meta )?(?:de la |del |de )?(.+)$`));
  if (take) {
    const cents = amountOf(take[1]!);
    const goalText = take[2]!.trim();
    if (cents && knownGoal(goalText)) return { type: "meta_aporte", goalText, amountCents: -cents, date };
  }
  return null;
}

function extractDate(work: string, today: string): { date: string; rest: string } | null {
  if (/\b(anteayer|antes de ayer|antier)\b/.test(work)) return { date: addDays(today, -2), rest: work.replace(/\b(anteayer|antes de ayer|antier)\b/, " ") };
  if (/\bayer\b/.test(work)) return { date: addDays(today, -1), rest: work.replace(/\bayer\b/, " ") };
  if (/\bhoy\b/.test(work)) return { date: today, rest: work.replace(/\bhoy\b/, " ") };
  const [ty, tm] = today.split("-").map(Number) as [number, number];

  const slash = work.match(/\b(?:el\s+)?(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  if (slash) {
    const d = Number(slash[1]);
    const m = Number(slash[2]);
    let y = slash[3] ? Number(slash[3].length === 2 ? `20${slash[3]}` : slash[3]) : ty;
    let candidate = fmt(y, m, d);
    if (!slash[3] && candidate > today) candidate = fmt(--y, m, d);
    if (isValidDate(candidate)) return { date: candidate, rest: work.replace(slash[0], " ") };
  }

  const named = work.match(/\bel\s+(\d{1,2})\s+de\s+([a-z]+)\b/);
  if (named && MONTHS[named[2]!]) {
    const d = Number(named[1]);
    const m = MONTHS[named[2]!]!;
    let candidate = fmt(ty, m, d);
    if (candidate > today) candidate = fmt(ty - 1, m, d);
    if (isValidDate(candidate)) return { date: candidate, rest: work.replace(named[0], " ") };
  }

  const dayOnly = work.match(/\bel\s+(?:dia\s+)?(\d{1,2})\b(?!\s*(cuotas?|%))/);
  if (dayOnly) {
    const d = Number(dayOnly[1]);
    let candidate = fmt(ty, tm, d);
    if (candidate > today) candidate = `${shiftMonth(monthOf(today), -1)}-${String(d).padStart(2, "0")}`;
    if (isValidDate(candidate)) return { date: candidate, rest: work.replace(dayOnly[0], " ") };
  }
  return null;
}

function fmt(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** Mapa de palabra normalizada → palabra original (para no perder los acentos). */
function originalWords(original: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const w of original.toLowerCase().split(/[\s$,.;:()"'¡!¿?]+/)) {
    if (w) map.set(normalize(w), w);
  }
  return map;
}

function cleanDescription(work: string, originals: Map<string, string>): string {
  const words = work
    .replace(/[$,.;:()"']/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .filter((w) => !STOPWORDS.has(w) && !/^\d+$/.test(w))
    .map((w) => originals.get(w) ?? w);
  return words.join(" ").trim();
}

function parseQuery(t: string, today: string): Intent | null {
  const month = parseMonthRef(t, today);
  const has = (re: RegExp) => re.test(t);

  if (has(/\b(proyeccion|fin de mes|cuanto me queda|cuanto puedo gastar|como llego|llego a fin)\b/)) return q("proyeccion", month, null);
  if (has(/\b(me deben|me debe|le debo|les debo|compartidos?|cuentas con|saldo con)\b/)) return q("compartidos", month, null);
  if (has(/\b(tarjeta|tarjetas|resumen de la tarjeta|vencimiento|cierre|visa|master|mastercard|amex)\b/)) return q("tarjeta", month, null);
  if (has(/\b(dolar|dolares|cotizacion|mep|usd)\b/)) return q("dolar", month, null);
  if (has(/\b(como ahorro|como ahorrar|ahorrar|ahorro|sugerencias?|consejos?|donde recorto|en que recorto|recortar)\b/)) return q("ahorro", month, null);
  if (has(/\b(metas?|ahorros)\b/)) return q("metas", month, null);
  if (has(/\b(saldo|saldos|cuanto tengo|cuanta plata tengo|plata disponible|cuentas)\b/)) return q("saldo", month, null);
  if (has(/\b(cuotas|cuanto debo|deudas?)\b/)) return q("cuotas", month, null);
  if (has(/\b(presupuestos?|limites?)\b/)) return q("presupuestos", month, null);
  if (has(/\b(fijos|suscripciones|recurrentes|gastos fijos)\b/)) return q("fijos", month, null);
  if (has(/\b(ultimos|movimientos|ultimas|historial)\b/)) return q("ultimos", month, null);

  const catMatch = t.match(/\bcuanto (?:gaste|llevo gastado|gasto|vengo gastando|va) (?:en|de) (.+?)(?: (?:este mes|el mes pasado|en [a-z]+))?$/);
  if (catMatch) {
    const cat = catMatch[1]!.replace(/\b(este mes|mes pasado|el mes pasado)\b/, "").trim();
    if (cat) return q("categoria", month, cat);
  }
  if (has(/\b(resumen|como vengo|como voy|cuanto gaste|cuanto llevo|balance|gastos del mes|reporte)\b/)) return q("resumen", month, null);
  return null;
}

function q(query: QueryKind, month: string | null, categoryText: string | null): Intent {
  return { type: "consulta", query, month, categoryText };
}

function parseMonthRef(t: string, today: string): string | null {
  const current = monthOf(today);
  if (/\b(mes pasado|el mes anterior)\b/.test(t)) return shiftMonth(current, -1);
  if (/\beste mes\b/.test(t)) return current;
  for (const [name, num] of Object.entries(MONTHS)) {
    if (new RegExp(`\\b${name}\\b`).test(t)) {
      const [y, m] = current.split("-").map(Number) as [number, number];
      const year = num > m ? y - 1 : y;
      return `${year}-${String(num).padStart(2, "0")}`;
    }
  }
  return null;
}
