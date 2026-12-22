import { ActionForm, Submit } from "@/components/forms";
import { AccountSelect, CategorySelect, CurrencySelect } from "@/components/selects";
import { Empty, Money, MonthNav, PageHeader } from "@/components/ui";
import { monthOf, shortDate } from "@/lib/dates";
import { monthParam, numberParam, type SearchParams } from "@/lib/params";
import { defaultAccount, listAccounts, listCategories } from "@/lib/repo/catalog";
import { listTransactions, monthTotals } from "@/lib/repo/transactions";
import { appContext } from "@/lib/server";
import { addTransaction, removeTransaction } from "../actions";

const SOURCE_LABEL: Record<string, string> = {
  manual: "web", whatsapp: "WhatsApp", chat: "chat", mercadopago: "Mercado Pago", csv: "CSV", recurrente: "fijo", cuota: "cuota", demo: "ejemplo",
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
    <>
      <PageHeader title="Movimientos" subtitle={filtered ? `Filtrando ${filtered.emoji} ${filtered.name}` : undefined}>
        <MonthNav month={month} basePath="/movimientos" current={monthOf(today)} />
      </PageHeader>

      <section className="card">
        <h2 className="text-lg font-bold">Cargar a mano</h2>
        <ActionForm action={addTransaction} className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="label" htmlFor="kind">Tipo</label>
            <select id="kind" name="kind" className="input" defaultValue="gasto">
              <option value="gasto">Gasto</option>
              <option value="ingreso">Ingreso</option>
              <option value="transferencia">Transferencia entre cuentas</option>
            </select>
          </div>
          <div>
            <label className="label" htmlFor="amount">Monto</label>
            <input id="amount" name="amount" className="input" inputMode="decimal" placeholder="3.500,50" required />
          </div>
          <div>
            <label className="label" htmlFor="occurredOn">Fecha</label>
            <input id="occurredOn" name="occurredOn" type="date" className="input" defaultValue={today} required />
          </div>
          <CurrencySelect />
          <div className="sm:col-span-2">
            <label className="label" htmlFor="description">Descripción</label>
            <input id="description" name="description" className="input" maxLength={200} placeholder="Super, Uber, sueldo…" />
          </div>
          <CategorySelect categories={categories} />
          <AccountSelect accounts={accounts} defaultValue={def?.id} />
          <AccountSelect accounts={accounts} name="toAccountId" label="Destino (solo transferencias)" />
          <div className="flex items-end sm:col-span-2 lg:col-span-3">
            <Submit>Guardar</Submit>
          </div>
        </ActionForm>
      </section>

      <section className="mt-6 card">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-lg font-bold">{txs.length} movimientos</h2>
          <p className="text-sm text-gris">
            Ingresos <Money cents={totals.ingresos} className="text-oliva" /> · Gastos <Money cents={totals.gastos} className="text-terracota" />
          </p>
        </div>
        <form className="mt-3 flex gap-2" method="get">
          <input type="hidden" name="mes" value={month} />
          <select name="categoria" className="input max-w-xs" defaultValue={categoryId ?? ""}>
            <option value="">Todas las categorías</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>{c.emoji} {c.name}</option>
            ))}
          </select>
          <button className="btn btn-ghost">Filtrar</button>
        </form>
        {txs.length === 0 ? (
          <div className="mt-4"><Empty>No hay movimientos en este mes.</Empty></div>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-gris">
                <tr>
                  <th className="py-2 pr-3 font-medium">Fecha</th>
                  <th className="py-2 pr-3 font-medium">Descripción</th>
                  <th className="py-2 pr-3 font-medium">Categoría</th>
                  <th className="py-2 pr-3 font-medium">Cuenta</th>
                  <th className="py-2 pr-3 text-right font-medium">Monto</th>
                  <th />
                </tr>
              </thead>
              <tbody className="divide-y divide-borde">
                {txs.map((t) => (
                  <tr key={t.id} className={t.occurredOn > today ? "text-gris" : ""}>
                    <td className="py-2 pr-3 whitespace-nowrap">{shortDate(t.occurredOn)}</td>
                    <td className="py-2 pr-3">
                      {t.description}
                      <span className="ml-2 rounded-full bg-crema px-2 py-0.5 text-xs text-gris">{t.installmentPlanId ? "cuota" : SOURCE_LABEL[t.source]}</span>
                    </td>
                    <td className="py-2 pr-3 whitespace-nowrap">{t.kind === "transferencia" ? "↔️ Transferencia" : `${t.categoryEmoji ?? ""} ${t.categoryName ?? "—"}`}</td>
                    <td className="py-2 pr-3 whitespace-nowrap">{t.accountName ?? "—"}</td>
                    <td className="py-2 pr-3 text-right whitespace-nowrap">
                      <Money cents={t.kind === "ingreso" ? t.amountCents : t.kind === "gasto" ? -t.amountCents : t.amountCents} currency={t.currency} sign={t.kind !== "transferencia"} className={t.kind === "ingreso" ? "text-oliva" : ""} />
                    </td>
                    <td className="py-2 text-right">
                      {!t.installmentPlanId && (
                        <form action={removeTransaction}>
                          <input type="hidden" name="id" value={t.id} />
                          <button className="btn-danger text-xs" aria-label={`Borrar ${t.description}`}>borrar</button>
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
    </>
  );
}
