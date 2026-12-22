import Link from "next/link";
import { ActionForm, Submit } from "@/components/forms";
import { AccountSelect, CategorySelect, CurrencySelect } from "@/components/selects";
import { Empty, Money, MonthNav, PageHeader } from "@/components/ui";
import { isValidDate, monthName, monthOf, shortDate } from "@/lib/dates";
import { monthParam, numberParam, type SearchParams } from "@/lib/params";
import { defaultAccount, listAccounts, listCategories } from "@/lib/repo/catalog";
import { getTransaction, listTransactions, monthTotals } from "@/lib/repo/transactions";
import { listPeople } from "@/lib/repo/shared";
import { appContext } from "@/lib/server";
import { addTransaction, editTransaction, removeTransaction } from "../actions";

const SOURCE_LABEL: Record<string, string> = {
  manual: "a mano", whatsapp: "WhatsApp", chat: "chat", mercadopago: "Mercado Pago", csv: "CSV", recurrente: "fijo", cuota: "cuota", demo: "ejemplo",
};

export default async function Movimientos({ searchParams }: { searchParams: SearchParams }) {
  const { db, today } = await appContext();
  const month = await monthParam(searchParams, today);
  const categoryId = await numberParam(searchParams, "categoria");
  const accountId = await numberParam(searchParams, "cuenta");
  const editId = await numberParam(searchParams, "editar");
  const sp = await searchParams;
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string).trim().slice(0, 80) : "");
  const q = str("q");
  const from = isValidDate(str("desde")) ? str("desde") : "";
  const to = isValidDate(str("hasta")) ? str("hasta") : "";
  const searching = Boolean(q || from || to);
  const [accounts, categories, txs, totals, editing, people] = await Promise.all([
    listAccounts(db),
    listCategories(db),
    listTransactions(db, searching ? { q, from: from || undefined, to: to || undefined, categoryId, accountId, limit: 300 } : { month, categoryId, accountId }),
    monthTotals(db, month),
    editId ? getTransaction(db, editId) : Promise.resolve(null),
    listPeople(db),
  ]);
  const def = await defaultAccount(db, accounts);
  const filtered = categoryId ? categories.find((c) => c.id === categoryId) : null;
  const sumIn = txs.filter((t) => t.kind === "ingreso" && t.currency === "ARS").reduce((a, t) => a + t.amountCents, 0);
  const sumOut = txs.filter((t) => t.kind === "gasto" && t.currency === "ARS").reduce((a, t) => a + t.amountCents, 0);
  const keep = (extra: Record<string, string | number | undefined>) => {
    const params = new URLSearchParams();
    const base: Record<string, string | number | undefined> = searching
      ? { q: q || undefined, desde: from || undefined, hasta: to || undefined, categoria: categoryId, cuenta: accountId }
      : { mes: month, categoria: categoryId, cuenta: accountId };
    for (const [k, v] of Object.entries({ ...base, ...extra })) if (v !== undefined && v !== "") params.set(k, String(v));
    return `/movimientos?${params.toString()}`;
  };
  const sharesWith = people.filter((p) => p.sharesByDefault);

  return (
    <div className="entrar">
      <PageHeader title={filtered ? filtered.name : "Movimientos"} kicker={filtered ? "Movimientos de" : undefined}>
        {!searching && <MonthNav month={month} basePath="/movimientos" current={monthOf(today)} />}
      </PageHeader>

      <form method="get" role="search" className="hoja mb-5 grid gap-3 p-4 sm:grid-cols-[1fr_auto_auto] md:grid-cols-[1fr_10rem_10rem_10rem_10rem_auto] md:items-end">
        <div className="sm:col-span-3 md:col-span-1">
          <label className="etiqueta" htmlFor="q">Buscar</label>
          <input id="q" name="q" type="search" className="campo" defaultValue={q} placeholder="Uber, farmacia, sueldo…" maxLength={80} />
        </div>
        <div>
          <label className="etiqueta" htmlFor="f-cat">Categoría</label>
          <select id="f-cat" name="categoria" className="campo" defaultValue={categoryId ?? ""}>
            <option value="">Todas</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="etiqueta" htmlFor="f-cuenta">Cuenta</label>
          <select id="f-cuenta" name="cuenta" className="campo" defaultValue={accountId ?? ""}>
            <option value="">Todas</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>{a.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="etiqueta" htmlFor="desde">Desde</label>
          <input id="desde" name="desde" type="date" className="campo" defaultValue={from} />
        </div>
        <div>
          <label className="etiqueta" htmlFor="hasta">Hasta</label>
          <input id="hasta" name="hasta" type="date" className="campo" defaultValue={to} />
        </div>
        <div className="flex items-center gap-3">
          {!searching && <input type="hidden" name="mes" value={month} />}
          <button className="boton-sec">Buscar</button>
          <a href={keep({}).replace("/movimientos?", "/api/exportar?")} className="enlace text-sm" download>Bajar Excel</a>
          {(searching || categoryId || accountId) && <Link href="/movimientos" className="enlace text-sm text-gris">Limpiar</Link>}
        </div>
      </form>

      <div className="grid gap-5 lg:grid-cols-[1fr_20rem]">
        <section aria-labelledby="lista" className="hoja p-5 md:p-6">
          <div className="mb-2 pb-3">
            <h2 id="lista" className="display text-xl first-letter:uppercase">{searching ? "Resultados" : monthName(month)}</h2>
            <p className="mt-1 text-sm text-tinta-2">
              {txs.length} movimientos · entraron <Money cents={searching ? sumIn : totals.ingresos} className="text-menta-honda" /> · salieron <Money cents={searching ? sumOut : totals.gastos} />
            </p>
          </div>

          {txs.length === 0 ? (
            <Empty>
              {searching ? `No encontré movimientos${q ? ` con “${q}”` : ""}.` : `No hay movimientos en ${monthName(month)}${filtered ? ` para ${filtered.name}` : ""}.`}
            </Empty>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[0.93rem]">
                <thead className="sr-only">
                  <tr><th>Fecha</th><th>Detalle</th><th>Cuenta</th><th>Monto</th><th>Acciones</th></tr>
                </thead>
                <tbody className="divide-y divide-linea">
                  {txs.map((t) => (
                    <tr key={t.id} className={`group ${t.occurredOn > today ? "text-gris" : ""} ${editing?.id === t.id ? "bg-hueso" : ""}`}>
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
                      <td className="w-20 py-3 pl-3 text-right align-top">
                        <div className="flex flex-col items-end gap-1 opacity-70 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                          <Link href={`${keep({ editar: t.id })}#anotar`} className="enlace text-xs" aria-label={`Corregir ${t.description}`}>corregir</Link>
                          {!t.installmentPlanId && (
                            <form action={removeTransaction}>
                              <input type="hidden" name="id" value={t.id} />
                              <button className="borrar" aria-label={`Borrar ${t.description}`}>borrar</button>
                            </form>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <aside id="anotar" className="scroll-mt-6 lg:sticky lg:top-8 lg:self-start">
          {editing ? (
            <div className="hoja p-6">
              <div className="flex items-baseline justify-between gap-3">
                <h2 className="display text-xl">Corregir</h2>
                <Link href={keep({})} className="enlace text-sm text-gris">Listo</Link>
              </div>
              {editing.installmentPlanId && <p className="mt-1 text-sm text-gris">Es una cuota: cambiás solo esta, no el plan entero.</p>}
              <ActionForm action={editTransaction} className="mt-5 grid gap-4" resetOnSuccess={false}>
                <input type="hidden" name="id" value={editing.id} />
                <div className="grid grid-cols-[1fr_auto] gap-2">
                  <div>
                    <label className="etiqueta" htmlFor="amount">Monto</label>
                    <input id="amount" name="amount" className="campo num text-lg" inputMode="decimal" defaultValue={new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 }).format(editing.amountCents / 100)} required />
                  </div>
                  <CurrencySelect compact defaultValue={editing.currency} />
                </div>
                <div>
                  <label className="etiqueta" htmlFor="description">Detalle</label>
                  <input id="description" name="description" className="campo" maxLength={200} defaultValue={editing.description} />
                </div>
                {editing.installmentPlanId ? (
                  <input type="hidden" name="kind" value="gasto" />
                ) : (
                  <KindPicker value={editing.kind} />
                )}
                <div>
                  <label className="etiqueta" htmlFor="occurredOn">Fecha</label>
                  <input id="occurredOn" name="occurredOn" type="date" className="campo" defaultValue={editing.occurredOn} required />
                </div>
                <CategorySelect categories={categories} defaultValue={editing.categoryId} />
                <AccountSelect accounts={accounts} defaultValue={editing.accountId} />
                {!editing.installmentPlanId && <AccountSelect accounts={accounts} name="toAccountId" label="Hacia (solo pases entre cuentas)" defaultValue={editing.toAccountId} />}
                <Submit className="boton w-full">Guardar cambios</Submit>
              </ActionForm>
            </div>
          ) : (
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
                <KindPicker value="gasto" />
                <div>
                  <label className="etiqueta" htmlFor="occurredOn">Fecha</label>
                  <input id="occurredOn" name="occurredOn" type="date" className="campo" defaultValue={today} required />
                </div>
                <CategorySelect categories={categories} />
                <AccountSelect accounts={accounts} defaultValue={def?.id} />
                <AccountSelect accounts={accounts} name="toAccountId" label="Hacia (solo pases entre cuentas)" />
                {sharesWith.length > 0 && (
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" name="shared" className="size-4 accent-[var(--accent)]" />
                    Compartido con {sharesWith.map((p) => p.name).join(" y ")}
                  </label>
                )}
                <Submit className="boton w-full">Guardar</Submit>
              </ActionForm>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

function KindPicker({ value }: { value: string }) {
  return (
    <fieldset className="grid grid-cols-3 gap-1 rounded-full bg-hueso p-1 text-sm">
      <legend className="sr-only">Tipo</legend>
      {[["gasto", "Gasto"], ["ingreso", "Ingreso"], ["transferencia", "Pase"]].map(([v, l]) => (
        <label key={v} className="cursor-pointer rounded-full px-2 py-1.5 text-center has-[:checked]:bg-acento has-[:checked]:text-sobre-acento">
          <input type="radio" name="kind" value={v} defaultChecked={v === value} className="sr-only" />
          {l}
        </label>
      ))}
    </fieldset>
  );
}
