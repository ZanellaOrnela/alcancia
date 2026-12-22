import { ActionForm, Submit } from "@/components/forms";
import { AccountSelect } from "@/components/selects";
import { Avatar, Empty, Money, PageHeader, Section } from "@/components/ui";
import { shortDate } from "@/lib/dates";
import { defaultAccount, listAccounts } from "@/lib/repo/catalog";
import { sharedBalances, sharedHistory } from "@/lib/repo/shared";
import { appContext } from "@/lib/server";
import { addPerson, addSettlement, addTheirExpense, removePerson, removeSharedItem, togglePersonDefault } from "../actions";

export default async function Compartidos() {
  const { db, today } = await appContext();
  const [balances, history, accounts] = await Promise.all([sharedBalances(db), sharedHistory(db, undefined, 40), listAccounts(db)]);
  const def = await defaultAccount(db, accounts);
  const people = balances.map((b) => b.person);
  const owed = balances.filter((b) => b.balanceCents > 0).reduce((a, b) => a + b.balanceCents, 0);
  const owe = balances.filter((b) => b.balanceCents < 0).reduce((a, b) => a - b.balanceCents, 0);

  return (
    <div className="entrar">
      <PageHeader title="Compartidos" />

      <section className="hero mb-5 px-5 py-6 md:px-8">
        <dl className="grid max-w-md grid-cols-2 gap-6">
          <div>
            <dt className="hero-muted text-sm">Te deben</dt>
            <dd className="display mt-1 text-3xl"><Money cents={owed} /></dd>
          </div>
          <div>
            <dt className="hero-muted text-sm">Debés</dt>
            <dd className="display mt-1 text-3xl"><Money cents={owe} /></dd>
          </div>
        </dl>
        <p className="hero-muted mt-4 max-w-prose text-sm">
          Por el chat: “super 30k compartido” lo divide con los de siempre, “Sofi pagó 18k de la luz” anota tu parte y “Sofi me pagó 10k” lo descuenta.
        </p>
      </section>

      <div className="grid gap-4 md:gap-5 lg:grid-cols-12 lg:items-start">
        <div className="space-y-4 md:space-y-5 lg:col-span-7">
          <Section title="Con quién">
            {balances.length === 0 ? (
              <Empty>Sumá a las personas con las que dividís gastos (roomies, pareja, amigas) y después anotá “compartido” en el chat.</Empty>
            ) : (
              <ul className="divide-y divide-linea">
                {balances.map(({ person, balanceCents }) => (
                  <li key={person.id} className="flex flex-wrap items-center gap-3 py-3">
                    <Avatar name={person.name} tone={balanceCents > 0 ? "pos" : "neutral"} />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{person.name}</p>
                      <p className="text-xs text-gris">
                        {balanceCents > 0 ? "te debe" : balanceCents < 0 ? "le debés" : "a mano"}
                        {person.sharesByDefault ? " · entra en “compartido”" : ""}
                      </p>
                    </div>
                    <Money cents={Math.abs(balanceCents)} className={`text-lg font-semibold ${balanceCents > 0 ? "text-menta-honda" : balanceCents < 0 ? "text-coral-hondo" : "text-gris"}`} />
                    <div className="flex w-full justify-end gap-3 text-xs sm:w-auto">
                      <form action={togglePersonDefault}>
                        <input type="hidden" name="id" value={person.id} />
                        <input type="hidden" name="value" value={String(!person.sharesByDefault)} />
                        <button className="enlace">{person.sharesByDefault ? "sacar de los de siempre" : "sumar a los de siempre"}</button>
                      </form>
                      <form action={removePerson}>
                        <input type="hidden" name="id" value={person.id} />
                        <button className="borrar">quitar</button>
                      </form>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section title="Historial">
            {history.length === 0 ? (
              <Empty>Todavía no hay gastos compartidos.</Empty>
            ) : (
              <ul className="divide-y divide-linea text-[0.93rem]">
                {history.map((h) => (
                  <li key={h.id} className="group flex items-center gap-3 py-2.5">
                    <span className="num w-12 text-sm text-gris">{shortDate(h.occurredOn)}</span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate">{h.description}</p>
                      <p className="text-xs text-gris">{h.personName}</p>
                    </div>
                    <Money cents={h.amountCents} currency={h.currency} sign className={h.amountCents > 0 ? "text-menta-honda" : ""} />
                    {!h.transactionId && (
                      <form action={removeSharedItem} className="opacity-60 group-hover:opacity-100">
                        <input type="hidden" name="id" value={h.id} />
                        <button className="borrar" aria-label={`Borrar ${h.description}`}>borrar</button>
                      </form>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-3 text-xs text-gris">En verde lo que suma a lo que te deben. Lo que salió de un movimiento se borra desde Movimientos.</p>
          </Section>
        </div>

        <div className="space-y-4 md:space-y-5 lg:col-span-5">
          {people.length > 0 && (
            <Section title="Anotar un pago">
              <ActionForm action={addSettlement} className="grid gap-4">
                <PersonSelect people={people} />
                <fieldset className="grid grid-cols-2 gap-1 rounded-full bg-hueso p-1 text-sm">
                  <legend className="sr-only">Quién pagó</legend>
                  {[["in", "Me pagó"], ["out", "Le pagué"]].map(([v, l], i) => (
                    <label key={v} className="cursor-pointer rounded-full px-2 py-1.5 text-center has-[:checked]:bg-acento has-[:checked]:text-sobre-acento">
                      <input type="radio" name="direction" value={v} defaultChecked={i === 0} className="sr-only" />
                      {l}
                    </label>
                  ))}
                </fieldset>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="etiqueta" htmlFor="s-amount">Monto</label>
                    <input id="s-amount" name="amount" className="campo num" inputMode="decimal" required />
                  </div>
                  <div>
                    <label className="etiqueta" htmlFor="s-date">Fecha</label>
                    <input id="s-date" name="occurredOn" type="date" className="campo" defaultValue={today} required />
                  </div>
                </div>
                <AccountSelect accounts={accounts} defaultValue={def?.id} label="Cuenta donde entró o salió" />
                <Submit className="boton w-full">Anotar pago</Submit>
              </ActionForm>
            </Section>
          )}

          {people.length > 0 && (
            <Section title="Pagó otra persona">
              <ActionForm action={addTheirExpense} className="grid gap-4">
                <PersonSelect people={people} />
                <div>
                  <label className="etiqueta" htmlFor="t-desc">Qué pagó</label>
                  <input id="t-desc" name="description" className="campo" maxLength={200} placeholder="Luz, super, internet…" required />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div className="col-span-2">
                    <label className="etiqueta" htmlFor="t-amount">Total</label>
                    <input id="t-amount" name="amount" className="campo num" inputMode="decimal" required />
                  </div>
                  <div>
                    <label className="etiqueta" htmlFor="t-between">Entre</label>
                    <input id="t-between" name="between" type="number" min={2} max={10} className="campo num" defaultValue={Math.max(2, people.filter((p) => p.sharesByDefault).length + 1)} />
                  </div>
                </div>
                <input type="hidden" name="occurredOn" value={today} />
                <Submit className="boton w-full">Anotar mi parte</Submit>
              </ActionForm>
            </Section>
          )}

          <Section title="Sumar persona">
            <ActionForm action={addPerson} className="grid gap-4">
              <div>
                <label className="etiqueta" htmlFor="p-name">Nombre</label>
                <input id="p-name" name="name" className="campo" maxLength={60} required />
              </div>
              <div>
                <label className="etiqueta" htmlFor="p-aliases">Otros nombres que usás en el chat</label>
                <input id="p-aliases" name="aliases" className="campo" maxLength={200} placeholder="sofi, sofía" />
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="default" defaultChecked className="size-4 accent-[var(--accent)]" />
                Entra cuando digo “compartido” sin nombrar a nadie
              </label>
              <Submit className="boton-sec w-full">Sumar</Submit>
            </ActionForm>
          </Section>
        </div>
      </div>
    </div>
  );
}

function PersonSelect({ people }: { people: { id: number; name: string }[] }) {
  return (
    <div>
      <label className="etiqueta" htmlFor="personId">Persona</label>
      <select id="personId" name="personId" className="campo" required>
        {people.map((p) => (
          <option key={p.id} value={p.id}>{p.name}</option>
        ))}
      </select>
    </div>
  );
}
