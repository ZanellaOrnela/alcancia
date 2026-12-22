import { ActionForm, Submit } from "@/components/forms";
import { AccountSelect, CategorySelect, CurrencySelect } from "@/components/selects";
import { Empty, Money, PageHeader, Section } from "@/components/ui";
import { shortDate } from "@/lib/dates";
import { monthlyEquivalent } from "@/lib/domain/recurrence";
import { listAccounts, listCategories } from "@/lib/repo/catalog";
import { listRecurringRules } from "@/lib/repo/plans";
import { appContext } from "@/lib/server";
import { addRule, dismissCandidate, removeRule, scheduleCandidate, toggleRule } from "../actions";
import { subscriptionCandidates } from "@/lib/repo/insights";

const FREQ = { semanal: "por semana", mensual: "por mes", anual: "por año" } as const;

export default async function Fijos() {
  const { db, today } = await appContext();
  const [rules, accounts, categories, candidates] = await Promise.all([listRecurringRules(db), listAccounts(db), listCategories(db), subscriptionCandidates(db, today)]);
  const monthly = (kind: "gasto" | "ingreso") =>
    rules
      .filter((r) => r.rule.active && r.rule.kind === kind && r.rule.currency === "ARS")
      .reduce((a, r) => a + monthlyEquivalent(r.rule.amountCents, r.rule.frequency), 0);
  const gastos = rules.filter((r) => r.rule.kind === "gasto");
  const ingresos = rules.filter((r) => r.rule.kind === "ingreso");

  const list = (items: typeof rules) => (
    <ul className="divide-y divide-linea">
      {items.map(({ rule, categoryName }) => (
        <li key={rule.id} className={`group grid grid-cols-[1fr_auto] gap-x-6 gap-y-1 py-4 ${rule.active ? "" : "text-gris"}`}>
          <p className="text-lg">{rule.description}</p>
          <Money cents={rule.amountCents} currency={rule.currency} className="text-right text-lg" />
          <p className="text-sm text-tinta-2">
            {FREQ[rule.frequency]} · {categoryName ?? "sin categoría"} · {rule.active ? `próximo ${shortDate(rule.nextRunOn)}` : "en pausa"}
            {rule.endOn && ` · hasta ${shortDate(rule.endOn)}`}
          </p>
          <div className="flex justify-end gap-4 text-sm opacity-60 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
            <form action={toggleRule}>
              <input type="hidden" name="id" value={rule.id} />
              <input type="hidden" name="active" value={String(!rule.active)} />
              <button className="enlace text-tinta-2">{rule.active ? "pausar" : "reanudar"}</button>
            </form>
            <form action={removeRule}>
              <input type="hidden" name="id" value={rule.id} />
              <button className="borrar">borrar</button>
            </form>
          </div>
        </li>
      ))}
    </ul>
  );

  return (
    <div className="entrar">
      <PageHeader title="Fijos" kicker="Se anotan solos cuando vencen">
        <dl className="flex gap-10 text-right">
          <div>
            <dt className="rotulo">Gastos por mes</dt>
            <dd className="display mt-1 text-3xl"><Money cents={monthly("gasto")} /></dd>
          </div>
          <div>
            <dt className="rotulo">Ingresos por mes</dt>
            <dd className="display mt-1 text-3xl text-menta-honda"><Money cents={monthly("ingreso")} /></dd>
          </div>
        </dl>
      </PageHeader>

      <div className="grid gap-4 md:gap-5 lg:grid-cols-[1fr_22rem]">
        <div className="space-y-4 md:space-y-5">
          {candidates.length > 0 && (
            <Section title="¿Los agendo como fijos?">
              <p className="mb-2 text-sm text-gris">Estos gastos se repiten todos los meses con montos parecidos y no están agendados.</p>
              <ul className="divide-y divide-linea">
                {candidates.map((c) => (
                  <li key={c.key} className="flex flex-wrap items-center gap-3 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{c.description}</p>
                      <p className="text-xs text-gris">Salió en {c.months.length} de los últimos 4 meses, cerca del día {c.day}</p>
                    </div>
                    <Money cents={c.amountCents} currency={c.currency} className="font-semibold" />
                    <form action={scheduleCandidate}>
                      <input type="hidden" name="description" value={c.description} />
                      <input type="hidden" name="amount" value={c.amountCents} />
                      <input type="hidden" name="currency" value={c.currency} />
                      <input type="hidden" name="lastOn" value={c.lastOn} />
                      <input type="hidden" name="accountId" value={c.accountId ?? ""} />
                      <input type="hidden" name="categoryId" value={c.categoryId ?? ""} />
                      <button className="boton py-1.5 text-sm">Agendar</button>
                    </form>
                    <form action={dismissCandidate}>
                      <input type="hidden" name="key" value={c.key} />
                      <button className="enlace text-sm text-gris">No es fijo</button>
                    </form>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          <Section title="Gastos">
            {gastos.length === 0 ? <Empty>Nada agendado. Probá con el alquiler o una suscripción, o escribile al chat “netflix 9500 todos los meses”.</Empty> : list(gastos)}
          </Section>
          {ingresos.length > 0 && <Section title="Ingresos">{list(ingresos)}</Section>}
        </div>

        <aside className="lg:sticky lg:top-8 lg:self-start">
          <div className="hoja p-6">
            <h2 className="display text-xl">Agendar</h2>
            <ActionForm action={addRule} className="mt-5 grid gap-4">
              <div>
                <label className="etiqueta" htmlFor="description">Qué es</label>
                <input id="description" name="description" className="campo" required maxLength={200} placeholder="Alquiler" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="etiqueta" htmlFor="amount">Monto</label>
                  <input id="amount" name="amount" className="campo num" inputMode="decimal" required placeholder="350.000" />
                </div>
                <div>
                  <label className="etiqueta" htmlFor="kind">Tipo</label>
                  <select id="kind" name="kind" className="campo" defaultValue="gasto">
                    <option value="gasto">Gasto</option>
                    <option value="ingreso">Ingreso</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="etiqueta" htmlFor="frequency">Cada cuánto</label>
                <select id="frequency" name="frequency" className="campo" defaultValue="mensual">
                  <option value="mensual">Todos los meses</option>
                  <option value="semanal">Todas las semanas</option>
                  <option value="anual">Una vez por año</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="etiqueta" htmlFor="startOn">Desde</label>
                  <input id="startOn" name="startOn" type="date" className="campo" defaultValue={today} required />
                </div>
                <div>
                  <label className="etiqueta" htmlFor="endOn">Hasta</label>
                  <input id="endOn" name="endOn" type="date" className="campo" />
                </div>
              </div>
              <CurrencySelect />
              <CategorySelect categories={categories} />
              <AccountSelect accounts={accounts} />
              <Submit className="boton w-full">Agendar</Submit>
            </ActionForm>
          </div>
        </aside>
      </div>
    </div>
  );
}
