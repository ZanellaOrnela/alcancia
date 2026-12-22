import { ActionForm, Submit } from "@/components/forms";
import { Money, PageHeader } from "@/components/ui";
import { defaultAccount, listAccounts, listCategories } from "@/lib/repo/catalog";
import { accountBalances } from "@/lib/repo/transactions";
import { appContext } from "@/lib/server";
import { addAccount, addCategory, setDefaultAccount } from "../actions";

const KIND = { efectivo: "Efectivo", banco: "Banco", billetera: "Billetera virtual", tarjeta_credito: "Tarjeta de crédito" } as const;

export default async function Cuentas() {
  const { db, today } = await appContext();
  const [accounts, balances, categories] = await Promise.all([listAccounts(db), accountBalances(db, today), listCategories(db)]);
  const def = await defaultAccount(db, accounts);
  return (
    <>
      <PageHeader title="Cuentas y categorías" />
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card">
          <h2 className="text-lg font-bold">Cuentas</h2>
          <ul className="mt-3 divide-y divide-borde">
            {accounts.map((a) => {
              const b = balances.find((x) => x.accountId === a.id);
              return (
                <li key={a.id} className="flex items-center justify-between gap-3 py-2">
                  <div>
                    <p className="font-semibold">{a.name} {def?.id === a.id && <span className="ml-1 rounded-full bg-mostaza/30 px-2 text-xs">por defecto</span>}</p>
                    <p className="text-xs text-gris">{KIND[a.kind]}{a.aliases && ` · se reconoce como: ${a.aliases}`}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Money cents={b?.balanceCents ?? 0} currency={a.currency} />
                    {def?.id !== a.id && (
                      <form action={setDefaultAccount}>
                        <input type="hidden" name="id" value={a.id} />
                        <button className="btn btn-ghost px-2 py-1 text-xs">usar por defecto</button>
                      </form>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          <h3 className="mt-5 font-semibold">Nueva cuenta</h3>
          <ActionForm action={addAccount} className="mt-2 grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="name">Nombre</label>
              <input id="name" name="name" className="input" required maxLength={60} placeholder="Visa Galicia" />
            </div>
            <div>
              <label className="label" htmlFor="kind">Tipo</label>
              <select id="kind" name="kind" className="input" defaultValue="banco">
                {Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="opening">Saldo actual</label>
              <input id="opening" name="opening" className="input" inputMode="decimal" placeholder="0 (negativo si es deuda)" />
            </div>
            <div>
              <label className="label" htmlFor="currency">Moneda</label>
              <select id="currency" name="currency" className="input" defaultValue="ARS">
                <option value="ARS">Pesos</option>
                <option value="USD">Dólares</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="label" htmlFor="aliases">Cómo la nombrás en el chat (separado por comas)</label>
              <input id="aliases" name="aliases" className="input" placeholder="visa, galicia, tarjeta" maxLength={200} />
            </div>
            <div><Submit>Crear cuenta</Submit></div>
          </ActionForm>
        </section>

        <section className="card">
          <h2 className="text-lg font-bold">Categorías</h2>
          <p className="text-sm text-gris">Las palabras clave sirven para adivinar la categoría de lo que escribís o importás.</p>
          <ul className="mt-3 max-h-96 space-y-1 overflow-y-auto text-sm">
            {categories.map((c) => (
              <li key={c.id}>
                <span className="font-medium">{c.emoji} {c.name}</span>
                <span className="text-gris"> · {c.kind}{c.keywords && ` · ${c.keywords.split(",").slice(0, 6).join(", ")}${c.keywords.split(",").length > 6 ? "…" : ""}`}</span>
              </li>
            ))}
          </ul>
          <h3 className="mt-5 font-semibold">Nueva categoría</h3>
          <ActionForm action={addCategory} className="mt-2 grid gap-3 sm:grid-cols-4">
            <div>
              <label className="label" htmlFor="emoji">Emoji</label>
              <input id="emoji" name="emoji" className="input" maxLength={8} placeholder="☕" />
            </div>
            <div className="sm:col-span-2">
              <label className="label" htmlFor="cname">Nombre</label>
              <input id="cname" name="name" className="input" required maxLength={40} placeholder="Café" />
            </div>
            <div>
              <label className="label" htmlFor="ckind">Tipo</label>
              <select id="ckind" name="kind" className="input" defaultValue="gasto">
                <option value="gasto">Gasto</option>
                <option value="ingreso">Ingreso</option>
              </select>
            </div>
            <div className="sm:col-span-4">
              <label className="label" htmlFor="keywords">Palabras clave (separadas por comas)</label>
              <input id="keywords" name="keywords" className="input" maxLength={500} placeholder="café, cafetería, starbucks" />
            </div>
            <div><Submit>Crear</Submit></div>
          </ActionForm>
        </section>
      </div>
    </>
  );
}
