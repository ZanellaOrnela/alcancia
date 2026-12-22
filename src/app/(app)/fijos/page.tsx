import { ActionForm, Submit } from "@/components/forms";
import { AccountSelect, CategorySelect, CurrencySelect } from "@/components/selects";
import { Empty, Money, PageHeader } from "@/components/ui";
import { shortDate } from "@/lib/dates";
import { monthlyEquivalent } from "@/lib/domain/recurrence";
import { listAccounts, listCategories } from "@/lib/repo/catalog";
import { listRecurringRules } from "@/lib/repo/plans";
import { appContext } from "@/lib/server";
import { addRule, removeRule, toggleRule } from "../actions";

const FREQ = { semanal: "por semana", mensual: "por mes", anual: "por año" } as const;

export default async function Fijos() {
  const { db, today } = await appContext();
  const [rules, accounts, categories] = await Promise.all([listRecurringRules(db), listAccounts(db), listCategories(db)]);
  const monthly = (kind: "gasto" | "ingreso") =>
    rules
      .filter((r) => r.rule.active && r.rule.kind === kind && r.rule.currency === "ARS")
      .reduce((a, r) => a + monthlyEquivalent(r.rule.amountCents, r.rule.frequency), 0);

  return (
    <>
      <PageHeader title="Gastos e ingresos fijos" subtitle="Se cargan solos cada vez que vencen.">
        <div className="text-right text-sm">
          <p>Fijos por mes: <Money cents={monthly("gasto")} className="font-semibold text-terracota" /></p>
          <p>Ingresos fijos: <Money cents={monthly("ingreso")} className="font-semibold text-oliva" /></p>
        </div>
      </PageHeader>

      <section className="card">
        {rules.length === 0 ? (
          <Empty>Agendá el alquiler, Netflix o el gym. También podés escribir en el chat “netflix 9500 todos los meses”.</Empty>
        ) : (
          <ul className="divide-y divide-borde">
            {rules.map(({ rule, categoryEmoji, categoryName }) => (
              <li key={rule.id} className={`flex flex-wrap items-center justify-between gap-3 py-3 ${rule.active ? "" : "opacity-50"}`}>
                <div>
                  <p className="font-semibold">{categoryEmoji} {rule.description}</p>
                  <p className="text-xs text-gris">
                    {categoryName} · {FREQ[rule.frequency]} · {rule.active ? `próximo ${shortDate(rule.nextRunOn)}` : "pausado"}
                    {rule.endOn && ` · hasta ${shortDate(rule.endOn)}`}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <Money cents={rule.amountCents} currency={rule.currency} className={rule.kind === "ingreso" ? "text-oliva" : ""} />
                  <form action={toggleRule}>
                    <input type="hidden" name="id" value={rule.id} />
                    <input type="hidden" name="active" value={String(!rule.active)} />
                    <button className="btn btn-ghost px-3 py-1 text-xs">{rule.active ? "pausar" : "reanudar"}</button>
                  </form>
                  <form action={removeRule}>
                    <input type="hidden" name="id" value={rule.id} />
                    <button className="btn-danger text-xs">borrar</button>
                  </form>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mt-6 card">
        <h2 className="text-lg font-bold">Agendar un fijo</h2>
        <ActionForm action={addRule} className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="sm:col-span-2">
            <label className="label" htmlFor="description">Descripción</label>
            <input id="description" name="description" className="input" required maxLength={200} placeholder="Alquiler" />
          </div>
          <div>
            <label className="label" htmlFor="kind">Tipo</label>
            <select id="kind" name="kind" className="input" defaultValue="gasto">
              <option value="gasto">Gasto</option>
              <option value="ingreso">Ingreso</option>
            </select>
          </div>
          <div>
            <label className="label" htmlFor="amount">Monto</label>
            <input id="amount" name="amount" className="input" inputMode="decimal" required placeholder="350.000" />
          </div>
          <div>
            <label className="label" htmlFor="frequency">Cada cuánto</label>
            <select id="frequency" name="frequency" className="input" defaultValue="mensual">
              <option value="mensual">Todos los meses</option>
              <option value="semanal">Todas las semanas</option>
              <option value="anual">Todos los años</option>
            </select>
          </div>
          <div>
            <label className="label" htmlFor="startOn">Desde</label>
            <input id="startOn" name="startOn" type="date" className="input" defaultValue={today} required />
          </div>
          <div>
            <label className="label" htmlFor="endOn">Hasta (opcional)</label>
            <input id="endOn" name="endOn" type="date" className="input" />
          </div>
          <CurrencySelect />
          <CategorySelect categories={categories} />
          <AccountSelect accounts={accounts} />
          <div className="flex items-end"><Submit>Agendar</Submit></div>
        </ActionForm>
      </section>
    </>
  );
}
