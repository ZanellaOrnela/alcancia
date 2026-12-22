import { and, desc, eq, gte } from "drizzle-orm";
import type { Db } from "./db/client";
import { messages, processedEvents } from "./db/schema";
import { addDays, monthOf, shortDate } from "./dates";
import type { WhatsAppEnv } from "./env";
import { formatMoney } from "./money";
import { budgetStatuses } from "./repo/budgets";
import { cardStatements } from "./repo/insights";
import { getSetting, setSetting } from "./repo/kv";
import { listRecurringRules } from "./repo/plans";
import { listTransactions, monthTotals } from "./repo/transactions";
import { sendWhatsAppTemplate, sendWhatsAppText } from "./whatsapp/whatsapp";

/**
 * Avisos por WhatsApp sin que escribas primero. Vienen apagados porque Meta
 * cobra cada mensaje, y fuera de las 24 horas desde tu último mensaje pide una
 * plantilla aprobada. Se juntan todos los del día en un solo mensaje.
 */

export const ALERTS_KEY = "avisos_whatsapp";

export async function alertsEnabled(db: Db): Promise<boolean> {
  return (await getSetting(db, ALERTS_KEY)) === "on";
}

export async function setAlertsEnabled(db: Db, on: boolean): Promise<void> {
  await setSetting(db, ALERTS_KEY, on ? "on" : "off");
}

export type Alert = { key: string; text: string };

function isMonday(date: string): boolean {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay() === 1;
}

const fm = (c: number) => formatMoney(c);

/** Lo que habría que avisar hoy (sin mirar si ya se avisó). */
export async function buildAlerts(db: Db, today: string): Promise<Alert[]> {
  const out: Alert[] = [];
  const tomorrow = addDays(today, 1);
  const month = monthOf(today);

  // Lo que vence mañana: cuotas, fijos y resúmenes de tarjeta
  const [cuotas, rules, cards] = await Promise.all([
    listTransactions(db, { from: tomorrow, to: tomorrow }),
    listRecurringRules(db),
    cardStatements(db, today),
  ]);
  const due: string[] = [];
  for (const t of cuotas) if (t.installmentPlanId && t.kind === "gasto") due.push(`${t.description} ${fm(t.amountCents)}`);
  for (const { rule } of rules) {
    if (rule.active && rule.kind === "gasto" && rule.nextRunOn === tomorrow) due.push(`${rule.description} ${fm(rule.amountCents)}`);
  }
  for (const c of cards) {
    if (c.closed && c.closed.dueOn === tomorrow) due.push(`resumen de ${c.name} ${fm(c.closed.totalCents)}`);
    else if (c.open.dueOn === tomorrow) due.push(`resumen de ${c.name} ${fm(c.open.totalCents)}`);
  }
  if (due.length) out.push({ key: `aviso:vence:${tomorrow}`, text: `Mañana vence: ${due.join(", ")}.` });

  // Presupuestos: una vez al 80% y otra al pasarte, por mes
  for (const b of await budgetStatuses(db, month)) {
    if (b.level === "ok") continue;
    const pct = Math.round(b.ratio * 100);
    out.push({
      key: `aviso:presupuesto:${b.categoryId}:${month}:${b.level}`,
      text:
        b.level === "excedido"
          ? `Te pasaste del tope de ${b.name}: llevás ${fm(b.spentCents)} de ${fm(b.budgetCents)}.`
          : `Ya usaste el ${pct}% del tope de ${b.name} (${fm(b.spentCents)} de ${fm(b.budgetCents)}).`,
    });
  }

  // Los lunes, cómo fue la semana
  if (isMonday(today)) {
    const from = addDays(today, -7);
    const to = addDays(today, -1);
    const week = await listTransactions(db, { from, to });
    const spent = week.filter((t) => t.kind === "gasto").reduce((a, t) => a + t.amountCents, 0);
    const totals = await monthTotals(db, month);
    out.push({
      key: `aviso:semana:${today}`,
      text: `Del ${shortDate(from)} al ${shortDate(to)} gastaste ${fm(spent)}. En el mes llevás ${fm(totals.gastos)} de gastos y ${fm(totals.ingresos)} de ingresos.`,
    });
  }
  return out;
}

async function alreadySent(db: Db, key: string): Promise<boolean> {
  const [row] = await db.select().from(processedEvents).where(eq(processedEvents.id, key));
  return Boolean(row);
}

/** ¿Escribiste por WhatsApp en las últimas 24 horas? Ahí se puede contestar sin plantilla. */
export async function chatWindowOpen(db: Db, now: Date = new Date()): Promise<boolean> {
  const since = new Date(now.getTime() - 23.5 * 60 * 60 * 1000);
  const [row] = await db
    .select({ id: messages.id })
    .from(messages)
    .where(and(eq(messages.channel, "whatsapp"), eq(messages.direction, "in"), gte(messages.createdAt, since)))
    .orderBy(desc(messages.createdAt))
    .limit(1);
  return Boolean(row);
}

export type AlertsResult = "apagado" | "sin plantilla" | { enviados: number } | "error";

/** Corre desde el cron diario. Solo manda lo que no se avisó antes. */
export async function sendDailyAlerts(db: Db, env: WhatsAppEnv, today: string, fetchImpl: typeof fetch = fetch, now: Date = new Date()): Promise<AlertsResult> {
  if (!(await alertsEnabled(db))) return "apagado";
  const pending: Alert[] = [];
  for (const a of await buildAlerts(db, today)) if (!(await alreadySent(db, a.key))) pending.push(a);
  if (pending.length === 0) return { enviados: 0 };
  let ok: boolean;
  if (await chatWindowOpen(db, now)) {
    ok = await sendWhatsAppText(env, env.WHATSAPP_ALLOWED_NUMBER, ["Avisos de tu alcancía:", ...pending.map((a) => `• ${a.text}`)].join("\n"), fetchImpl);
  } else if (env.WHATSAPP_TEMPLATE_NAME) {
    // Las variables de una plantilla no aceptan saltos de línea
    const body = pending.map((a) => a.text).join(" · ").slice(0, 1000);
    ok = await sendWhatsAppTemplate(env, env.WHATSAPP_ALLOWED_NUMBER, env.WHATSAPP_TEMPLATE_NAME, env.WHATSAPP_TEMPLATE_LANG, body, fetchImpl);
  } else {
    return "sin plantilla";
  }
  if (!ok) return "error";
  for (const a of pending) await db.insert(processedEvents).values({ id: a.key }).onConflictDoNothing();
  return { enviados: pending.length };
}
