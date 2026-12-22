import { ActionForm, Submit } from "@/components/forms";
import { AccountSelect, CategorySelect, CurrencySelect } from "@/components/selects";
import { Bar, Empty, Money, PageHeader } from "@/components/ui";
import { monthName, monthOf, shortDate } from "@/lib/dates";
import { listAccounts, listCategories } from "@/lib/repo/catalog";
import { installmentsByMonth, listPlans } from "@/lib/repo/plans";
import { appContext } from "@/lib/server";
import { addPlan, removePlan } from "../actions";

export default async function Cuotas() {
  const { db, today } = await appContext();
  const [plans, accounts, categories, byMonth] = await Promise.all([
    listPlans(db, today),
    listAccounts(db),
    listCategories(db, "gasto"),
    installmentsByMonth(db, monthOf(today), 12),
  ]);
  const active = plans.filter((p) => p.remainingCount > 0);
  const done = plans.filter((p) => p.remainingCount === 0);
  const debt = active.filter((p) => p.currency === "ARS").reduce((a, p) => a + p.remainingCents, 0);
  const max = Math.max(1, ...byMonth.map((m) => m.totalCents));

  return (
    <>
      <PageHeader title="Cuotas" subtitle={`Te quedan ${active.length} compras en cuotas.`}>
        <div className="text-right">
          <p className="text-sm text-gris">Falta pagar</p>
          <p className="font-display text-2xl font-bold"><Money cents={debt} /></p>
        </div>
      </PageHeader>

      <div className="grid gap-6 lg:grid-cols-5">
        <section className="card lg:col-span-3">
          <h2 className="text-lg font-bold">En curso</h2>
          {active.length === 0 ? (
            <div className="mt-3"><Empty>No tenés cuotas pendientes 🎉</Empty></div>
          ) : (
            <ul className="mt-3 space-y-4">
              {active.map((p) => (
                <li key={p.id}>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-semibold">{p.categoryEmoji} {p.description}</p>
                      <p className="text-xs text-gris">
                        {p.paidCount} de {p.installmentsCount} pagadas · <Money cents={p.installmentCents} currency={p.currency} /> por mes
                        {p.provider && ` · ${p.provider}`} · próxima {p.nextDueOn ? shortDate(p.nextDueOn) : "—"} · termina {monthName(monthOf(p.finishesOn))}
                      </p>
                    </div>
                    <div className="shrink-0 whitespace-nowrap text-right text-sm">
                      <Money cents={p.remainingCents} currency={p.currency} />
                      <p className="text-xs text-gris">de <Money cents={p.totalCents} currency={p.currency} /></p>
                    </div>
                  </div>
                  <div className="mt-2"><Bar ratio={p.paidCount / p.installmentsCount} color="var(--color-ciruela)" /></div>
                  <form action={removePlan} className="mt-1 text-right">
                    <input type="hidden" name="id" value={p.id} />
                    <button className="btn-danger text-xs">borrar compra</button>
                  </form>
                </li>
              ))}
            </ul>
          )}
          {done.length > 0 && (
            <details className="mt-4 text-sm">
              <summary className="cursor-pointer text-gris">Terminadas ({done.length})</summary>
              <ul className="mt-2 space-y-1">
                {done.map((p) => (
                  <li key={p.id} className="flex justify-between"><span>{p.description}</span><Money cents={p.totalCents} currency={p.currency} /></li>
                ))}
              </ul>
            </details>
          )}
        </section>

        <section className="card lg:col-span-2">
          <h2 className="text-lg font-bold">Próximos 12 meses</h2>
          <ul className="mt-3 space-y-2">
            {byMonth.map((m) => (
              <li key={m.month} className="grid grid-cols-[5.5rem_1fr_6.5rem] items-center gap-2 text-sm">
                <span className="capitalize">{monthName(m.month).slice(0, 3)} {m.month.slice(2, 4)}</span>
                <Bar ratio={m.totalCents / max} color="var(--color-ciruela)" />
                <span className="text-right"><Money cents={m.totalCents} /></span>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section className="mt-6 card">
        <h2 className="text-lg font-bold">Nueva compra en cuotas</h2>
        <ActionForm action={addPlan} className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="sm:col-span-2">
            <label className="label" htmlFor="description">Qué compraste</label>
            <input id="description" name="description" className="input" required maxLength={200} placeholder="Zapatillas" />
          </div>
          <div>
            <label className="label" htmlFor="amount">Monto</label>
            <input id="amount" name="amount" className="input" inputMode="decimal" required placeholder="120.000" />
          </div>
          <div>
            <label className="label" htmlFor="mode">Ese monto es</label>
            <select id="mode" name="mode" className="input" defaultValue="total">
              <option value="total">El total</option>
              <option value="cuota">El valor de cada cuota</option>
            </select>
          </div>
          <div>
            <label className="label" htmlFor="count">Cuotas</label>
            <input id="count" name="count" type="number" min={2} max={72} defaultValue={3} className="input" required />
          </div>
          <div>
            <label className="label" htmlFor="firstDueOn">Primera cuota</label>
            <input id="firstDueOn" name="firstDueOn" type="date" defaultValue={today} className="input" required />
          </div>
          <div>
            <label className="label" htmlFor="provider">Con</label>
            <input id="provider" name="provider" className="input" list="providers" placeholder="GoCuotas, Visa…" maxLength={60} />
            <datalist id="providers">
              <option value="GoCuotas" />
              <option value="Mercado Pago" />
              <option value="Tarjeta de crédito" />
            </datalist>
          </div>
          <CurrencySelect />
          <CategorySelect categories={categories} kinds={["gasto"]} />
          <AccountSelect accounts={accounts} />
          <div className="flex items-end"><Submit>Guardar</Submit></div>
        </ActionForm>
      </section>
    </>
  );
}
