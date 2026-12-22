import { ActionForm, Submit } from "@/components/forms";
import { Bar, levelColor, Money, MonthNav, PageHeader } from "@/components/ui";
import { monthOf } from "@/lib/dates";
import { monthParam, type SearchParams } from "@/lib/params";
import { budgetStatuses } from "@/lib/repo/budgets";
import { listCategories } from "@/lib/repo/catalog";
import { categoryTotals } from "@/lib/repo/transactions";
import { appContext } from "@/lib/server";
import { saveBudget } from "../actions";

const NOTE = { ok: "", atencion: "cerca del tope", excedido: "pasado" } as const;

export default async function Presupuestos({ searchParams }: { searchParams: SearchParams }) {
  const { db, today } = await appContext();
  const month = await monthParam(searchParams, today);
  const [cats, statuses, totals] = await Promise.all([listCategories(db, "gasto"), budgetStatuses(db, month), categoryTotals(db, month)]);
  const byCat = new Map(statuses.map((s) => [s.categoryId, s]));
  const totalBudget = statuses.reduce((a, s) => a + s.budgetCents, 0);
  const totalSpent = statuses.reduce((a, s) => a + s.spentCents, 0);
  // Primero las que tienen tope, después las que gastaron algo, después el resto
  const sorted = [...cats].sort((a, b) => {
    const sa = byCat.has(a.id) ? 2 : totals.some((t) => t.categoryId === a.id) ? 1 : 0;
    const sb = byCat.has(b.id) ? 2 : totals.some((t) => t.categoryId === b.id) ? 1 : 0;
    return sb - sa || a.name.localeCompare(b.name);
  });

  return (
    <div className="entrar">
      <PageHeader title="Presupuestos" kicker="Un tope por mes. Te aviso al 80% y al 100%.">
        <MonthNav month={month} basePath="/presupuestos" current={monthOf(today)} />
      </PageHeader>

      {totalBudget > 0 && (
        <section className="hoja mb-4 p-5 md:p-6">
          <p className="text-tinta-2">
            Llevás <Money cents={totalSpent} className="font-semibold text-tinta" /> de <Money cents={totalBudget} className="font-semibold text-tinta" /> en las categorías con tope.
          </p>
          <div className="mt-3">
            <Bar ratio={totalSpent / totalBudget} color={levelColor(totalSpent >= totalBudget ? "excedido" : totalSpent >= totalBudget * 0.8 ? "atencion" : "ok")} />
          </div>
        </section>
      )}

      <ul className="hoja divide-y divide-linea px-5 md:px-6">
        {sorted.map((c) => {
          const s = byCat.get(c.id);
          const spent = s?.spentCents ?? totals.find((t) => t.categoryId === c.id)?.totalCents ?? 0;
          return (
            <li key={c.id} className="grid items-center gap-x-8 gap-y-3 py-5 md:grid-cols-[14rem_1fr_17rem]">
              <div>
                <p className="text-lg">{c.name}</p>
                <p className="text-sm text-tinta-2">
                  <Money cents={spent} /> gastado{s && NOTE[s.level] && <span className={s.level === "excedido" ? "text-coral-hondo" : "text-[#9a5b1f]"}> · {NOTE[s.level]}</span>}
                </p>
              </div>
              <div>{s ? <Bar ratio={s.ratio} color={levelColor(s.level)} /> : <span className="text-sm text-gris">sin tope</span>}</div>
              <ActionForm action={saveBudget} className="flex gap-2" resetOnSuccess={false}>
                <input type="hidden" name="categoryId" value={c.id} />
                <input
                  name="amount"
                  className="campo num"
                  inputMode="decimal"
                  placeholder="Tope mensual"
                  defaultValue={s ? String(s.budgetCents / 100) : ""}
                  aria-label={`Presupuesto de ${c.name}`}
                />
                <Submit className="boton-sec">Guardar</Submit>
              </ActionForm>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
