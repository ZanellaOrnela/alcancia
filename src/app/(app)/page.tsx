import Link from "next/link";
import { Avatar, Bar, BigMoney, Empty, levelColor, Money, MonthNav, Section } from "@/components/ui";
import { monthName, monthOf, shortDate } from "@/lib/dates";
import { monthParam, type SearchParams } from "@/lib/params";
import { budgetStatuses } from "@/lib/repo/budgets";
import { installmentsByMonth, listRecurringRules } from "@/lib/repo/plans";
import { accountBalances, cashflow, categoryTotals, listTransactions, monthTotals } from "@/lib/repo/transactions";
import { appContext } from "@/lib/server";
import { listGoals } from "@/lib/repo/goals";
import { cardStatements, compareWithPrevious, monthProjection } from "@/lib/repo/insights";
import { inflationFactor, lastPublished, refreshIpc } from "@/lib/repo/ipc";
import { refreshMep, currentRate, usdToArs } from "@/lib/repo/rates";
import { sharedBalances } from "@/lib/repo/shared";

const KIND_LABEL: Record<string, string> = { efectivo: "Efectivo", banco: "Banco", billetera: "Billetera", tarjeta_credito: "Tarjeta" };

export default async function Home({ searchParams }: { searchParams: SearchParams }) {
  const { db, today } = await appContext();
  const month = await monthParam(searchParams, today);
  const real = (await searchParams).real === "1";
  const ipc = await refreshIpc(db, today);
  const isCurrent = month === monthOf(today);
  const [totals, cats, budgets, flow, cuotas, balances, recent, rules, projection, cards, shared, goals] = await Promise.all([
    monthTotals(db, month),
    categoryTotals(db, month),
    budgetStatuses(db, month),
    cashflow(db, month, 6),
    installmentsByMonth(db, month, 6),
    accountBalances(db, today),
    listTransactions(db, { upTo: today, limit: 6 }),
    listRecurringRules(db),
    isCurrent ? monthProjection(db, today, month) : Promise.resolve(null),
    cardStatements(db, today),
    sharedBalances(db),
    listGoals(db, today),
  ]);
  const cmp = await compareWithPrevious(db, month, today, ipc);
  const prevName = monthName(cmp.previousMonth).split(" ")[0]!;
  const deltaByCat = new Map(cmp.categories.map((c) => [c.categoryId, c]));
  // Gráfico en pesos de hoy: cada mes multiplicado por la inflación hasta el último dato del INDEC
  const ipcLast = ipc ? lastPublished(ipc) : null;
  const realFlow = real && ipc && ipcLast
    ? flow.map((f) => {
        const k = inflationFactor(ipc, f.month, ipcLast) ?? 1;
        return { ...f, ingresos: Math.round(f.ingresos * k), gastos: Math.round(f.gastos * k) };
      })
    : flow;
  const maxFlow = Math.max(1, ...realFlow.flatMap((f) => [f.ingresos, f.gastos]));
  const hasUsd = balances.some((b) => b.currency === "USD" && b.balanceCents !== 0);
  if (hasUsd) await refreshMep(db, today);
  const rate = hasUsd ? await currentRate(db) : null;
  const totalUsd = balances.filter((b) => b.currency === "USD").reduce((a, b) => a + b.balanceCents, 0);
  const cardById = new Map(cards.map((c) => [c.accountId, c]));
  const owedToMe = shared.filter((b) => b.balanceCents > 0).reduce((a, b) => a + b.balanceCents, 0);
  const iOwe = shared.filter((b) => b.balanceCents < 0).reduce((a, b) => a - b.balanceCents, 0);
  const maxCat = Math.max(1, ...cats.map((c) => c.totalCents));
  const maxCuota = Math.max(1, ...cuotas.map((c) => c.totalCents));
  const budgetByCat = new Map(budgets.map((b) => [b.categoryId, b]));
  const totalArs = balances.filter((b) => b.currency === "ARS").reduce((a, b) => a + b.balanceCents, 0);
  const upcoming = rules.filter((r) => r.rule.active && r.rule.kind === "gasto").slice(0, 4);
  const cuotasDelMes = cuotas[0]?.totalCents ?? 0;
  const alerts = budgets.filter((b) => b.level !== "ok");

  return (
    <div className="entrar space-y-4 md:space-y-5">
      {/* Saldo del mes */}
      <section className="hero px-5 py-6 md:px-8 md:py-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="hero-muted text-sm font-medium">Balance del mes</p>
          <MonthNav month={month} basePath="/" current={monthOf(today)} />
        </div>
        <p className={`display mt-3 text-[3.4rem] leading-none md:text-7xl ${totals.balance < 0 ? "text-coral-hondo" : ""}`}>
          <BigMoney cents={totals.balance} />
        </p>
        <dl className="mt-6 grid max-w-xl grid-cols-3 gap-4 text-sm">
          <div>
            <dt className="hero-muted">Entró</dt>
            <dd className="mt-1 text-base font-semibold"><Money cents={totals.ingresos} /></dd>
          </div>
          <div>
            <dt className="hero-muted">Salió</dt>
            <dd className="mt-1 text-base font-semibold"><Money cents={totals.gastos} /></dd>
          </div>
          <div>
            <dt className="hero-muted">En cuotas</dt>
            <dd className="mt-1 text-base font-semibold"><Money cents={cuotasDelMes} /></dd>
          </div>
        </dl>
        {projection && (
          <div className="hero-panel mt-6 max-w-xl rounded-2xl px-4 py-3 text-sm">
            <p className="hero-muted">A fin de mes, después de fijos y cuotas</p>
            <p className="mt-1 text-base font-semibold">
              {projection.freeCents >= 0 ? (
                <>
                  <Money cents={projection.freeCents} /> libres
                  <span className="font-normal hero-muted"> · <Money cents={projection.perDayCents} /> por día</span>
                </>
              ) : (
                <>Faltan <Money cents={-projection.freeCents} /></>
              )}
            </p>
            <p className="mt-0.5 hero-muted">
              Al ritmo de estos días cerrarías con <Money cents={projection.atCurrentPaceCents} className="font-medium" />
            </p>
          </div>
        )}
        <div className="mt-6 flex flex-wrap gap-2">
          <Link href="/movimientos#anotar" className="boton">Anotar gasto</Link>
          <Link href="/chat" className="boton-sec">Escribir al chat</Link>
        </div>
      </section>

      {alerts.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {alerts.map((b) => (
            <Link key={b.categoryId} href="/presupuestos" className="chip gap-2">
              <span className="size-2 rounded-full" style={{ background: levelColor(b.level) }} />
              {b.name}: {Math.round(b.ratio * 100)}% del tope
            </Link>
          ))}
        </div>
      )}

      {/* Cuentas: tarjetas que se deslizan en el celular */}
      <section aria-labelledby="cuentas-t">
        <div className="mb-3 flex items-baseline justify-between px-1">
          <h2 id="cuentas-t" className="display text-lg">Cuentas</h2>
          <p className="text-right text-sm text-gris">
            Total <Money cents={totalArs + (rate ? usdToArs(totalUsd, rate) : 0)} className="font-semibold text-tinta" />
            {rate && <span className="block text-xs">con tus dólares al {rate.source === "manual" ? "valor que cargaste" : "MEP"}: <Money cents={rate.buyCents} /></span>}
          </p>
        </div>
        <ul className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-1 [scrollbar-width:none] md:mx-0 md:grid md:grid-cols-4 md:px-0">
          {balances.map((b) => (
            <li key={b.accountId} className="hoja min-w-44 snap-start p-4">
              <p className="text-xs text-gris">{KIND_LABEL[b.kind] ?? b.kind}</p>
              <p className="mt-0.5 truncate font-medium">{b.name}</p>
              <Money cents={b.balanceCents} currency={b.currency} className={`mt-4 block text-xl font-semibold ${b.balanceCents < 0 ? "text-coral-hondo" : ""}`} />
              {b.currency === "USD" && rate && <Money cents={usdToArs(b.balanceCents, rate)} className="mt-0.5 block text-xs text-gris" />}
              {cardById.get(b.accountId) && (
                <p className="mt-2 text-xs text-gris">
                  Resumen <Money cents={cardById.get(b.accountId)!.open.totalCents} currency={b.currency} className="font-medium text-tinta" /> · vence {shortDate(cardById.get(b.accountId)!.open.dueOn)}
                </p>
              )}
            </li>
          ))}
        </ul>
      </section>

      <div className="grid gap-4 md:gap-5 lg:grid-cols-12 lg:items-start">
        <Section title="En qué se fue" className="lg:col-span-7" aside={<Link className="enlace" href={`/movimientos?mes=${month}`}>Ver todo</Link>}>
          {cmp.pct !== null && (
            <p className="-mt-2 mb-4 text-sm text-tinta-2">
              {cmp.pct === 0 ? "Lo mismo" : <><span className={cmp.pct > 0 ? "text-coral-hondo" : "text-menta-honda"}>{Math.abs(cmp.pct)}% {cmp.pct > 0 ? "más" : "menos"}</span></>}
              {" "}{cmp.untilDay ? `que a esta altura de ${prevName}` : `que en ${prevName}`}
              {cmp.realPct !== null && cmp.realPct !== cmp.pct && <span className="text-gris"> ({cmp.realPct > 0 ? "+" : ""}{cmp.realPct}% sin inflación)</span>}
            </p>
          )}
          {cats.length === 0 ? (
            <Empty>Todavía no hay gastos en {monthName(month)}. Anotá uno o escribile al chat “gasté 3500 en el super”.</Empty>
          ) : (
            <ul className="space-y-4">
              {cats.slice(0, 7).map((c) => {
                const b = c.categoryId ? budgetByCat.get(c.categoryId) : undefined;
                return (
                  <li key={c.categoryId ?? "none"}>
                    <Link href={`/movimientos?mes=${month}${c.categoryId ? `&categoria=${c.categoryId}` : ""}`} className="flex items-center gap-3">
                      <Avatar name={c.name} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-3">
                          <span className="truncate font-medium">{c.name}</span>
                          <span className="text-sm">
                            <Money cents={c.totalCents} className="font-semibold" />
                            {b && <span className="text-gris"> / <Money cents={b.budgetCents} /></span>}
                          </span>
                        </div>
                        {(() => {
                          const d = deltaByCat.get(c.categoryId);
                          return d && d.previousCents > 0 && Math.abs(d.deltaCents) >= 500_000 ? (
                            <p className={`mt-0.5 text-xs ${d.deltaCents > 0 ? "text-coral-hondo" : "text-gris"}`}>
                              {d.deltaCents > 0 ? "+" : "−"}<Money cents={Math.abs(d.deltaCents)} /> que en {prevName}
                            </p>
                          ) : null;
                        })()}
                        <div className="mt-2">
                          <Bar ratio={b ? b.ratio : c.totalCents / maxCat} color={b ? levelColor(b.level) : "var(--bar-in)"} />
                        </div>
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Section>

        <Section
          title="Últimos seis meses"
          className="lg:col-span-5"
          aside={ipc ? <Link className="enlace" href={real ? `/?mes=${month}` : `/?mes=${month}&real=1`}>{real ? "Ver en pesos de cada mes" : "Ver en pesos de hoy"}</Link> : undefined}
        >
          <div className="flex h-44 items-end gap-2" role="img" aria-label="Ingresos y gastos de los últimos seis meses">
            {realFlow.map((f) => (
              <div key={f.month} className="flex flex-1 flex-col items-stretch gap-2">
                <div className="flex h-36 items-end justify-center gap-1">
                  <div className="w-3 rounded-full" style={{ height: `${Math.max(3, (f.ingresos / maxFlow) * 100)}%`, background: "var(--bar-in)" }} />
                  <div className="w-3 rounded-full" style={{ height: `${Math.max(3, (f.gastos / maxFlow) * 100)}%`, background: "var(--bar-out)" }} />
                </div>
                <span className={`text-center text-xs ${f.month === month ? "font-semibold text-tinta" : "text-gris"}`}>{monthName(f.month).slice(0, 3)}</span>
              </div>
            ))}
          </div>
          <p className="mt-4 flex gap-5 text-xs text-gris">
            <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ background: "var(--bar-in)" }} />Entró</span>
            <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ background: "var(--bar-out)" }} />Salió</span>
          </p>
          {real && ipcLast && <p className="mt-2 text-xs text-gris">Ajustado por el IPC del INDEC, último dato: {monthName(ipcLast)}.</p>}
        </Section>

        <Section title="Movimientos" className="lg:col-span-7" aside={<Link className="enlace" href="/movimientos">Ver todo</Link>}>
          {recent.length === 0 ? (
            <Empty>Sin movimientos todavía.</Empty>
          ) : (
            <ul className="-my-1">
              {recent.map((t) => (
                <li key={t.id} className="flex items-center gap-3 py-2.5">
                  <Avatar name={t.kind === "transferencia" ? "↔" : t.categoryName} tone={t.kind === "ingreso" ? "pos" : "neutral"} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{t.description}</p>
                    <p className="truncate text-xs text-gris">{shortDate(t.occurredOn)} · {t.kind === "transferencia" ? "Transferencia" : t.categoryName}</p>
                  </div>
                  <Money
                    cents={t.kind === "ingreso" ? t.amountCents : t.kind === "gasto" ? -t.amountCents : t.amountCents}
                    currency={t.currency}
                    sign={t.kind !== "transferencia"}
                    className={`font-semibold ${t.kind === "ingreso" ? "text-menta-honda" : ""}`}
                  />
                </li>
              ))}
            </ul>
          )}
        </Section>

        <div className="space-y-4 md:space-y-5 lg:col-span-5">
          <Section title="Cuotas que vienen" aside={<Link className="enlace" href="/cuotas">Detalle</Link>}>
            <div className="flex h-28 items-end gap-2">
              {cuotas.map((c, i) => (
                <div key={c.month} className="flex flex-1 flex-col items-center gap-1.5">
                  <span className={`num text-[11px] ${i === 0 ? "font-semibold text-tinta" : "text-gris"}`}>{c.totalCents ? `${Math.round(c.totalCents / 100000)}k` : "—"}</span>
                  <div className="w-full rounded-md" style={{ height: `${Math.max(4, (c.totalCents / maxCuota) * 64)}px`, background: i === 0 ? "var(--accent)" : "var(--surface-2)" }} />
                  <span className="text-[11px] text-gris">{monthName(c.month).slice(0, 3)}</span>
                </div>
              ))}
            </div>
          </Section>

          {goals.length > 0 && (
            <Section title="Metas" aside={<Link className="enlace" href="/ahorro">Cómo llegar</Link>}>
              <ul className="space-y-4">
                {goals.slice(0, 3).map((g) => (
                  <li key={g.id}>
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="truncate font-medium">{g.name}</span>
                      <span className="text-sm"><Money cents={g.savedCents} currency={g.currency} className="font-semibold" /><span className="text-gris"> / <Money cents={g.targetCents} currency={g.currency} /></span></span>
                    </div>
                    <div className="mt-2"><Bar ratio={g.percent / 100} color="var(--accent)" /></div>
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {(owedToMe > 0 || iOwe > 0) && (
            <Section title="Compartidos" aside={<Link className="enlace" href="/compartidos">Ver</Link>}>
              <dl className="grid grid-cols-2 gap-4 text-sm">
                <div>
                  <dt className="text-gris">Te deben</dt>
                  <dd className="mt-1 text-lg font-semibold"><Money cents={owedToMe} /></dd>
                </div>
                <div>
                  <dt className="text-gris">Debés</dt>
                  <dd className="mt-1 text-lg font-semibold"><Money cents={iOwe} /></dd>
                </div>
              </dl>
            </Section>
          )}

          <Section title="Fijos que vienen" aside={<Link className="enlace" href="/fijos">Ver</Link>}>
            {upcoming.length === 0 ? (
              <Empty>Agendá el alquiler, el gym o Netflix y se cargan solos.</Empty>
            ) : (
              <ul className="-my-1">
                {upcoming.map(({ rule }) => (
                  <li key={rule.id} className="flex items-center justify-between gap-3 py-2">
                    <span className="truncate">{rule.description}</span>
                    <span className="flex items-baseline gap-3">
                      <span className="text-xs text-gris">{shortDate(rule.nextRunOn)}</span>
                      <Money cents={rule.amountCents} currency={rule.currency} className="font-medium" />
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </div>
      </div>
    </div>
  );
}
