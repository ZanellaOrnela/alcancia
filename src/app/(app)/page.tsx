import Link from "next/link";
import { Bar, Empty, levelColor, Money, MonthNav, Section } from "@/components/ui";
import { monthName, monthOf, shortDate } from "@/lib/dates";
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
    listTransactions(db, { upTo: today, limit: 7 }),
    listRecurringRules(db),
  ]);
  const maxCat = Math.max(1, ...cats.map((c) => c.totalCents));
  const maxFlow = Math.max(1, ...flow.flatMap((f) => [f.ingresos, f.gastos]));
  const budgetByCat = new Map(budgets.map((b) => [b.categoryId, b]));
  const totalArs = balances.filter((b) => b.currency === "ARS").reduce((a, b) => a + b.balanceCents, 0);
  const upcoming = rules.filter((r) => r.rule.active && r.rule.kind === "gasto").slice(0, 5);
  const cuotasDelMes = cuotas[0]?.totalCents ?? 0;
  const isCurrent = month === monthOf(today);

  return (
    <div className="entrar">
      {/* Cabecera: el número que importa, grande */}
      <section className="mb-14 grid gap-8 md:grid-cols-[1fr_auto] md:items-end">
        <div>
          <p className="rotulo first-letter:uppercase">{isCurrent ? `Balance de ${monthName(month)}` : monthName(month)}</p>
          <p className={`serif num mt-2 text-6xl leading-none md:text-8xl ${totals.balance < 0 ? "text-coral-hondo" : ""}`}>
            <Money cents={totals.balance} />
          </p>
          <p className="mt-5 max-w-xl leading-relaxed text-tinta-2">
            Entraron <Money cents={totals.ingresos} className="font-semibold text-tinta" /> y salieron{" "}
            <Money cents={totals.gastos} className="font-semibold text-tinta" />
            {cuotasDelMes > 0 && (
              <>
                , de los cuales <Money cents={cuotasDelMes} className="font-semibold text-tinta" /> son cuotas
              </>
            )}
            .
          </p>
        </div>
        <MonthNav month={month} basePath="/" current={monthOf(today)} />
      </section>

      <div className="grid gap-x-14 gap-y-14 lg:grid-cols-12">
        <Section title="En qué se fue" className="lg:col-span-7" aside={<Link className="enlace text-gris" href={`/movimientos?mes=${month}`}>ver movimientos</Link>}>
          {cats.length === 0 ? (
            <Empty>Todavía no hay gastos en {monthName(month)}. Cargá uno en Movimientos o escribile al chat, por ejemplo “gasté 3500 en el super”.</Empty>
          ) : (
            <ul className="space-y-4">
              {cats.map((c) => {
                const b = c.categoryId ? budgetByCat.get(c.categoryId) : undefined;
                return (
                  <li key={c.categoryId ?? "none"} className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1.5">
                    <Link href={`/movimientos?mes=${month}${c.categoryId ? `&categoria=${c.categoryId}` : ""}`} className="truncate hover:underline">
                      {c.name}
                    </Link>
                    <span className="text-right text-sm">
                      <Money cents={c.totalCents} className="font-medium" />
                      {b && <span className="text-gris"> / <Money cents={b.budgetCents} /></span>}
                    </span>
                    <div className="col-span-2">
                      <Bar ratio={b ? b.ratio : c.totalCents / maxCat} color={b ? levelColor(b.level) : "var(--color-tinta-2)"} />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Section>

        <div className="space-y-14 lg:col-span-5">
          <Section title="Cuentas" aside={<span className="text-gris">hoy</span>}>
            <dl className="divide-y divide-linea">
              {balances.map((b) => (
                <div key={b.accountId} className="flex items-baseline justify-between py-2.5">
                  <dt>{b.name}</dt>
                  <dd><Money cents={b.balanceCents} currency={b.currency} className={b.balanceCents < 0 ? "text-coral-hondo" : ""} /></dd>
                </div>
              ))}
              <div className="flex items-baseline justify-between pt-3">
                <dt className="rotulo">Total en pesos</dt>
                <dd className="serif text-2xl"><Money cents={totalArs} /></dd>
              </div>
            </dl>
          </Section>

          <Section title="Fijos que vienen" aside={<Link className="enlace text-gris" href="/fijos">todos</Link>}>
            {upcoming.length === 0 ? (
              <Empty>Agendá el alquiler, el gym o Netflix y se cargan solos cada mes.</Empty>
            ) : (
              <ul className="divide-y divide-linea text-[0.95rem]">
                {upcoming.map(({ rule }) => (
                  <li key={rule.id} className="flex items-baseline justify-between gap-3 py-2.5">
                    <span>
                      <span className="num mr-3 inline-block w-10 text-sm text-gris">{shortDate(rule.nextRunOn)}</span>
                      {rule.description}
                    </span>
                    <Money cents={rule.amountCents} currency={rule.currency} />
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </div>

        <Section title="Seis meses" className="lg:col-span-7">
          <div className="flex h-48 items-end gap-2 md:gap-4" role="img" aria-label="Ingresos y gastos de los últimos seis meses">
            {flow.map((f) => (
              <div key={f.month} className="flex flex-1 flex-col items-stretch gap-2">
                <div className="flex h-40 items-end justify-center gap-[3px]">
                  <div className="w-2.5 rounded-t-[2px] bg-tinta" style={{ height: `${Math.max(1, (f.ingresos / maxFlow) * 100)}%` }} />
                  <div className="w-2.5 rounded-t-[2px] bg-coral" style={{ height: `${Math.max(1, (f.gastos / maxFlow) * 100)}%` }} />
                </div>
                <span className={`text-center text-xs ${f.month === month ? "font-semibold text-tinta" : "text-gris"}`}>{monthName(f.month).slice(0, 3)}</span>
              </div>
            ))}
          </div>
          <p className="mt-3 flex gap-5 text-xs text-gris">
            <span><span className="mr-1.5 inline-block size-2 bg-tinta align-middle" />ingresos</span>
            <span><span className="mr-1.5 inline-block size-2 bg-coral align-middle" />gastos</span>
          </p>
        </Section>

        <Section title="Cuotas que vienen" className="lg:col-span-5" aside={<Link className="enlace text-gris" href="/cuotas">detalle</Link>}>
          <ol className="grid grid-cols-3 gap-x-4 gap-y-5">
            {cuotas.map((c, i) => (
              <li key={c.month} className={i === 0 ? "" : "text-tinta-2"}>
                <p className="rotulo first-letter:uppercase">{monthName(c.month).replace(/ \d+$/, "")}</p>
                <p className={`mt-1 ${i === 0 ? "serif text-2xl" : "text-lg"}`}><Money cents={c.totalCents} /></p>
              </li>
            ))}
          </ol>
        </Section>

        <Section title="Últimos movimientos" className="lg:col-span-12" aside={<Link className="enlace text-gris" href="/movimientos">todos</Link>}>
          {recent.length === 0 ? (
            <Empty>Sin movimientos todavía.</Empty>
          ) : (
            <ul className="divide-y divide-linea">
              {recent.map((t) => (
                <li key={t.id} className="grid grid-cols-[3rem_1fr_auto] items-baseline gap-3 py-2.5">
                  <span className="num text-sm text-gris">{shortDate(t.occurredOn)}</span>
                  <span className="truncate">
                    {t.description}
                    <span className="ml-2 text-sm text-gris">{t.kind === "transferencia" ? "transferencia" : t.categoryName}</span>
                  </span>
                  <Money
                    cents={t.kind === "ingreso" ? t.amountCents : t.kind === "gasto" ? -t.amountCents : t.amountCents}
                    currency={t.currency}
                    sign={t.kind !== "transferencia"}
                    className={t.kind === "ingreso" ? "text-menta-honda" : ""}
                  />
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
    </div>
  );
}
