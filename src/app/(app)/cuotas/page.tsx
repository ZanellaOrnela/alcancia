import { ActionForm, Submit } from "@/components/forms";
import { AccountSelect, CategorySelect, CurrencySelect } from "@/components/selects";
import { Empty, Money, PageHeader, Section } from "@/components/ui";
import { monthName, monthOf, shiftMonth, shortDate } from "@/lib/dates";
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
  const lastDue = active.map((p) => p.finishesOn).sort().at(-1);
  const freeFrom = lastDue ? shiftMonth(monthOf(lastDue), 1) : null;

  return (
    <div className="entrar">
      <PageHeader title="Cuotas" kicker={active.length === 1 ? "Una compra en curso" : `${active.length} compras en curso`}>
        <div className="text-right">
          <p className="rotulo">Te falta pagar</p>
          <p className="display mt-1 text-4xl"><Money cents={debt} /></p>
        </div>
      </PageHeader>

      <div className="grid gap-4 md:gap-5 lg:grid-cols-12">
        <Section title="En curso" className="lg:col-span-7">
          {active.length === 0 ? (
            <Empty>No tenés cuotas pendientes.</Empty>
          ) : (
            <ul className="divide-y divide-linea">
              {active.map((p) => (
                <li key={p.id} className="group py-5 first:pt-1">
                  <div className="flex items-start justify-between gap-6">
                    <div className="min-w-0">
                      <p className="text-lg">{p.description}</p>
                      <p className="mt-1 text-sm text-tinta-2">
                        <Money cents={p.installmentCents} currency={p.currency} /> por mes
                        {p.provider && <> con {p.provider}</>} · la próxima es el {p.nextDueOn ? shortDate(p.nextDueOn) : "—"}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <Money cents={p.remainingCents} currency={p.currency} className="text-lg" />
                      <p className="text-xs text-gris">de <Money cents={p.totalCents} currency={p.currency} /></p>
                    </div>
                  </div>
                  {/* Una marca por cuota: llenas las pagadas */}
                  <div className="mt-3 flex flex-wrap gap-[3px]" aria-label={`${p.paidCount} de ${p.installmentsCount} cuotas pagadas`}>
                    {Array.from({ length: p.installmentsCount }, (_, i) => (
                      <span key={i} className={`h-1.5 w-5 rounded-full ${i < p.paidCount ? "bg-acento" : "bg-hueso"}`} />
                    ))}
                  </div>
                  <div className="mt-2 flex justify-between text-xs text-gris">
                    <span>{p.paidCount} de {p.installmentsCount} · termina en {monthName(monthOf(p.finishesOn))}</span>
                    <form action={removePlan} className="opacity-60 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                      <input type="hidden" name="id" value={p.id} />
                      <button className="borrar">borrar compra</button>
                    </form>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {done.length > 0 && (
            <details className="mt-6 text-sm">
              <summary className="cursor-pointer text-gris hover:text-tinta">Terminadas ({done.length})</summary>
              <ul className="mt-3 divide-y divide-linea">
                {done.map((p) => (
                  <li key={p.id} className="flex justify-between py-2"><span>{p.description}</span><Money cents={p.totalCents} currency={p.currency} /></li>
                ))}
              </ul>
            </details>
          )}
        </Section>

        <Section title="Mes a mes" className="lg:col-span-5" aside={freeFrom ? <span className="text-gris">sin cuotas desde {monthName(freeFrom)}</span> : undefined}>
          <ul className="space-y-2.5">
            {byMonth.map((m, i) => (
              <li key={m.month} className="grid grid-cols-[4.5rem_1fr_6.5rem] items-center gap-3 text-sm">
                <span className={`first-letter:uppercase ${i === 0 ? "font-semibold" : "text-tinta-2"}`}>{monthName(m.month).slice(0, 3)} {m.month.slice(2, 4)}</span>
                <span className="barra"><span style={{ width: `${(m.totalCents / max) * 100}%`, background: i === 0 ? "var(--color-coral)" : "var(--color-tinta-2)" }} /></span>
                <Money cents={m.totalCents} className={`text-right ${m.totalCents === 0 ? "text-gris" : ""}`} />
              </li>
            ))}
          </ul>
        </Section>

        <section className="hoja p-6 md:p-8 lg:col-span-12">
          <h2 className="display text-xl">Nueva compra en cuotas</h2>
          <p className="mt-1 text-sm text-gris">También podés escribir en el chat “zapatillas 120000 en 6 cuotas con gocuotas”.</p>
          <ActionForm action={addPlan} className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="sm:col-span-2">
              <label className="etiqueta" htmlFor="description">Qué compraste</label>
              <input id="description" name="description" className="campo" required maxLength={200} placeholder="Zapatillas" />
            </div>
            <div>
              <label className="etiqueta" htmlFor="amount">Monto</label>
              <input id="amount" name="amount" className="campo num" inputMode="decimal" required placeholder="120.000" />
            </div>
            <div>
              <label className="etiqueta" htmlFor="mode">Ese monto es</label>
              <select id="mode" name="mode" className="campo" defaultValue="total">
                <option value="total">El total</option>
                <option value="cuota">Lo de cada cuota</option>
              </select>
            </div>
            <div>
              <label className="etiqueta" htmlFor="count">Cuotas</label>
              <input id="count" name="count" type="number" min={2} max={72} defaultValue={3} className="campo num" required />
            </div>
            <div>
              <label className="etiqueta" htmlFor="firstDueOn">Primera cuota</label>
              <input id="firstDueOn" name="firstDueOn" type="date" defaultValue={today} className="campo" required />
            </div>
            <div>
              <label className="etiqueta" htmlFor="provider">Con</label>
              <input id="provider" name="provider" className="campo" list="providers" placeholder="GoCuotas, Visa…" maxLength={60} />
              <datalist id="providers">
                <option value="GoCuotas" />
                <option value="Mercado Pago" />
                <option value="Tarjeta de crédito" />
              </datalist>
            </div>
            <CurrencySelect />
            <CategorySelect categories={categories} kinds={["gasto"]} />
            <AccountSelect accounts={accounts} />
            <div className="flex items-end lg:col-span-2"><Submit>Guardar compra</Submit></div>
          </ActionForm>
        </section>
      </div>
    </div>
  );
}
