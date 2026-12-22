export type BudgetLevel = "ok" | "atencion" | "excedido";

export function budgetLevel(spentCents: number, budgetCents: number): { level: BudgetLevel; ratio: number } {
  const ratio = budgetCents > 0 ? spentCents / budgetCents : 0;
  const level: BudgetLevel = ratio >= 1 ? "excedido" : ratio >= 0.8 ? "atencion" : "ok";
  return { level, ratio };
}

/** Avisa solo cuando un gasto hace cruzar el 80% o el 100%. */
export function crossedThreshold(beforeCents: number, afterCents: number, budgetCents: number): BudgetLevel | null {
  const before = budgetLevel(beforeCents, budgetCents).level;
  const after = budgetLevel(afterCents, budgetCents).level;
  if (before === after) return null;
  return after === "ok" ? null : after;
}
