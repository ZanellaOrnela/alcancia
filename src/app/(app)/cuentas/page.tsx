import { ActionForm, Submit } from "@/components/forms";
import { Money, PageHeader, Section } from "@/components/ui";
import { defaultAccount, listAccounts, listCategories } from "@/lib/repo/catalog";
import { accountBalances } from "@/lib/repo/transactions";
import { appContext } from "@/lib/server";
import { addAccount, addCategory, saveCardDays, saveManualRate, setDefaultAccount, setTheme, toggleAlerts } from "../actions";
import { alertsEnabled } from "@/lib/alerts";
import { whatsappModule } from "@/lib/env";
import { getSetting } from "@/lib/repo/kv";
import { currentRate } from "@/lib/repo/rates";
import { shortDate } from "@/lib/dates";
import { cookies } from "next/headers";
import { parseTheme, THEME_COOKIE, THEMES } from "@/lib/theme";

const KIND = { efectivo: "Efectivo", banco: "Banco", billetera: "Billetera virtual", tarjeta_credito: "Tarjeta de crédito" } as const;

export default async function Cuentas() {
  const { db, today } = await appContext();
  const [accounts, balances, categories] = await Promise.all([listAccounts(db), accountBalances(db, today), listCategories(db)]);
  const def = await defaultAccount(db, accounts);
  const [rate, manualRaw, alertsOn] = await Promise.all([currentRate(db), getSetting(db, "dolar_mep_manual"), alertsEnabled(db)]);
  const wa = whatsappModule();
  const templateReady = wa.status === "on" && Boolean(wa.env.WHATSAPP_TEMPLATE_NAME);
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);
  const gastos = categories.filter((c) => c.kind === "gasto");
  const ingresos = categories.filter((c) => c.kind === "ingreso");

  return (
    <div className="entrar">
      <PageHeader title="Cuentas y ajustes" />
      <section aria-labelledby="apariencia" className="mb-5">
        <h2 id="apariencia" className="display mb-3 text-lg">Apariencia</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          {THEMES.map((t) => (
            <form key={t.id} action={setTheme}>
              <input type="hidden" name="theme" value={t.id} />
              <button
                data-theme={t.id}
                aria-pressed={theme === t.id}
                className={`w-full rounded-[var(--r-md)] p-4 text-left transition-transform active:scale-[0.99] ${theme === t.id ? "ring-2 ring-[var(--accent)]" : ""}`}
                style={{ background: "var(--bg)", color: "var(--text)", fontFamily: "var(--font-body)" }}
              >
                <span className="flex items-center gap-2">
                  <span className="size-4 rounded-full" style={{ background: "var(--accent)" }} />
                  <span className="font-semibold">{t.name}</span>
                </span>
                <span className="mt-1 block text-sm" style={{ color: "var(--muted)" }}>{t.description}</span>
              </button>
            </form>
          ))}
        </div>
      </section>
      <div className="mb-5 grid gap-4 md:gap-5 lg:grid-cols-2">
        <Section title="Dólar">
          <p className="text-sm text-tinta-2">
            {rate
              ? <>Uso {rate.source === "manual" ? "el valor que cargaste" : `el MEP del ${shortDate(rate.day)}`}: <Money cents={rate.buyCents} className="font-semibold text-tinta" /> por dólar, para pasar tus dólares a pesos.</>
              : "Todavía no tengo cotización. Se baja sola una vez por día (dólar MEP de dolarapi.com)."}
          </p>
          <ActionForm action={saveManualRate} className="mt-4 grid grid-cols-[1fr_auto] items-end gap-2" resetOnSuccess={false}>
            <div>
              <label className="etiqueta" htmlFor="rate">Usar un valor fijo (vacío = MEP del día)</label>
              <input id="rate" name="rate" className="campo num" inputMode="decimal" defaultValue={manualRaw ? String(JSON.parse(manualRaw).buyCents / 100) : ""} placeholder="1.200" />
            </div>
            <Submit className="boton-sec">Guardar</Submit>
          </ActionForm>
        </Section>

        <Section title="Avisos por WhatsApp">
          <p className="text-sm text-tinta-2">
            Un mensaje por día, solo si hay algo: lo que vence mañana, cuando llegás al 80% o te pasás de un tope, y los lunes cómo fue la semana.
            Meta cobra cada aviso. Si me escribiste en las últimas 24 horas sale como mensaje común; si no, hace falta una plantilla aprobada.
          </p>
          {wa.status !== "on" ? (
            <p className="mt-4 text-sm text-gris">Primero conectá WhatsApp (mirá Conexiones).</p>
          ) : (
            <form action={toggleAlerts} className="mt-4 flex flex-wrap items-center gap-3">
              <input type="hidden" name="value" value={alertsOn ? "off" : "on"} />
              <button className={alertsOn ? "boton-sec" : "boton"}>{alertsOn ? "Apagar avisos" : "Prender avisos"}</button>
              <span className="text-sm text-gris">
                {alertsOn ? "Prendidos." : "Apagados."}
                {!templateReady && " Sin plantilla (WHATSAPP_TEMPLATE_NAME) solo salen si me escribiste en las últimas 24 horas."}
              </span>
            </form>
          )}
        </Section>
      </div>

      <p className="mb-5 text-sm text-tinta-2">
        Respaldo: <a href="/api/exportar" className="enlace" download>bajar todos tus movimientos en Excel (CSV)</a>.
      </p>

      <div className="grid gap-4 md:gap-5 lg:grid-cols-2">
        <div>
          <Section title="Cuentas">
            <ul className="divide-y divide-linea">
              {accounts.map((a) => {
                const b = balances.find((x) => x.accountId === a.id);
                return (
                  <li key={a.id} className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 py-4">
                    <p className="text-lg">{a.name}</p>
                    <Money cents={b?.balanceCents ?? 0} currency={a.currency} className={`text-right text-lg ${(b?.balanceCents ?? 0) < 0 ? "text-coral-hondo" : ""}`} />
                    <p className="text-sm text-tinta-2">
                      {KIND[a.kind]}
                      {a.aliases && <> · en el chat: {a.aliases.split(",").map((x) => x.trim()).filter(Boolean).join(", ")}</>}
                    </p>
                    {a.kind === "tarjeta_credito" && (
                      <ActionForm action={saveCardDays} className="order-last col-span-2 mt-2 flex flex-wrap items-end gap-2 text-sm" resetOnSuccess={false}>
                        <input type="hidden" name="accountId" value={a.id} />
                        <div>
                          <label className="etiqueta" htmlFor={`cl-${a.id}`}>Cierra el día</label>
                          <input id={`cl-${a.id}`} name="closingDay" type="number" min={1} max={31} className="campo num w-24" defaultValue={a.closingDay ?? ""} />
                        </div>
                        <div>
                          <label className="etiqueta" htmlFor={`du-${a.id}`}>Vence el día</label>
                          <input id={`du-${a.id}`} name="dueDay" type="number" min={1} max={31} className="campo num w-24" defaultValue={a.dueDay ?? ""} />
                        </div>
                        <Submit className="boton-sec">Guardar</Submit>
                      </ActionForm>
                    )}
                    <div className="text-right text-sm">
                      {def?.id === a.id ? (
                        <span className="text-gris">cuenta por defecto</span>
                      ) : (
                        <form action={setDefaultAccount}>
                          <input type="hidden" name="id" value={a.id} />
                          <button className="enlace text-tinta-2">usar por defecto</button>
                        </form>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </Section>

          <div className="hoja mt-4 p-6">
            <h3 className="display text-lg">Nueva cuenta</h3>
            <ActionForm action={addAccount} className="mt-4 grid gap-4 sm:grid-cols-2">
              <div>
                <label className="etiqueta" htmlFor="name">Nombre</label>
                <input id="name" name="name" className="campo" required maxLength={60} placeholder="Visa Galicia" />
              </div>
              <div>
                <label className="etiqueta" htmlFor="kind">Tipo</label>
                <select id="kind" name="kind" className="campo" defaultValue="banco">
                  {Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </div>
              <div>
                <label className="etiqueta" htmlFor="opening">Saldo de hoy</label>
                <input id="opening" name="opening" className="campo num" inputMode="decimal" placeholder="Negativo si es deuda" />
              </div>
              <div>
                <label className="etiqueta" htmlFor="currency">Moneda</label>
                <select id="currency" name="currency" className="campo" defaultValue="ARS">
                  <option value="ARS">Pesos</option>
                  <option value="USD">Dólares</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="etiqueta" htmlFor="aliases">Cómo la nombrás en el chat</label>
                <input id="aliases" name="aliases" className="campo" placeholder="visa, galicia, tarjeta" maxLength={200} />
              </div>
              <div><Submit>Crear cuenta</Submit></div>
            </ActionForm>
          </div>
        </div>

        <div>
          <Section title="Categorías">
            <p className="mb-5 max-w-prose text-sm leading-relaxed text-tinta-2">
              Las palabras de cada categoría sirven para adivinar dónde va lo que escribís o importás. Si “helado” cae en Comida y salidas, es porque está en esa lista.
            </p>
            {[["Gastos", gastos], ["Ingresos", ingresos] as const].map(([label, list]) => (
              <div key={label as string} className="mb-6">
                <p className="rotulo mb-2">{label as string}</p>
                <ul className="divide-y divide-linea text-[0.93rem]">
                  {(list as typeof categories).map((c) => (
                    <li key={c.id} className="py-2">
                      {c.name}
                      {c.keywords && (
                        <span className="text-gris"> — {c.keywords.split(",").slice(0, 5).join(", ")}{c.keywords.split(",").length > 5 ? "…" : ""}</span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </Section>

          <div className="hoja p-6">
            <h3 className="display text-lg">Nueva categoría</h3>
            <ActionForm action={addCategory} className="mt-4 grid gap-4 sm:grid-cols-3">
              <input type="hidden" name="emoji" value="" />
              <div className="sm:col-span-2">
                <label className="etiqueta" htmlFor="cname">Nombre</label>
                <input id="cname" name="name" className="campo" required maxLength={40} placeholder="Café" />
              </div>
              <div>
                <label className="etiqueta" htmlFor="ckind">Tipo</label>
                <select id="ckind" name="kind" className="campo" defaultValue="gasto">
                  <option value="gasto">Gasto</option>
                  <option value="ingreso">Ingreso</option>
                </select>
              </div>
              <div className="sm:col-span-3">
                <label className="etiqueta" htmlFor="keywords">Palabras que la identifican</label>
                <input id="keywords" name="keywords" className="campo" maxLength={500} placeholder="café, cafetería, medialunas" />
              </div>
              <div><Submit>Crear categoría</Submit></div>
            </ActionForm>
          </div>
        </div>
      </div>
    </div>
  );
}
