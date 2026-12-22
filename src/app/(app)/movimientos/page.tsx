import Link from "next/link";
import { ActionForm, Submit } from "@/components/forms";
import { AccountSelect, CategorySelect, CurrencySelect } from "@/components/selects";
import { Empty, Money, MonthNav, PageHeader } from "@/components/ui";
import { monthName, monthOf, shortDate } from "@/lib/dates";
import { monthParam, numberParam, type SearchParams } from "@/lib/params";
import { defaultAccount, listAccounts, listCategories } from "@/lib/repo/catalog";
import { listTransactions, monthTotals } from "@/lib/repo/transactions";
import { appContext } from "@/lib/server";
import { addTransaction, removeTransaction } from "../actions";

const SOURCE_LABEL: Record<string, string> = {
  manual: "a mano", whatsapp: "WhatsApp", chat: "chat", mercadopago: "Mercado Pago", csv: "CSV", recurrente: "fijo", cuota: "cuota", demo: "ejemplo",
};

export default async function Movimientos({ searchParams }: { searchParams: SearchParams }) {
  const { db, today } = await appContext();
  const month = await monthParam(searchParams, today);
  const categoryId = await numberParam(searchParams, "categoria");
  const [accounts, categories, txs, totals] = await Promise.all([
    listAccounts(db),
    listCategories(db),
    listTransactions(db, { month, categoryId }),
    monthTotals(db, month),
  ]);
  const def = await defaultAccount(db, accounts);
  const filtered = categoryId ? categories.find((c) => c.id === categoryId) : null;

  return (
    <div className="entrar">
      <PageHeader title={filtered ? filtered.name : "Movimientos"} kicker={filtered ? "Movimientos de" : undefined}>
        <MonthNav month={month} basePath="/movimientos" current={monthOf(today)} />
      </PageHeader>

      <div className="grid gap-5 lg:grid-cols-[1fr_20rem]">
        <section aria-labelledby="lista" className="hoja p-5 md:p-6">
          <div className="mb-2 flex flex-wrap items-end justify-between gap-4 pb-3">
            <div>
              <h2 id="lista" className="display text-xl first-letter:uppercase">{monthName(month)}</h2>
              <p className="mt-1 text-sm text-tinta-2">
                {txs.length} movimientos · entraron <Money cents={totals.ingresos} className="text-menta-honda" /> · salieron <Money cents={totals.gastos} />
              </p>
            </div>
            <form method="get" className="flex items-center gap-2">
              <input type="hidden" name="mes" value={month} />
              <label htmlFor="categoria" className="sr-only">Categoría</label>
              <select id="categoria" name="categoria" className="campo w-48 py-1.5 text-sm" defaultValue={categoryId ?? ""}>
                <option value="">Todas las categorías</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
              <button className="boton-sec py-1.5">Filtrar</button>
              {filtered && <Link href={`/movimientos?mes=${month}`} className="enlace text-sm text-gris">quitar</Link>}
            </form>
          </div>

          {txs.length === 0 ? (
            <Empty>No hay movimientos en {monthName(month)}{filtered ? ` para ${filtered.name}` : ""}.</Empty>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[0.93rem]">
                <thead className="sr-only">
                  <tr><th>Fecha</th><th>Detalle</th><th>Cuenta</th><th>Monto</th><th>Acciones</th></tr>
                </thead>
                <tbody className="divide-y divide-linea">
                  {txs.map((t) => (
                    <tr key={t.id} className={`group ${t.occurredOn > today ? "text-gris" : ""}`}>
                      <td className="num w-14 py-3 pr-3 align-top text-sm text-gris">{shortDate(t.occurredOn)}</td>
                      <td className="py-3 pr-4 align-top">
                        <p>{t.description}</p>
                        <p className="mt-0.5 text-xs text-gris">
                          {t.kind === "transferencia" ? "Transferencia" : (t.categoryName ?? "Sin categoría")} · {t.installmentPlanId ? "cuota" : SOURCE_LABEL[t.source]}
                          {t.occurredOn > today && " · programado"}
                        </p>
                      </td>
                      <td className="hidden py-3 pr-4 align-top text-sm text-tinta-2 sm:table-cell">{t.accountName ?? ""}</td>
                      <td className="py-3 text-right align-top">
                        <Money
                          cents={t.kind === "ingreso" ? t.amountCents : t.kind === "gasto" ? -t.amountCents : t.amountCents}
                          currency={t.currency}
                          sign={t.kind !== "transferencia"}
                          className={t.kind === "ingreso" ? "text-menta-honda" : ""}
                        />
                      </td>
                      <td className="w-16 py-3 pl-3 text-right align-top">
                        {!t.installmentPlanId && (
                          <form action={removeTransaction} className="opacity-60 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                            <input type="hidden" name="id" value={t.id} />
                            <button className="borrar" aria-label={`Borrar ${t.description}`}>borrar</button>
                          </form>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <aside id="anotar" className="scroll-mt-6 lg:sticky lg:top-8 lg:self-start">
          <div className="hoja p-6">
            <h2 className="display text-xl">Anotar</h2>
            <p className="mt-1 text-sm text-gris">O escribilo en el chat: “uber 2300 con mp”.</p>
            <ActionForm action={addTransaction} className="mt-5 grid gap-4">
              <div className="grid grid-cols-[1fr_auto] gap-2">
                <div>
                  <label className="etiqueta" htmlFor="amount">Monto</label>
                  <input id="amount" name="amount" className="campo num text-lg" inputMode="decimal" placeholder="3.500,50" required />
                </div>
                <CurrencySelect compact />
              </div>
              <div>
                <label className="etiqueta" htmlFor="description">Detalle</label>
                <input id="description" name="description" className="campo" maxLength={200} placeholder="Super, Uber, sueldo…" />
              </div>
              <fieldset className="grid grid-cols-3 gap-1 rounded-full bg-hueso p-1 text-sm">
                <legend className="sr-only">Tipo</legend>
                {[["gasto", "Gasto"], ["ingreso", "Ingreso"], ["transferencia", "Pase"]].map(([v, l], i) => (
                  <label key={v} className="cursor-pointer rounded-full px-2 py-1.5 text-center has-[:checked]:bg-acento has-[:checked]:text-sobre-acento">
                    <input type="radio" name="kind" value={v} defaultChecked={i === 0} className="sr-only" />
                    {l}
                  </label>
                ))}
              </fieldset>
              <div>
                <label className="etiqueta" htmlFor="occurredOn">Fecha</label>
                <input id="occurredOn" name="occurredOn" type="date" className="campo" defaultValue={today} required />
              </div>
              <CategorySelect categories={categories} />
              <AccountSelect accounts={accounts} defaultValue={def?.id} />
              <AccountSelect accounts={accounts} name="toAccountId" label="Hacia (solo pases entre cuentas)" />
              <Submit className="boton w-full">Guardar</Submit>
            </ActionForm>
          </div>
        </aside>
      </div>
    </div>
  );
}
