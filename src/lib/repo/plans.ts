import { and, asc, eq, gte, isNotNull, lt, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { categories, installmentPlans, recurringRules, transactions, type InstallmentPlan, type RecurringRule } from "../db/schema";
import { addMonths, compareDates, dayOfMonth, isValidDate, monthRange, shiftMonth } from "../dates";
import { buildSchedule, planProgress, type PlanProgress } from "../domain/installments";
import { dueOccurrences, type Frequency } from "../domain/recurrence";
import type { Currency } from "../money";

// ---------- Cuotas ----------

export type NewPlan = {
  description: string;
  totalCents: number;
  installmentsCount: number;
  currency?: Currency;
  firstDueOn: string;
  accountId?: number | null;
  categoryId?: number | null;
  provider?: string;
  externalId?: string | null;
  source?: "manual" | "whatsapp" | "chat" | "mercadopago" | "demo";
};

/** Crea el plan y una transacción por cuota (las futuras quedan con fecha futura). */
export async function createInstallmentPlan(db: Db, input: NewPlan): Promise<{ plan: InstallmentPlan; created: boolean }> {
  if (!Number.isInteger(input.installmentsCount) || input.installmentsCount < 1 || input.installmentsCount > 72) {
    throw new Error("La cantidad de cuotas tiene que estar entre 1 y 72");
  }
  if (!Number.isInteger(input.totalCents) || input.totalCents <= 0) throw new Error("El total tiene que ser mayor a cero");
  if (!isValidDate(input.firstDueOn)) throw new Error("Fecha de primera cuota inválida");
  return db.transaction(async (tx) => {
    const inserted = await tx
      .insert(installmentPlans)
      .values({
        description: input.description.slice(0, 200),
        totalCents: input.totalCents,
        installmentsCount: input.installmentsCount,
        currency: input.currency ?? "ARS",
        firstDueOn: input.firstDueOn,
        accountId: input.accountId ?? null,
        categoryId: input.categoryId ?? null,
        provider: input.provider ?? "",
        externalId: input.externalId ?? null,
      })
      .onConflictDoNothing({ target: installmentPlans.externalId })
      .returning();
    if (inserted.length === 0) {
      const [existing] = await tx.select().from(installmentPlans).where(eq(installmentPlans.externalId, input.externalId!));
      return { plan: existing!, created: false };
    }
    const plan = inserted[0]!;
    const schedule = buildSchedule({ totalCents: plan.totalCents, count: plan.installmentsCount, firstDueOn: plan.firstDueOn });
    await tx.insert(transactions).values(
      schedule.map((s) => ({
        kind: "gasto" as const,
        amountCents: s.amountCents,
        currency: plan.currency,
        occurredOn: s.dueOn,
        description: `${plan.description} (cuota ${s.number}/${plan.installmentsCount})`,
        accountId: plan.accountId,
        categoryId: plan.categoryId,
        source: input.source ?? ("manual" as const),
        installmentPlanId: plan.id,
        installmentNumber: s.number,
      })),
    );
    return { plan, created: true };
  });
}

export type PlanWithProgress = InstallmentPlan & PlanProgress & { installmentCents: number; categoryName: string | null; categoryEmoji: string | null };

export async function listPlans(db: Db, today: string): Promise<PlanWithProgress[]> {
  const plans = await db
    .select({ plan: installmentPlans, categoryName: categories.name, categoryEmoji: categories.emoji })
    .from(installmentPlans)
    .leftJoin(categories, eq(categories.id, installmentPlans.categoryId))
    .orderBy(asc(installmentPlans.firstDueOn));
  return plans
    .map(({ plan, categoryName, categoryEmoji }) => {
      const schedule = buildSchedule({ totalCents: plan.totalCents, count: plan.installmentsCount, firstDueOn: plan.firstDueOn });
      return {
        ...plan,
        ...planProgress(schedule, today),
        installmentCents: schedule[schedule.length - 1]!.amountCents,
        categoryName,
        categoryEmoji,
      };
    })
    .sort((a, b) => Number(a.remainingCount === 0) - Number(b.remainingCount === 0));
}

export async function deletePlan(db: Db, id: number): Promise<void> {
  await db.delete(installmentPlans).where(eq(installmentPlans.id, id));
}

/** Total de cuotas que vencen en cada uno de los próximos meses. */
export async function installmentsByMonth(db: Db, fromMonth: string, count = 6, currency: Currency = "ARS") {
  const months = Array.from({ length: count }, (_, i) => shiftMonth(fromMonth, i));
  return Promise.all(
    months.map(async (m) => {
      const { start, end } = monthRange(m);
      const [r] = await db
        .select({ total: sql<number>`coalesce(sum(${transactions.amountCents}), 0)::bigint`, n: sql<number>`count(*)::int` })
        .from(transactions)
        .where(
          and(
            isNotNull(transactions.installmentPlanId),
            eq(transactions.currency, currency),
            gte(transactions.occurredOn, start),
            lt(transactions.occurredOn, end),
          ),
        );
      return { month: m, totalCents: Number(r?.total ?? 0), count: Number(r?.n ?? 0) };
    }),
  );
}

// ---------- Gastos e ingresos fijos ----------

export type NewRule = {
  description: string;
  kind: "gasto" | "ingreso";
  amountCents: number;
  currency?: Currency;
  frequency: Frequency;
  startOn: string;
  endOn?: string | null;
  accountId?: number | null;
  categoryId?: number | null;
};

export async function createRecurringRule(db: Db, input: NewRule): Promise<RecurringRule> {
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) throw new Error("El monto tiene que ser mayor a cero");
  if (!isValidDate(input.startOn)) throw new Error("Fecha de inicio inválida");
  if (input.endOn && (!isValidDate(input.endOn) || compareDates(input.endOn, input.startOn) < 0)) {
    throw new Error("La fecha de fin tiene que ser posterior al inicio");
  }
  const [row] = await db
    .insert(recurringRules)
    .values({
      description: input.description.slice(0, 200),
      kind: input.kind,
      amountCents: input.amountCents,
      currency: input.currency ?? "ARS",
      frequency: input.frequency,
      anchorDay: dayOfMonth(input.startOn),
      startOn: input.startOn,
      endOn: input.endOn ?? null,
      nextRunOn: input.startOn,
      accountId: input.accountId ?? null,
      categoryId: input.categoryId ?? null,
    })
    .returning();
  return row!;
}

export async function listRecurringRules(db: Db) {
  return db
    .select({ rule: recurringRules, categoryName: categories.name, categoryEmoji: categories.emoji })
    .from(recurringRules)
    .leftJoin(categories, eq(categories.id, recurringRules.categoryId))
    .orderBy(asc(recurringRules.nextRunOn));
}

export async function setRuleActive(db: Db, id: number, active: boolean): Promise<void> {
  await db.update(recurringRules).set({ active }).where(eq(recurringRules.id, id));
}

export async function deleteRule(db: Db, id: number): Promise<void> {
  await db.delete(recurringRules).where(eq(recurringRules.id, id));
}

/**
 * Genera los movimientos de las reglas que vencieron hasta hoy. Es idempotente:
 * cada ocurrencia tiene external_id "rec:<regla>:<fecha>", así que correrlo dos
 * veces no duplica nada.
 */
export async function materializeRecurring(db: Db, today: string): Promise<number> {
  const due = await db
    .select()
    .from(recurringRules)
    .where(and(eq(recurringRules.active, true), sql`${recurringRules.nextRunOn} <= ${today}`));
  let created = 0;
  for (const rule of due) {
    const { dates, nextRunOn } = dueOccurrences(rule, today);
    await db.transaction(async (tx) => {
      for (const date of dates) {
        const inserted = await tx
          .insert(transactions)
          .values({
            kind: rule.kind,
            amountCents: rule.amountCents,
            currency: rule.currency,
            occurredOn: date,
            description: rule.description,
            accountId: rule.accountId,
            categoryId: rule.categoryId,
            source: "recurrente",
            externalId: `rec:${rule.id}:${date}`,
            recurringRuleId: rule.id,
          })
          .onConflictDoNothing({ target: transactions.externalId })
          .returning({ id: transactions.id });
        created += inserted.length;
      }
      const finished = rule.endOn !== null && compareDates(nextRunOn, rule.endOn) > 0;
      await tx.update(recurringRules).set({ nextRunOn, active: !finished }).where(eq(recurringRules.id, rule.id));
    });
  }
  return created;
}

/** Primer vencimiento por defecto de una compra en cuotas: el mes que viene, mismo día. */
export function defaultFirstDue(today: string): string {
  return addMonths(today, 1);
}
