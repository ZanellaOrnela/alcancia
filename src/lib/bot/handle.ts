import type { Db } from "../db/client";
import type { Account, Category } from "../db/schema";
import { addMonths, monthName, monthOf, shortDate } from "../dates";
import { crossedThreshold } from "../domain/budgets";
import { monthlyEquivalent } from "../domain/recurrence";
import { formatMoney, type Currency } from "../money";
import type { Intent } from "../parser/intent";
import { parseMessage } from "../parser/parse";
import { budgetStatuses, getBudget, setBudget } from "../repo/budgets";
import { defaultAccount, fallbackCategory, findCategoryByName, listAccounts, listCategories, matchAccount, matchCategory } from "../repo/catalog";
import { logMessage } from "../repo/messages";
import { createInstallmentPlan, createRecurringRule, deletePlan, installmentsByMonth, listPlans, listRecurringRules, materializeRecurring } from "../repo/plans";
import {
  accountBalances,
  categoryTotals,
  createTransaction,
  deleteTransaction,
  lastCreated,
  listTransactions,
  monthTotals,
  spentInCategory,
} from "../repo/transactions";
import { capitalize, containsWord, escapeRegex, normalize } from "../text";

export type Channel = "whatsapp" | "chat";
export type AiParser = (text: string, today: string) => Promise<{ intent: Intent | null; limited: boolean }>;

export type BotContext = { channel: Channel; today: string; ai?: AiParser | null };

/** Procesa un mensaje, lo guarda en el historial y devuelve la respuesta. */
export async function handleIncoming(db: Db, text: string, ctx: BotContext): Promise<string> {
  await logMessage(db, ctx.channel, "in", text);
  let reply: string;
  try {
    reply = await respond(db, text, ctx);
  } catch (err) {
    console.error("[bot] error", err);
    reply = "Uy, algo falló guardando eso. Probá de nuevo en un rato.";
  }
  await logMessage(db, ctx.channel, "out", reply);
  return reply;
}

export async function respond(db: Db, text: string, ctx: BotContext): Promise<string> {
  let intent = parseMessage(text, { today: ctx.today });
  let aiLimited = false;
  if (intent.type === "desconocido" && ctx.ai) {
    const res = await ctx.ai(text, ctx.today);
    aiLimited = res.limited;
    if (res.intent) intent = res.intent;
  }
  return execute(db, intent, ctx, aiLimited);
}

const fm = (c: number, cur: Currency = "ARS") => formatMoney(c, cur);

function dayLabel(date: string, today: string): string {
  if (date === today) return "hoy";
  return `el ${shortDate(date)}`;
}

/** Saca del texto los nombres de la cuenta, para que "mercado pago" no se lea como "mercado". */
function stripAccountWords(text: string, account: Account | null): string {
  let t = normalize(text);
  if (!account) return t;
  for (const alias of [account.name, ...account.aliases.split(",")].map(normalize).filter(Boolean)) {
    t = t.replace(new RegExp(`(^|[^a-z0-9ñ])${escapeRegex(alias)}(?=$|[^a-z0-9ñ])`, "g"), "$1 ");
  }
  return t;
}

async function resolve(db: Db, text: string, kind: "gasto" | "ingreso") {
  const [accs, cats] = await Promise.all([listAccounts(db), listCategories(db)]);
  const account = matchAccount(accs, text) ?? (await defaultAccount(db, accs));
  const forCategory = stripAccountWords(text, account);
  const category = matchCategory(cats, forCategory, kind) ?? fallbackCategory(cats, kind);
  return { account, category, accs, cats };
}

/** Saca de la descripción las palabras de la cuenta que aparecen en el mensaje ("verdulería efectivo" → "verdulería"). */
function cleanDesc(description: string, account: Account | null, text: string): string {
  if (!account) return description;
  const t = normalize(text);
  const present = [account.name, ...account.aliases.split(",")].map(normalize).filter((a) => a && containsWord(t, a));
  const banned = new Set(present.flatMap((a) => a.split(" ")));
  return description
    .split(/\s+/)
    .filter((w) => w && !banned.has(normalize(w)))
    .join(" ");
}

function catLabel(c: Pick<Category, "emoji" | "name"> | null | undefined) {
  return c ? c.name : "sin categoría";
}

async function execute(db: Db, intent: Intent, ctx: BotContext, aiLimited: boolean): Promise<string> {
  const source = ctx.channel === "whatsapp" ? "whatsapp" : "chat";
  const today = ctx.today;
  const month = monthOf(today);

  switch (intent.type) {
    case "ayuda":
      return HELP;

    case "movimiento": {
      const { account, category } = await resolve(db, intent.text, intent.kind);
      const occurredOn = intent.date ?? today;
      const description = capitalize(cleanDesc(intent.description, account, intent.text) || category?.name || intent.kind);
      let before = 0;
      const budget = category && intent.kind === "gasto" && intent.currency === "ARS" ? await getBudget(db, category.id) : null;
      if (budget && category) before = await spentInCategory(db, category.id, monthOf(occurredOn));
      await createTransaction(db, {
        kind: intent.kind,
        amountCents: intent.amountCents,
        currency: intent.currency,
        occurredOn,
        description,
        accountId: account?.id ?? null,
        categoryId: category?.id ?? null,
        source,
      });
      const lines = [
        `Listo, anoté ${intent.kind === "ingreso" ? "un ingreso" : "un gasto"} de ${fm(intent.amountCents, intent.currency)} en ${catLabel(category)}` +
          `${account ? ` (${account.name}, ${dayLabel(occurredOn, today)})` : ""}.`,
      ];
      if (budget && category) {
        const after = before + intent.amountCents;
        const crossed = crossedThreshold(before, after, budget);
        if (crossed === "excedido") lines.push(`Te pasaste del presupuesto de ${category.name}: llevás ${fm(after)} de ${fm(budget)}.`);
        else if (crossed === "atencion") lines.push(`Ojo: ya usaste el ${Math.round((after / budget) * 100)}% del presupuesto de ${category.name} (${fm(after)} de ${fm(budget)}).`);
        else if (after <= budget) lines.push(`Te quedan ${fm(budget - after)} de ${fm(budget)} en ${category.name} este mes.`);
        else lines.push(`Llevás ${fm(after)} en ${category.name}, el presupuesto es ${fm(budget)}.`);
      }
      return lines.join("\n");
    }

    case "cuotas": {
      const { account, category } = await resolve(db, intent.text, "gasto");
      const total = intent.perInstallment ? intent.amountCents * intent.count : intent.amountCents;
      const firstDueOn = intent.firstDueOn ?? (account?.kind === "tarjeta_credito" ? addMonths(today, 1) : today);
      const description = capitalize(cleanDesc(intent.description, account, intent.text) || "Compra en cuotas");
      const { plan } = await createInstallmentPlan(db, {
        description,
        totalCents: total,
        installmentsCount: intent.count,
        currency: intent.currency,
        firstDueOn,
        accountId: account?.id ?? null,
        categoryId: category?.id ?? null,
        provider: intent.provider,
        source,
      });
      const per = Math.ceil(total / intent.count);
      const last = addMonths(firstDueOn, intent.count - 1);
      return (
        `Listo, anoté ${description} en ${intent.count} cuotas de ${fm(per, intent.currency)} (total ${fm(plan.totalCents, intent.currency)})` +
        `${intent.provider ? ` con ${intent.provider}` : ""}.\n` +
        `La primera es ${dayLabel(firstDueOn, today)} y la última el ${shortDate(last)}/${last.slice(2, 4)}.`
      );
    }

    case "recurrente": {
      const { account, category } = await resolve(db, intent.text, intent.kind);
      const startOn = intent.startOn ?? today;
      const description = capitalize(cleanDesc(intent.description, account, intent.text) || "Fijo");
      await createRecurringRule(db, {
        description,
        kind: intent.kind,
        amountCents: intent.amountCents,
        currency: intent.currency,
        frequency: intent.frequency,
        startOn,
        accountId: account?.id ?? null,
        categoryId: category?.id ?? null,
      });
      const created = await materializeRecurring(db, today);
      const every = { mensual: "todos los meses", semanal: "todas las semanas", anual: "todos los años" }[intent.frequency];
      return (
        `Agendé ${description}: ${fm(intent.amountCents, intent.currency)} ${every}, desde ${dayLabel(startOn, today)} (${catLabel(category)}).` +
        (created > 0 ? `\nYa cargué ${created === 1 ? "el de esta vez" : `${created} pendientes`}.` : "")
      );
    }

    case "transferencia": {
      const accs = await listAccounts(db);
      const from = matchAccount(accs, intent.fromText);
      const to = matchAccount(accs, intent.toText);
      if (!from || !to || from.id === to.id) {
        return `No reconocí las cuentas. Tus cuentas son: ${accs.map((a) => a.name).join(", ")}.\nEjemplo: "pasé 20000 de mp a efectivo".`;
      }
      const occurredOn = intent.date ?? today;
      await createTransaction(db, {
        kind: "transferencia",
        amountCents: intent.amountCents,
        currency: intent.currency,
        occurredOn,
        description: `${from.name} → ${to.name}`,
        accountId: from.id,
        toAccountId: to.id,
        source,
      });
      return `Pasé ${fm(intent.amountCents, intent.currency)} de ${from.name} a ${to.name} (${dayLabel(occurredOn, today)}).`;
    }

    case "presupuesto": {
      const cats = await listCategories(db, "gasto");
      const cat = findCategoryByName(cats, intent.categoryText, "gasto") ?? matchCategory(cats, intent.categoryText, "gasto");
      if (!cat) return `No encontré la categoría "${intent.categoryText}". Tus categorías: ${cats.map((c) => c.name).join(", ")}.`;
      await setBudget(db, cat.id, intent.amountCents);
      const spent = await spentInCategory(db, cat.id, month);
      return `Presupuesto de ${catLabel(cat)}: ${fm(intent.amountCents)} por mes. Este mes llevás ${fm(spent)}.`;
    }

    case "deshacer": {
      const last = await lastCreated(db, [source]);
      if (!last) return "No encontré nada cargado desde acá para borrar.";
      if (last.installmentPlanId) {
        await deletePlan(db, last.installmentPlanId);
        return `Borré la compra en cuotas "${last.description.replace(/ \(cuota.*\)$/, "")}" con todas sus cuotas.`;
      }
      await deleteTransaction(db, last.id);
      return `Borré: ${last.description} por ${fm(last.amountCents, last.currency)} (${shortDate(last.occurredOn)}).`;
    }

    case "consulta":
      return answerQuery(db, intent, today);

    case "desconocido":
      return (
        (aiLimited ? "Hoy ya usé el cupo diario de IA, así que solo entiendo los formatos simples.\n" : "") +
        `No te entendí. Probá con algo como:\n• "gasté 3500 en el super"\n• "cobré 850k de sueldo"\n• "zapatillas 120000 en 6 cuotas"\n• "resumen"\nEscribí "ayuda" para ver todo.`
      );
  }
}

async function answerQuery(db: Db, intent: Extract<Intent, { type: "consulta" }>, today: string): Promise<string> {
  const month = intent.month ?? monthOf(today);
  switch (intent.query) {
    case "saldo": {
      const balances = await accountBalances(db, today);
      if (balances.length === 0) return "Todavía no tenés cuentas cargadas.";
      const total = balances.filter((b) => b.currency === "ARS").reduce((a, b) => a + b.balanceCents, 0);
      return [
        "Saldos de hoy:",
        ...balances.map((b) => `• ${b.name}: ${fm(b.balanceCents, b.currency as Currency)}`),
        `Total en pesos: ${fm(total)}`,
      ].join("\n");
    }
    case "resumen": {
      const [totals, cats, cuotas, budgets] = await Promise.all([
        monthTotals(db, month),
        categoryTotals(db, month),
        installmentsByMonth(db, month, 1),
        budgetStatuses(db, month),
      ]);
      const lines = [
        `Resumen de ${monthName(month)}:`,
        `• Ingresos: ${fm(totals.ingresos)}`,
        `• Gastos: ${fm(totals.gastos)}`,
        `• Balance: ${fm(totals.balance)}`,
      ];
      if (cuotas[0] && cuotas[0].totalCents > 0) lines.push(`• De eso, cuotas: ${fm(cuotas[0].totalCents)}`);
      if (cats.length) {
        lines.push("", "En qué se fue:");
        for (const c of cats.slice(0, 5)) lines.push(`• ${c.name}: ${fm(c.totalCents)}`);
      }
      const alerts = budgets.filter((b) => b.level !== "ok");
      if (alerts.length) {
        lines.push("", ...alerts.map((b) => `${b.level === "excedido" ? "Te pasaste en" : "Ojo con"} ${b.name}: ${fm(b.spentCents)} de ${fm(b.budgetCents)}`));
      }
      return lines.join("\n");
    }
    case "categoria": {
      const cats = await listCategories(db, "gasto");
      const cat = findCategoryByName(cats, intent.categoryText ?? "", "gasto") ?? matchCategory(cats, intent.categoryText ?? "", "gasto");
      if (!cat) return `No encontré la categoría "${intent.categoryText}".`;
      const spent = await spentInCategory(db, cat.id, month);
      const budget = await getBudget(db, cat.id);
      return `${catLabel(cat)} en ${monthName(month)}: ${fm(spent)}${budget ? ` de ${fm(budget)} de presupuesto` : ""}.`;
    }
    case "cuotas": {
      const plans = (await listPlans(db, today)).filter((p) => p.remainingCount > 0);
      if (plans.length === 0) return "No tenés cuotas pendientes.";
      const next = await installmentsByMonth(db, monthOf(addMonths(today, 1)), 1);
      const debt = plans.filter((p) => p.currency === "ARS").reduce((a, p) => a + p.remainingCents, 0);
      return [
        "Cuotas pendientes:",
        ...plans.map((p) => `• ${p.description}: faltan ${p.remainingCount} de ${p.installmentsCount} (${fm(p.installmentCents, p.currency as Currency)} c/u)`),
        `El mes que viene pagás ${fm(next[0]?.totalCents ?? 0)} en cuotas.`,
        `Te quedan ${fm(debt)} en total.`,
      ].join("\n");
    }
    case "presupuestos": {
      const list = await budgetStatuses(db, month);
      if (list.length === 0) return 'No tenés presupuestos. Creá uno con "presupuesto comida 80000".';
      return [
        `Presupuestos de ${monthName(month)}:`,
        ...list.map((b) => `• ${b.name}${b.level === "excedido" ? " (pasado)" : b.level === "atencion" ? " (cerca)" : ""}: ${fm(b.spentCents)} de ${fm(b.budgetCents)}`),
      ].join("\n");
    }
    case "fijos": {
      const rules = (await listRecurringRules(db)).filter((r) => r.rule.active);
      if (rules.length === 0) return 'No tenés gastos fijos. Agregá uno con "netflix 9500 todos los meses".';
      const monthly = rules
        .filter((r) => r.rule.kind === "gasto" && r.rule.currency === "ARS")
        .reduce((a, r) => a + monthlyEquivalent(r.rule.amountCents, r.rule.frequency), 0);
      return [
        "Fijos activos:",
        ...rules.map((r) => `• ${r.rule.description}: ${fm(r.rule.amountCents, r.rule.currency)} (${r.rule.frequency}, próximo ${shortDate(r.rule.nextRunOn)})`),
        `Gastos fijos por mes: ${fm(monthly)}`,
      ].join("\n");
    }
    case "ultimos": {
      const list = await listTransactions(db, { upTo: today, limit: 8 });
      if (list.length === 0) return "Todavía no cargaste movimientos.";
      return [
        "Últimos movimientos:",
        ...list.map((t) => `• ${shortDate(t.occurredOn)} ${t.kind === "ingreso" ? "+" : t.kind === "gasto" ? "−" : "↔"}${fm(t.amountCents, t.currency)} ${t.description}`),
      ].join("\n");
    }
  }
}

export const HELP = [
  "Soy tu alcancía. Escribime como le hablarías a una amiga:",
  "",
  "Cargar:",
  '• "gasté 3500 en el super" · "uber 2300 con mp"',
  '• "cobré 850k de sueldo" · "ayer pagué 12000 de luz"',
  '• "zapatillas 120000 en 6 cuotas con gocuotas"',
  '• "netflix 9500 todos los meses"',
  '• "pasé 20000 de mp a efectivo"',
  "",
  "Consultar:",
  '• "saldo" · "resumen" · "resumen de noviembre"',
  '• "cuánto gasté en comida" · "cuotas" · "fijos" · "últimos"',
  "",
  "Ajustar:",
  '• "presupuesto comida 80000" · "borrar el último"',
].join("\n");

// Para tests
export const _internal = { stripAccountWords, containsWord };
