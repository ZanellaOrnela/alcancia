import { asc, eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { budgets, categories } from "../db/schema";
import { budgetLevel, type BudgetLevel } from "../domain/budgets";
import { categoryTotals } from "./transactions";

export async function setBudget(db: Db, categoryId: number, amountCents: number | null): Promise<void> {
  if (amountCents === null || amountCents <= 0) {
    await db.delete(budgets).where(eq(budgets.categoryId, categoryId));
    return;
  }
  await db
    .insert(budgets)
    .values({ categoryId, amountCents, currency: "ARS" })
    .onConflictDoUpdate({ target: budgets.categoryId, set: { amountCents } });
}

export async function getBudget(db: Db, categoryId: number): Promise<number | null> {
  const [row] = await db.select().from(budgets).where(eq(budgets.categoryId, categoryId));
  return row ? row.amountCents : null;
}

export type BudgetStatus = {
  categoryId: number;
  name: string;
  emoji: string;
  budgetCents: number;
  spentCents: number;
  remainingCents: number;
  ratio: number;
  level: BudgetLevel;
};

export async function budgetStatuses(db: Db, month: string): Promise<BudgetStatus[]> {
  const list = await db
    .select({ b: budgets, name: categories.name, emoji: categories.emoji })
    .from(budgets)
    .innerJoin(categories, eq(categories.id, budgets.categoryId))
    .orderBy(asc(categories.name));
  const totals = await categoryTotals(db, month, "gasto", "ARS");
  return list.map(({ b, name, emoji }) => {
    const spent = totals.find((t) => t.categoryId === b.categoryId)?.totalCents ?? 0;
    const { level, ratio } = budgetLevel(spent, b.amountCents);
    return { categoryId: b.categoryId, name, emoji, budgetCents: b.amountCents, spentCents: spent, remainingCents: b.amountCents - spent, ratio, level };
  });
}
