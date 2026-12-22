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
import { addContribution, createGoal, listGoals, matchGoal } from "../repo/goals";
import { cardStatements, compareWithPrevious, monthProjection, savingsSuggestions } from "../repo/insights";
import { getIpc } from "../repo/ipc";
import { currentRate, usdToArs } from "../repo/rates";
import {
  findPerson,
  listPeople,
  mentionedPeople,
  participantsFor,
  recordSettlement,
  shareMyExpense,
  shareTheirExpense,
  sharedBalances,
} from "../repo/shared";
import type { Person } from "../db/schema";
import type { ReceiptImage, ReceiptReader } from "../ai/receipt";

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
  const [ppl, goalList] = await Promise.all([listPeople(db), listGoals(db, ctx.today)]);
  const people = ppl.flatMap((p) => [p.name, ...p.aliases.split(",")]).map(normalize).filter(Boolean);
  const goals = goalList.map((g) => normalize(g.name));
  let intent = parseMessage(text, { today: ctx.today, people, goals });
  let aiLimited = false;
  if (intent.type === "desconocido" && ctx.ai) {
    const res = await ctx.ai(text, ctx.today);
    aiLimited = res.limited;
    if (res.intent) intent = res.intent;
  }
  return execute(db, intent, ctx, aiLimited);
}

/**
 * Foto de un ticket: la IA saca total, comercio y fecha, y se anota como si lo
 * hubieras escrito. El texto que mandes con la foto suma ("con mp", "compartido").
 */
export async function handleReceipt(db: Db, image: ReceiptImage, caption: string, ctx: BotContext & { reader: ReceiptReader | null }): Promise<string> {
  await logMessage(db, ctx.channel, "in", `[foto de un ticket]${caption ? ` ${caption}` : ""}`);
  let reply: string;
  try {
    reply = await receiptReply(db, image, caption, ctx);
  } catch (err) {
    console.error("[bot] ticket", err);
    reply = "Uy, algo falló guardando el ticket. Probá de nuevo en un rato.";
  }
  await logMessage(db, ctx.channel, "out", reply);
  return reply;
}

async function receiptReply(db: Db, image: ReceiptImage, caption: string, ctx: BotContext & { reader: ReceiptReader | null }): Promise<string> {
  if (!ctx.reader) return "Para leer fotos de tickets hace falta activar la IA (ANTHROPIC_API_KEY). Mientras tanto, escribime el gasto.";
  const { data, limited } = await ctx.reader(image, ctx.today);
  if (limited) return "Hoy ya usé el cupo diario de IA, así que no puedo leer la foto. Escribime el gasto y lo anoto.";
  if (!data) return "No pude leer un total en esa foto. Probá con otra más nítida o escribime el gasto.";
  const amountCents = Math.round(data.total * 100);
  const description = data.merchant || data.category_hint || "Ticket";
  const text = `${description} ${data.category_hint} ${caption}`.trim();
  const shared = /\b(compartido|compartida|a medias|dividido|entre (?:los|las) (?:dos|tres|cuatro|cinco)|entre todos)\b/.test(normalize(caption));
  const intent: Intent =
    data.installments >= 2
      ? { type: "cuotas", amountCents, perInstallment: false, count: data.installments, currency: data.currency, description, provider: /go ?cuotas/i.test(caption) ? "GoCuotas" : "", firstDueOn: null, text }
      : { type: "movimiento", kind: "gasto", amountCents, currency: data.currency, description, date: data.date || null, text, ...(shared ? { shared: true } : {}) };
  const reply = await execute(db, intent, ctx, false);
  return `Leí el ticket${data.merchant ? ` de ${data.merchant}` : ""}. ${reply}\nSi algo quedó mal, corregilo en Movimientos o escribí "borrar el último".`;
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
function cleanDesc(description: string, account: Account | null, text: string, people: Person[] = []): string {
  const t = normalize(text);
  const names = [...(account ? [account.name, ...account.aliases.split(",")] : []), ...people.flatMap((p) => [p.name, ...p.aliases.split(",")])];
  const present = names.map(normalize).filter((a) => a && containsWord(t, a));
  const banned = new Set(present.flatMap((a) => a.split(" ")));
  return description
    .split(/\s+/)
    .filter((w) => w && !banned.has(normalize(w)))
    .join(" ");
}

function catLabel(c: Pick<Category, "emoji" | "name"> | null | undefined) {
  return c ? c.name : "sin categoría";
}

function comparisonLine(c: Awaited<ReturnType<typeof compareWithPrevious>>): string | null {
  if (c.pct === null) return null;
  const prev = monthName(c.previousMonth).split(" ")[0];
  const when = c.untilDay ? `que a esta altura de ${prev}` : `que en ${prev}`;
  const head =
    c.pct === 0
      ? `Gastaste lo mismo ${when}.`
      : `Gastaste ${Math.abs(c.pct)}% ${c.pct > 0 ? "más" : "menos"} ${when}` +
        (c.realPct !== null && c.realPct !== c.pct ? ` (${c.realPct > 0 ? "+" : ""}${c.realPct}% descontando la inflación).` : ".");
  const up = c.categories.filter((x) => x.deltaCents > 0).slice(0, 2);
  return up.length ? `${head}\nLo que más subió: ${up.map((x) => `${x.name} (+${fm(x.deltaCents)})`).join(", ")}.` : head;
}

function savingsText(r: Awaited<ReturnType<typeof savingsSuggestions>>): string {
  const lines: string[] = [];
  if (r.capacityCents === null) {
    lines.push("Todavía no tengo meses completos para comparar. Con un mes de movimientos ya te puedo sugerir.");
  } else if (r.capacityCents > 0) {
    lines.push(`En los últimos ${r.monthsUsed} meses te sobraron en promedio ${fm(r.capacityCents)} por mes.`);
  } else {
    lines.push(`En los últimos ${r.monthsUsed} meses gastaste en promedio ${fm(-r.capacityCents)} más de lo que entró por mes.`);
  }
  if (r.cuts.length) {
    lines.push("", `En ${monthName(r.lastMonth).split(" ")[0]} gastaste más que de costumbre en:`);
    for (const c of r.cuts.slice(0, 4)) lines.push(`• ${c.name}: ${fm(c.lastCents)}, tu promedio es ${fm(c.averageCents)}`);
    lines.push(`Volviendo a tu promedio, apartás ${fm(r.cutsTotalCents)} más por mes.`);
  }
  for (const g of r.goals.slice(0, 3)) {
    const cur = g.currency as Currency;
    const ars = g.currency === "USD" && g.remainingArsCents !== null ? ` (unos ${fm(g.remainingArsCents)})` : "";
    lines.push("", `${g.name}: te faltan ${fm(g.remainingCents, cur)}${ars}.`);
    if (g.neededPerMonthArsCents !== null) {
      lines.push(
        g.gapArsCents
          ? `Para llegar a la fecha necesitás ${fm(g.neededPerMonthArsCents)} por mes: te faltan ${fm(g.gapArsCents)} por mes.`
          : `Para llegar a la fecha necesitás ${fm(g.neededPerMonthArsCents)} por mes, y te alcanza con lo que te sobra.`,
      );
    }
    if (g.monthsAtCapacity !== null) lines.push(`Apartando todo lo que te sobra, llegás en ${g.monthsAtCapacity} ${g.monthsAtCapacity === 1 ? "mes" : "meses"}.`);
    if (g.currency === "USD" && g.remainingArsCents === null) lines.push("Para pasarlo a pesos necesito la cotización del dólar (se actualiza sola o la cargás en Cuentas).");
  }
  if (r.goals.length === 0) lines.push("", 'Si querés, creá una meta: "meta auto 15000 usd para diciembre 2027".');
  return lines.join("\n");
}

function balanceLine(person: Person, balance: number, currency: Currency): string {
  if (balance > 0) return `${person.name} te debe ${fm(balance, currency)} en total.`;
  if (balance < 0) return `Le debés ${fm(-balance, currency)} a ${person.name} en total.`;
  return `Con ${person.name} quedaron a mano.`;
}

function goalTail(g: { reached: boolean; perMonthCents: number | null; currency: Currency; overdue: boolean }): string {
  if (g.reached) return " Llegaste a la meta.";
  if (g.overdue) return " La fecha ya pasó: podés cambiarla en Metas.";
  if (g.perMonthCents) return ` Para llegar a tiempo, apartá ${fm(g.perMonthCents, g.currency)} por mes.`;
  return "";
}

async function splitLine(db: Db, people: Person[], text: string, transactionId: number, total: number, currency: Currency, description: string, occurredOn: string): Promise<string> {
  const participants = participantsFor(people, text);
  if (participants.length === 0) return "Para dividirlo, sumá a las personas con las que compartís gastos en Compartidos.";
  const { myShareCents, eachCents } = await shareMyExpense(db, { transactionId, totalCents: total, currency, description, occurredOn, participants });
  const names = participants.map((p) => p.name);
  const list = names.length === 1 ? names[0]! : `${names.slice(0, -1).join(", ")} y ${names[names.length - 1]}`;
  const same = eachCents.every((c) => c === eachCents[0]);
  return `Lo dividí entre ${participants.length + 1}: tu parte es ${fm(myShareCents, currency)} y ${list} ${names.length === 1 ? "te debe" : "te deben"} ${fm(eachCents[0]!, currency)}${same && names.length > 1 ? " cada uno" : ""}.`;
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
      const people = intent.shared ? await listPeople(db) : [];
      const description = capitalize(cleanDesc(intent.description, account, intent.text, people) || category?.name || intent.kind);
      let before = 0;
      const budget = category && intent.kind === "gasto" && intent.currency === "ARS" ? await getBudget(db, category.id) : null;
      if (budget && category) before = await spentInCategory(db, category.id, monthOf(occurredOn));
      const tx = await createTransaction(db, {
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
      if (intent.shared) lines.push(await splitLine(db, people, intent.text, tx.id, intent.amountCents, intent.currency, description, occurredOn));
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

    case "gasto_ajeno": {
      const ppl = await listPeople(db);
      const payer = findPerson(ppl, intent.personText);
      if (!payer) return `No encontré a "${intent.personText}" en Compartidos.`;
      const others = mentionedPeople(ppl, intent.text).filter((p) => p.id !== payer.id);
      const between = normalize(intent.text).match(/\bentre (?:los|las) (dos|tres|cuatro|cinco)\b/);
      const count = between
        ? { dos: 2, tres: 3, cuatro: 4, cinco: 5 }[between[1] as "dos" | "tres" | "cuatro" | "cinco"]
        : others.length
          ? others.length + 2
          : new Set([payer.id, ...ppl.filter((p) => p.sharesByDefault).map((p) => p.id)]).size + 1;
      const description = capitalize(cleanDesc(intent.description, null, intent.text, ppl) || "Gasto compartido");
      const occurredOn = intent.date ?? today;
      const mine = await shareTheirExpense(db, {
        payer,
        totalCents: intent.amountCents,
        sharedCount: count,
        currency: intent.currency,
        description: `${description} (pagó ${payer.name})`,
        occurredOn,
      });
      const balance = (await sharedBalances(db, intent.currency)).find((b) => b.person.id === payer.id)?.balanceCents ?? 0;
      return `Anoté que ${payer.name} pagó ${fm(intent.amountCents, intent.currency)} de ${description.toLowerCase()}, entre ${count}. Tu parte es ${fm(mine, intent.currency)}.\n${balanceLine(payer, balance, intent.currency)}`;
    }

    case "pago_compartido": {
      const ppl = await listPeople(db);
      const person = findPerson(ppl, intent.personText);
      if (!person) return `No encontré a "${intent.personText}" en Compartidos.`;
      const occurredOn = intent.date ?? today;
      const accs = await listAccounts(db);
      const account = (await defaultAccount(db, accs)) ?? null;
      const cats = await listCategories(db);
      const category =
        intent.direction === "in"
          ? (findCategoryByName(cats, "Reintegros", "ingreso") ?? fallbackCategory(cats, "ingreso"))
          : fallbackCategory(cats, "gasto");
      const tx = await createTransaction(db, {
        kind: intent.direction === "in" ? "ingreso" : "gasto",
        amountCents: intent.amountCents,
        currency: intent.currency,
        occurredOn,
        description: intent.direction === "in" ? `${person.name} te pagó` : `Pago a ${person.name}`,
        accountId: account?.id ?? null,
        categoryId: category?.id ?? null,
        source,
      });
      await recordSettlement(db, { person, amountCents: intent.amountCents, direction: intent.direction, currency: intent.currency, occurredOn, transactionId: tx.id });
      const balance = (await sharedBalances(db, intent.currency)).find((b) => b.person.id === person.id)?.balanceCents ?? 0;
      const head = intent.direction === "in" ? `Anoté que ${person.name} te pagó ${fm(intent.amountCents, intent.currency)}` : `Anoté que le pagaste ${fm(intent.amountCents, intent.currency)} a ${person.name}`;
      return `${head}${account ? ` (${account.name})` : ""}.\n${balanceLine(person, balance, intent.currency)}`;
    }

    case "meta_nueva": {
      try {
        const goal = await createGoal(db, { name: capitalize(intent.name), targetCents: intent.amountCents, currency: intent.currency, targetDate: intent.targetDate });
        const [g] = (await listGoals(db, today)).filter((x) => x.id === goal.id);
        return (
          `Creé la meta ${goal.name}: juntar ${fm(goal.targetCents, goal.currency)}` +
          (goal.targetDate ? ` para el ${shortDate(goal.targetDate)}/${goal.targetDate.slice(2, 4)}. Son ${fm(g?.perMonthCents ?? 0, goal.currency)} por mes.` : ".") +
          `\nCuando apartes plata, escribime "aparté 20k para ${goal.name.toLowerCase()}".`
        );
      } catch (e) {
        return e instanceof Error ? e.message : "No pude crear la meta.";
      }
    }

    case "meta_aporte": {
      const list = await listGoals(db, today);
      const goal = matchGoal(list, intent.goalText);
      if (!goal) {
        return list.length
          ? `No encontré la meta "${intent.goalText}". Tus metas: ${list.map((g) => g.name).join(", ")}.`
          : `Todavía no tenés metas. Creá una con "meta moto 3 palos para diciembre".`;
      }
      await addContribution(db, { goalId: goal.id, amountCents: intent.amountCents, occurredOn: intent.date ?? today });
      const updated = (await listGoals(db, today)).find((g) => g.id === goal.id)!;
      const head = intent.amountCents > 0 ? `Sumé ${fm(intent.amountCents, goal.currency)} a ${goal.name}` : `Saqué ${fm(-intent.amountCents, goal.currency)} de ${goal.name}`;
      return `${head}. Llevás ${fm(updated.savedCents, goal.currency)} de ${fm(updated.targetCents, goal.currency)} (${updated.percent}%).${goalTail(updated)}`;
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
      const usd = balances.filter((b) => b.currency === "USD").reduce((a, b) => a + b.balanceCents, 0);
      const rate = usd !== 0 ? await currentRate(db) : null;
      return [
        "Saldos de hoy:",
        ...balances.map((b) => `• ${b.name}: ${fm(b.balanceCents, b.currency as Currency)}`),
        `Total en pesos: ${fm(total)}`,
        ...(rate ? [`Con tus dólares al MEP (${fm(rate.buyCents)}): ${fm(total + usdToArs(usd, rate))}`] : []),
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
      const cmp = await compareWithPrevious(db, month, today, await getIpc(db));
      const vs = comparisonLine(cmp);
      if (vs) lines.push("", vs);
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
    case "proyeccion": {
      const p = await monthProjection(db, today, monthOf(today));
      const lines = [
        p.freeCents >= 0
          ? `Si no gastás nada más aparte de fijos y cuotas, terminás el mes con ${fm(p.freeCents)} libres: unos ${fm(p.perDayCents)} por día.`
          : `Con los fijos y las cuotas que faltan, el mes cierra en ${fm(p.freeCents)}.`,
      ];
      if (p.pendingExpenseCents > 0) lines.push(`Todavía faltan ${fm(p.pendingExpenseCents)} de fijos este mes.`);
      lines.push(`Si seguís gastando como estos días, cerrarías con ${fm(p.atCurrentPaceCents)}.`);
      return lines.join("\n");
    }
    case "tarjeta": {
      const list = await cardStatements(db, today);
      if (list.length === 0) return "Cargá el día de cierre y de vencimiento de tu tarjeta en Cuentas y te digo cuánto viene en el resumen.";
      return list
        .map((c) => {
          const cur = c.currency as Currency;
          const parts = [`${c.name}: el resumen que cierra el ${shortDate(c.open.closesOn)} va ${fm(c.open.totalCents, cur)}${c.open.cuotasCents ? ` (${fm(c.open.cuotasCents, cur)} en cuotas)` : ""} y vence el ${shortDate(c.open.dueOn)}.`];
          if (c.closed) parts.push(`El que ya cerró vence el ${shortDate(c.closed.dueOn)}: ${fm(c.closed.totalCents, cur)}.`);
          if (c.nextCuotasCents) parts.push(`El siguiente ya tiene ${fm(c.nextCuotasCents, cur)} en cuotas.`);
          return parts.join("\n");
        })
        .join("\n\n");
    }
    case "dolar": {
      const rate = await currentRate(db);
      if (!rate) return "Todavía no tengo la cotización del dólar. Se actualiza sola una vez por día, o podés cargarla en Cuentas.";
      const usd = (await accountBalances(db, today)).filter((b) => b.currency === "USD").reduce((a, b) => a + b.balanceCents, 0);
      const label = rate.source === "manual" ? "la cotización que cargaste" : `el MEP del ${shortDate(rate.day)}`;
      return `Uso ${label}: ${fm(rate.buyCents)} por dólar.` + (usd ? `\nTus ${fm(usd, "USD")} son ${fm(usdToArs(usd, rate))}.` : "");
    }
    case "compartidos": {
      const balances = (await sharedBalances(db)).filter((b) => b.balanceCents !== 0);
      const ppl = await listPeople(db);
      if (ppl.length === 0) return "Todavía no sumaste personas para compartir gastos. Hacelo en Compartidos.";
      if (balances.length === 0) return "Están todos a mano.";
      return ["Gastos compartidos:", ...balances.map((b) => `• ${balanceLine(b.person, b.balanceCents, "ARS")}`)].join("\n");
    }
    case "ahorro":
      return savingsText(await savingsSuggestions(db, today));
    case "metas": {
      const list = await listGoals(db, today);
      if (list.length === 0) return 'No tenés metas. Creá una con "meta moto 3 palos para diciembre".';
      return [
        "Tus metas:",
        ...list.map((g) => `• ${g.name}: ${fm(g.savedCents, g.currency)} de ${fm(g.targetCents, g.currency)} (${g.percent}%)${g.perMonthCents ? `, ${fm(g.perMonthCents, g.currency)} por mes` : ""}`),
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
  "Compartir y ahorrar:",
  '• "super 30k compartido" · "Sofi pagó 18k de la luz"',
  '• "Sofi me pagó 10k" · "cuánto me deben"',
  '• "meta moto 3 palos para diciembre" · "aparté 20k para la moto"',
  "",
  "Consultar:",
  '• "saldo" · "resumen" · "resumen de noviembre"',
  '• "cuánto gasté en comida" · "cuotas" · "fijos" · "últimos"',
  '• "fin de mes" · "tarjeta" · "dólar" · "metas" · "cómo ahorro"',
  "",
  "Ajustar:",
  '• "presupuesto comida 80000" · "borrar el último"',
].join("\n");

// Para tests
export const _internal = { stripAccountWords, containsWord };
