import { ActionForm, Submit } from "@/components/forms";
import { Bar, levelColor, Money, MonthNav, PageHeader } from "@/components/ui";
import { monthOf } from "@/lib/dates";
import { monthParam, type SearchParams } from "@/lib/params";
import { budgetStatuses } from "@/lib/repo/budgets";
import { listCategories } from "@/lib/repo/catalog";
import { categoryTotals } from "@/lib/repo/transactions";
import { appContext } from "@/lib/server";
import { saveBudget } from "../actions";

export default async function Presupuestos({ searchParams }: { searchParams: SearchParams }) {
  const { db, today } = await appContext();
  const month = await monthParam(searchParams, today);
  const [cats, statuses, totals] = await Promise.all([listCategories(db, "gasto"), budgetStatuses(db, month), categoryTotals(db, month)]);
  const byCat = new Map(statuses.map((s) => [s.categoryId, s]));
  const totalBudget = statuses.reduce((a, s) => a + s.budgetCents, 0);
  const totalSpent = statuses.reduce((a, s) => a + s.spentCents, 0);

  return (
    <>
      <PageHeader title="Presupuestos" subtitle="Un tope por mes para cada categoría. Te aviso al 80% y al 100%.">
        <MonthNav month={month} basePath="/presupuestos" current={monthOf(today)} />
      </PageHeader>
      {totalBudget > 0 && (
        <section className="card mb-6">
          <div className="flex justify-between text-sm">
            <span>Total presupuestado</span>
            <span><Money cents={totalSpent} /> de <Money cents={totalBudget} /></span>
          </div>
          <div className="mt-2"><Bar ratio={totalSpent / totalBudget} color={levelColor(totalSpent >= totalBudget ? "excedido" : totalSpent >= totalBudget * 0.8 ? "atencion" : "ok")} /></div>
        </section>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        {cats.map((c) => {
          const s = byCat.get(c.id);
          const spent = s?.spentCents ?? totals.find((t) => t.categoryId === c.id)?.totalCents ?? 0;
          return (
            <div key={c.id} className="card">
              <div className="flex items-center justify-between">
                <p className="font-semibold">{c.emoji} {c.name}</p>
                <p className="text-sm text-gris">gastado <Money cents={spent} /></p>
              </div>
              {s && <div className="mt-2"><Bar ratio={s.ratio} color={levelColor(s.level)} /></div>}
              <ActionForm action={saveBudget} className="mt-3 flex gap-2" resetOnSuccess={false}>
                <input type="hidden" name="categoryId" value={c.id} />
                <input name="amount" className="input" inputMode="decimal" placeholder="Sin tope" defaultValue={s ? String(s.budgetCents / 100) : ""} aria-label={`Presupuesto de ${c.name}`} />
                <Submit className="btn btn-ghost">Guardar</Submit>
              </ActionForm>
            </div>
          );
        })}
      </div>
    </>
  );
}
