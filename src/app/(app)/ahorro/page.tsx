import Link from "next/link";
import { Bar, Empty, Money, PageHeader, Section } from "@/components/ui";
import { monthName } from "@/lib/dates";
import { monthlyEquivalent } from "@/lib/domain/recurrence";
import { listGoals } from "@/lib/repo/goals";
import { savingsSuggestions, subscriptionCandidates } from "@/lib/repo/insights";
import { listRecurringRules } from "@/lib/repo/plans";
import { currentRate, refreshMep } from "@/lib/repo/rates";
import { appContext } from "@/lib/server";
import { budgetFromAverage, scheduleCandidate } from "../actions";

export default async function Ahorro() {
  const { db, today } = await appContext();
  const goalsRaw = await listGoals(db, today);
  if (goalsRaw.some((g) => g.currency === "USD")) await refreshMep(db, today);
  const [report, rules, candidates, rate] = await Promise.all([savingsSuggestions(db, today), listRecurringRules(db), subscriptionCandidates(db, today), currentRate(db)]);
  const fixed = rules
    .filter((r) => r.rule.active && r.rule.kind === "gasto" && r.rule.currency === "ARS")
    .map((r) => ({ id: r.rule.id, description: r.rule.description, monthly: monthlyEquivalent(r.rule.amountCents, r.rule.frequency) }))
    .sort((a, b) => b.monthly - a.monthly);
  const fixedTotal = fixed.reduce((a, f) => a + f.monthly, 0);
  const lastName = monthName(report.lastMonth).split(" ")[0];

  return (
    <div className="entrar space-y-4 md:space-y-5">
      <PageHeader title="Ahorro" />

      <section className="hero px-5 py-6 md:px-8 md:py-8">
        <p className="hero-muted text-sm font-medium">Te sobra por mes, en promedio</p>
        {report.capacityCents === null ? (
          <p className="mt-3 max-w-prose">Todavía no hay meses completos para comparar. Con un mes de movimientos ya te puedo sugerir.</p>
        ) : (
          <>
            <p className={`display mt-3 text-5xl leading-none md:text-6xl ${report.capacityCents < 0 ? "text-coral-hondo" : ""}`}>
              <Money cents={report.capacityCents} />
            </p>
            <p className="hero-muted mt-3 text-sm">Ingresos menos gastos de los últimos {report.monthsUsed} {report.monthsUsed === 1 ? "mes" : "meses"} completos.</p>
          </>
        )}
        {report.cutsTotalCents > 0 && (
          <div className="hero-panel mt-6 max-w-xl rounded-2xl px-4 py-3 text-sm">
            Si volvés a tu promedio en lo que subió en {lastName}, apartás <Money cents={report.cutsTotalCents} className="font-semibold" /> más por mes.
          </div>
        )}
      </section>

      <div className="grid gap-4 md:gap-5 lg:grid-cols-12 lg:items-start">
        <div className="space-y-4 md:space-y-5 lg:col-span-7">
          <Section title="Tus metas" aside={<Link className="enlace" href="/metas">Editar</Link>}>
            {report.goals.length === 0 ? (
              <Empty>Creá una meta en Metas o escribí en el chat “meta auto 15000 usd para diciembre 2027”, y te digo cuánto apartar y cuándo llegás.</Empty>
            ) : (
              <ul className="space-y-6">
                {report.goals.map((g) => {
                  const full = goalsRaw.find((x) => x.id === g.id)!;
                  return (
                    <li key={g.id}>
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <span className="text-lg font-medium">{g.name}</span>
                        <span className="text-sm">
                          <Money cents={full.savedCents} currency={full.currency} className="font-semibold" />
                          <span className="text-gris"> / <Money cents={full.targetCents} currency={full.currency} /></span>
                        </span>
                      </div>
                      <div className="mt-2"><Bar ratio={full.percent / 100} color="var(--accent)" /></div>
                      <ul className="mt-3 space-y-1 text-sm text-tinta-2">
                        <li>
                          Faltan <Money cents={g.remainingCents} currency={g.currency} className="text-tinta" />
                          {g.currency === "USD" && g.remainingArsCents !== null && (
                            <> (unos <Money cents={g.remainingArsCents} /> al dólar de <Money cents={rate!.buyCents} />)</>
                          )}
                          .
                        </li>
                        {g.neededPerMonthArsCents !== null && (
                          <li>
                            Para llegar a la fecha: <Money cents={g.neededPerMonthArsCents} className="text-tinta" /> por mes
                            {g.gapArsCents ? (
                              <>, te faltan <Money cents={g.gapArsCents} className="text-coral-hondo" /> por mes.</>
                            ) : (
                              <>, te alcanza con lo que te sobra.</>
                            )}
                          </li>
                        )}
                        {g.monthsAtCapacity !== null && (
                          <li>Si todo lo que te sobra va a esta meta, llegás en {g.monthsAtCapacity} {g.monthsAtCapacity === 1 ? "mes" : "meses"}.</li>
                        )}
                        {g.currency === "USD" && g.remainingArsCents === null && <li>Para pasarlo a pesos falta la cotización del dólar (Cuentas).</li>}
                      </ul>
                    </li>
                  );
                })}
              </ul>
            )}
            {report.goals.some((g) => g.currency === "USD") && (
              <p className="mt-5 text-xs text-gris">Las metas en dólares se calculan con el dólar de hoy: si sube, hay que apartar más pesos.</p>
            )}
          </Section>

          <Section title={`Dónde gastaste más en ${lastName}`}>
            {report.cuts.length === 0 ? (
              <Empty>Nada fuera de lo común: ninguna categoría pasó tu promedio de los tres meses anteriores por más de $ 5.000.</Empty>
            ) : (
              <ul className="divide-y divide-linea">
                {report.cuts.map((c) => (
                  <li key={c.categoryId ?? "x"} className="flex flex-wrap items-center gap-3 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{c.name}</p>
                      <p className="text-sm text-gris">
                        <Money cents={c.lastCents} /> contra tu promedio de <Money cents={c.averageCents} />
                      </p>
                    </div>
                    <Money cents={c.savingCents} sign className="font-semibold text-coral-hondo" />
                    {c.categoryId && (
                      <form action={budgetFromAverage}>
                        <input type="hidden" name="categoryId" value={c.categoryId} />
                        <input type="hidden" name="amount" value={c.averageCents} />
                        <button className="boton-sec py-1.5 text-sm">Poner tope</button>
                      </form>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {report.cuts.length > 0 && <p className="mt-3 text-xs text-gris">“Poner tope” crea un presupuesto con tu promedio, y te aviso al 80%.</p>}
          </Section>
        </div>

        <div className="space-y-4 md:space-y-5 lg:col-span-5">
          <Section title="Lo que pagás todos los meses" aside={<Link className="enlace" href="/fijos">Fijos</Link>}>
            {fixed.length === 0 ? (
              <Empty>No tenés fijos agendados.</Empty>
            ) : (
              <>
                <ul className="-my-1">
                  {fixed.map((f) => (
                    <li key={f.id} className="flex items-center justify-between gap-3 py-2">
                      <span className="truncate">{f.description}</span>
                      <Money cents={f.monthly} className="font-medium" />
                    </li>
                  ))}
                </ul>
                <p className="mt-3 border-t border-linea pt-3 text-sm">
                  Total <Money cents={fixedTotal} className="font-semibold" /> por mes. Revisá si usás todas las suscripciones.
                </p>
              </>
            )}
          </Section>

          {candidates.length > 0 && (
            <Section title="Parecen suscripciones">
              <p className="mb-3 text-sm text-gris">Se repiten todos los meses pero no están agendadas.</p>
              <ul className="divide-y divide-linea">
                {candidates.slice(0, 5).map((c) => (
                  <li key={c.key} className="flex items-center justify-between gap-3 py-2.5">
                    <span className="min-w-0">
                      <span className="block truncate">{c.description}</span>
                      <span className="text-xs text-gris">en {c.months.length} de los últimos 4 meses</span>
                    </span>
                    <span className="flex items-center gap-3">
                      <Money cents={c.amountCents} currency={c.currency} className="font-medium" />
                      <form action={scheduleCandidate}>
                        <input type="hidden" name="description" value={c.description} />
                        <input type="hidden" name="amount" value={c.amountCents} />
                        <input type="hidden" name="currency" value={c.currency} />
                        <input type="hidden" name="lastOn" value={c.lastOn} />
                        <input type="hidden" name="accountId" value={c.accountId ?? ""} />
                        <input type="hidden" name="categoryId" value={c.categoryId ?? ""} />
                        <button className="enlace text-sm">Agendar</button>
                      </form>
                    </span>
                  </li>
                ))}
              </ul>
            </Section>
          )}
        </div>
      </div>
    </div>
  );
}
