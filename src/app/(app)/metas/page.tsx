import { ActionForm, Submit } from "@/components/forms";
import { CurrencySelect } from "@/components/selects";
import { Bar, Empty, Money, PageHeader, Section } from "@/components/ui";
import { shortDate } from "@/lib/dates";
import { formatMoney, type Currency } from "@/lib/money";
import { listGoals } from "@/lib/repo/goals";
import { appContext } from "@/lib/server";
import { addGoal, contributeGoal, editGoal, removeGoal } from "../actions";

export default async function Metas() {
  const { db, today } = await appContext();
  const goals = await listGoals(db, today);

  return (
    <div className="entrar">
      <PageHeader title="Metas" />
      <div className="grid gap-4 md:gap-5 lg:grid-cols-12 lg:items-start">
        <div className="space-y-4 md:space-y-5 lg:col-span-8">
          {goals.length === 0 ? (
            <section className="hoja p-6">
              <Empty>
                Ponele nombre a lo que querés juntar y cuánto. Si le das una fecha, te digo cuánto apartar por mes. También podés escribir en el chat “meta viaje 2 palos para julio” y después “aparté 50k para el viaje”.
              </Empty>
            </section>
          ) : (
            goals.map((g) => (
              <section key={g.id} className="hoja p-5 md:p-6">
                <div className="flex flex-wrap items-baseline justify-between gap-3">
                  <h2 className="display text-xl">{g.name}</h2>
                  <p className="text-sm text-gris">
                    {g.targetDate ? `para el ${shortDate(g.targetDate)}/${g.targetDate.slice(2, 4)}` : "sin fecha"}
                  </p>
                </div>
                <p className="mt-3 text-2xl font-semibold">
                  <Money cents={g.savedCents} currency={g.currency} />
                  <span className="text-base font-normal text-gris"> de <Money cents={g.targetCents} currency={g.currency} /></span>
                </p>
                <div className="mt-3"><Bar ratio={g.percent / 100} color="var(--accent)" /></div>
                <p className="mt-2 text-sm text-tinta-2">
                  {g.reached
                    ? "Llegaste a la meta."
                    : g.overdue
                      ? `La fecha ya pasó. Faltan ${fmt(g.remainingCents, g.currency)}.`
                      : g.perMonthCents
                        ? `Faltan ${fmt(g.remainingCents, g.currency)}: apartá ${fmt(g.perMonthCents, g.currency)} por mes${g.monthsLeft ? ` durante ${g.monthsLeft} ${g.monthsLeft === 1 ? "mes" : "meses"}` : ""}.`
                        : `Faltan ${fmt(g.remainingCents, g.currency)}.`}
                </p>

                <div className="mt-5 grid gap-4 border-t border-linea pt-5 xl:grid-cols-2">
                  <ActionForm action={contributeGoal} className="grid grid-cols-[1fr_auto] items-end gap-2">
                    <input type="hidden" name="goalId" value={g.id} />
                    <input type="hidden" name="occurredOn" value={today} />
                    <div>
                      <label className="etiqueta" htmlFor={`c-${g.id}`}>Aparté</label>
                      <input id={`c-${g.id}`} name="amount" className="campo num" inputMode="decimal" placeholder="20.000" required />
                    </div>
                    <div className="flex gap-1">
                      <button name="direction" value="in" className="boton">Sumar</button>
                      <button name="direction" value="out" className="boton-sec">Sacar</button>
                    </div>
                  </ActionForm>
                  <ActionForm action={editGoal} className="grid grid-cols-[minmax(7rem,1fr)_minmax(9rem,1fr)_auto] items-end gap-2" resetOnSuccess={false}>
                    <input type="hidden" name="goalId" value={g.id} />
                    <div>
                      <label className="etiqueta" htmlFor={`t-${g.id}`}>Objetivo</label>
                      <input id={`t-${g.id}`} name="amount" className="campo num" inputMode="decimal" defaultValue={new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 }).format(g.targetCents / 100)} required />
                    </div>
                    <div>
                      <label className="etiqueta" htmlFor={`d-${g.id}`}>Fecha</label>
                      <input id={`d-${g.id}`} name="targetDate" type="date" className="campo" defaultValue={g.targetDate ?? ""} />
                    </div>
                    <Submit className="boton-sec">Guardar</Submit>
                  </ActionForm>
                </div>
                <form action={removeGoal} className="mt-3 text-right">
                  <input type="hidden" name="id" value={g.id} />
                  <button className="borrar text-xs">archivar meta</button>
                </form>
              </section>
            ))
          )}
        </div>

        <aside className="lg:col-span-4">
          <Section title="Nueva meta">
            <ActionForm action={addGoal} className="grid gap-4">
              <div>
                <label className="etiqueta" htmlFor="g-name">Para qué</label>
                <input id="g-name" name="name" className="campo" maxLength={60} placeholder="Viaje, moto, fondo de emergencia" required />
              </div>
              <div className="grid grid-cols-[1fr_auto] gap-2">
                <div>
                  <label className="etiqueta" htmlFor="g-amount">Cuánto</label>
                  <input id="g-amount" name="amount" className="campo num" inputMode="decimal" placeholder="2.000.000" required />
                </div>
                <CurrencySelect compact />
              </div>
              <div>
                <label className="etiqueta" htmlFor="g-date">Para cuándo (opcional)</label>
                <input id="g-date" name="targetDate" type="date" className="campo" min={today} />
              </div>
              <Submit className="boton w-full">Crear meta</Submit>
            </ActionForm>
          </Section>
        </aside>
      </div>
    </div>
  );
}

function fmt(cents: number, currency: string) {
  return formatMoney(cents, currency as Currency);
}
