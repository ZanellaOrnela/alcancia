import Link from "next/link";
import { Bar, Empty, levelColor, Money, MonthNav, PageHeader, Stat } from "@/components/ui";
import { monthName, monthOf, shortDate, shiftMonth } from "@/lib/dates";
import { monthParam, type SearchParams } from "@/lib/params";
import { budgetStatuses } from "@/lib/repo/budgets";
import { installmentsByMonth, listRecurringRules } from "@/lib/repo/plans";
import { accountBalances, cashflow, categoryTotals, listTransactions, monthTotals } from "@/lib/repo/transactions";
import { appContext } from "@/lib/server";

export default async function Home({ searchParams }: { searchParams: SearchParams }) {
  const { db, today } = await appContext();
  const month = await monthParam(searchParams, today);
  const [totals, cats, budgets, flow, cuotas, balances, recent, rules] = await Promise.all([
    monthTotals(db, month),
    categoryTotals(db, month),
    budgetStatuses(db, month),
    cashflow(db, month, 6),
    installmentsByMonth(db, month, 6),
    accountBalances(db, today),
    listTransactions(db, { upTo: today, limit: 8 }),
    listRecurringRules(db),
  ]);
  const maxCat = Math.max(1, ...cats.map((c) => c.totalCents));
  const maxFlow = Math.max(1, ...flow.flatMap((f) => [f.ingresos, f.gastos]));
  const maxCuota = Math.max(1, ...cuotas.map((c) => c.totalCents));
  const budgetByCat = new Map(budgets.map((b) => [b.categoryId, b]));
  const totalArs = balances.filter((b) => b.currency === "ARS").reduce((a, b) => a + b.balanceCents, 0);
  const upcoming = rules.filter((r) => r.rule.active && r.rule.kind === "gasto").slice(0, 4);

  return (
    <>
      <PageHeader title="Hola 👋" subtitle={`Así vienen tus finanzas en ${monthName(month)}.`}>
        <MonthNav month={month} basePath="/" current={monthOf(today)} />
      </PageHeader>

      <div className="grid gap-4 sm:grid-cols-3">
        <Stat label="Ingresos" cents={totals.ingresos} tone="pos" />
        <Stat label="Gastos" cents={totals.gastos} tone="neg" />
        <Stat label="Balance" cents={totals.balance} tone={totals.balance >= 0 ? "pos" : "neg"} />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-5">
        <section className="card lg:col-span-3">
          <h2 className="text-xl font-bold">En qué se fue la plata</h2>
          {cats.length === 0 ? (
            <div className="mt-4"><Empty>Todavía no hay gastos este mes. Cargá uno en Movimientos o por el chat.</Empty></div>
          ) : (
            <ul className="mt-4 space-y-3">
              {cats.map((c) => {
                const b = c.categoryId ? budgetByCat.get(c.categoryId) : undefined;
                return (
                  <li key={c.categoryId ?? "none"}>
                    <div className="flex justify-between text-sm">
                      <span>{c.emoji} {c.name}</span>
                      <span>
                        <Money cents={c.totalCents} />
                        {b && <span className="text-gris"> / <Money cents={b.budgetCents} /></span>}
                      </span>
                    </div>
                    <Bar ratio={b ? b.ratio : c.totalCents / maxCat} color={b ? levelColor(b.level) : "var(--color-mostaza)"} />
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="card lg:col-span-2">
          <h2 className="text-xl font-bold">Tus cuentas</h2>
          <ul className="mt-4 space-y-2">
            {balances.map((b) => (
              <li key={b.accountId} className="flex justify-between">
                <span>{b.name}</span>
                <Money cents={b.balanceCents} currency={b.currency} className={b.balanceCents < 0 ? "text-terracota" : ""} />
              </li>
            ))}
          </ul>
          <div className="mt-3 flex justify-between border-t border-borde pt-3 font-semibold">
            <span>Total en pesos</span>
            <Money cents={totalArs} />
          </div>
        </section>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <section className="card">
          <h2 className="text-xl font-bold">Últimos 6 meses</h2>
          <div className="mt-4 flex h-44 items-end gap-3">
            {flow.map((f) => (
              <div key={f.month} className="flex flex-1 flex-col items-center gap-1">
                <div className="flex h-36 w-full items-end justify-center gap-1">
                  <div className="w-3 rounded-t bg-oliva" style={{ height: `${(f.ingresos / maxFlow) * 100}%` }} title={`Ingresos ${f.ingresos / 100}`} />
                  <div className="w-3 rounded-t bg-terracota" style={{ height: `${(f.gastos / maxFlow) * 100}%` }} title={`Gastos ${f.gastos / 100}`} />
                </div>
                <span className="text-xs capitalize text-gris">{monthName(f.month).slice(0, 3)}</span>
              </div>
            ))}
          </div>
          <p className="mt-2 text-xs text-gris"><span className="text-oliva">■</span> ingresos · <span className="text-terracota">■</span> gastos</p>
        </section>

        <section className="card">
          <div className="flex items-baseline justify-between">
            <h2 className="text-xl font-bold">Cuotas por mes</h2>
            <Link href="/cuotas" className="text-sm underline text-gris">ver todas</Link>
          </div>
          <ul className="mt-4 space-y-2">
            {cuotas.map((c) => (
              <li key={c.month} className="grid grid-cols-[6rem_1fr_7rem] items-center gap-3 text-sm">
                <span className="capitalize">{monthName(c.month).replace(/ \d+$/, "")}</span>
                <Bar ratio={c.totalCents / maxCuota} color="var(--color-ciruela)" />
                <span className="text-right"><Money cents={c.totalCents} /></span>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <section className="card">
          <div className="flex items-baseline justify-between">
            <h2 className="text-xl font-bold">Últimos movimientos</h2>
            <Link href="/movimientos" className="text-sm underline text-gris">ver todos</Link>
          </div>
          {recent.length === 0 ? (
            <div className="mt-4"><Empty>Sin movimientos todavía.</Empty></div>
          ) : (
            <ul className="mt-3 divide-y divide-borde">
              {recent.map((t) => (
                <li key={t.id} className="flex items-center justify-between py-2 text-sm">
                  <span className="truncate">
                    <span className="text-gris">{shortDate(t.occurredOn)}</span> {t.kind === "transferencia" ? "↔️" : (t.categoryEmoji ?? "•")} {t.description}
                  </span>
                  <Money cents={t.kind === "ingreso" ? t.amountCents : t.kind === "gasto" ? -t.amountCents : 0} currency={t.currency} sign className={t.kind === "ingreso" ? "text-oliva" : ""} />
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card">
          <div className="flex items-baseline justify-between">
            <h2 className="text-xl font-bold">Próximos fijos</h2>
            <Link href="/fijos" className="text-sm underline text-gris">ver todos</Link>
          </div>
          {upcoming.length === 0 ? (
            <div className="mt-4"><Empty>Agendá alquiler, suscripciones o el gym en Fijos.</Empty></div>
          ) : (
            <ul className="mt-3 divide-y divide-borde">
              {upcoming.map(({ rule, categoryEmoji }) => (
                <li key={rule.id} className="flex justify-between py-2 text-sm">
                  <span>{categoryEmoji} {rule.description} <span className="text-gris">· {shortDate(rule.nextRunOn)}</span></span>
                  <Money cents={rule.amountCents} currency={rule.currency} />
                </li>
              ))}
            </ul>
          )}
          {month !== monthOf(today) && <p className="mt-3 text-xs text-gris">Mirando {monthName(month)}. <Link className="underline" href={`/?mes=${shiftMonth(monthOf(today), 0)}`}>Volver a este mes</Link></p>}
        </section>
      </div>
    </>
  );
}
