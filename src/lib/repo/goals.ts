import { and, asc, eq, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { goalContributions, goals, type Goal } from "../db/schema";
import { isValidDate } from "../dates";
import { goalProgress, type GoalProgress } from "../domain/goals";
import type { Currency } from "../money";
import { containsWord, normalize } from "../text";

export async function createGoal(db: Db, input: { name: string; targetCents: number; currency?: Currency; targetDate?: string | null }): Promise<Goal> {
  const name = input.name.trim().slice(0, 60);
  if (!name) throw new Error("Poné un nombre para la meta");
  if (!Number.isInteger(input.targetCents) || input.targetCents <= 0) throw new Error("El objetivo tiene que ser mayor a cero");
  if (input.targetDate && !isValidDate(input.targetDate)) throw new Error("Fecha inválida");
  const [row] = await db
    .insert(goals)
    .values({ name, targetCents: input.targetCents, currency: input.currency ?? "ARS", targetDate: input.targetDate ?? null })
    .onConflictDoNothing()
    .returning();
  if (!row) throw new Error(`Ya tenés una meta llamada ${name}`);
  return row;
}

export async function updateGoal(db: Db, id: number, input: { targetCents: number; targetDate: string | null }): Promise<void> {
  if (!Number.isInteger(input.targetCents) || input.targetCents <= 0) throw new Error("El objetivo tiene que ser mayor a cero");
  if (input.targetDate && !isValidDate(input.targetDate)) throw new Error("Fecha inválida");
  await db.update(goals).set({ targetCents: input.targetCents, targetDate: input.targetDate }).where(eq(goals.id, id));
}

export async function archiveGoal(db: Db, id: number): Promise<void> {
  await db.update(goals).set({ archived: true }).where(eq(goals.id, id));
}

export async function addContribution(db: Db, input: { goalId: number; amountCents: number; occurredOn: string; note?: string }): Promise<void> {
  if (!Number.isInteger(input.amountCents) || input.amountCents === 0) throw new Error("El monto no puede ser cero");
  if (!isValidDate(input.occurredOn)) throw new Error("Fecha inválida");
  await db.insert(goalContributions).values({ ...input, note: (input.note ?? "").slice(0, 200) });
}

export type GoalWithProgress = Goal & GoalProgress;

export async function listGoals(db: Db, today: string): Promise<GoalWithProgress[]> {
  const list = await db.select().from(goals).where(eq(goals.archived, false)).orderBy(asc(goals.createdAt), asc(goals.id));
  const sums = await db
    .select({ goalId: goalContributions.goalId, total: sql<number>`coalesce(sum(${goalContributions.amountCents}), 0)::bigint` })
    .from(goalContributions)
    .groupBy(goalContributions.goalId);
  return list.map((g) => {
    const saved = Number(sums.find((s) => s.goalId === g.id)?.total ?? 0);
    return { ...g, ...goalProgress(g.targetCents, saved, g.targetDate, today) };
  });
}

export function matchGoal(list: Goal[], text: string): Goal | null {
  const t = normalize(text).replace(/^(la|el|los|las|mi|mis)\s+/, "");
  const exact = list.find((g) => normalize(g.name) === t);
  if (exact) return exact;
  let best: { g: Goal; len: number } | null = null;
  for (const g of list) {
    const n = normalize(g.name);
    if ((containsWord(t, n) || containsWord(n, t)) && (!best || n.length > best.len)) best = { g, len: n.length };
  }
  return best?.g ?? null;
}

export async function goalContributionsOf(db: Db, goalId: number) {
  return db
    .select()
    .from(goalContributions)
    .where(and(eq(goalContributions.goalId, goalId)))
    .orderBy(asc(goalContributions.occurredOn));
}
