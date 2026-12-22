import { headers } from "next/headers";
import { ActionForm, Submit } from "@/components/forms";
import { PageHeader, Section } from "@/components/ui";
import { configReport } from "@/lib/env";
import { getSetting } from "@/lib/repo/kv";
import { appContext } from "@/lib/server";
import { syncNow, uploadCsv } from "../actions";

const STATUS = {
  on: { label: "Conectado", dot: "bg-menta-honda" },
  off: { label: "Sin configurar", dot: "bg-linea" },
  error: { label: "Le faltan datos", dot: "bg-coral" },
} as const;

function Estado({ status }: { status: keyof typeof STATUS }) {
  const s = STATUS[status];
  return (
    <span className="inline-flex items-center gap-2 text-sm text-tinta-2">
      <span className={`size-2 rounded-full ${s.dot}`} aria-hidden />
      {s.label}
    </span>
  );
}

export default async function Importar() {
  const { db } = await appContext();
  const report = configReport();
  const lastSync = await getSetting(db, "mp_last_sync");
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "tu-app.vercel.app";
  const base = `https://${host}`;

  return (
    <div className="entrar">
      <PageHeader title="Conexiones" kicker="De dónde entran los movimientos" />
      <div className="grid gap-4 md:gap-5 lg:grid-cols-2">
        <Section title="Mercado Pago" aside={<Estado status={report.mercadopago.status} />}>
          <p className="max-w-prose leading-relaxed text-tinta-2">
            Los pagos nuevos llegan solos y además reviso todo una vez por día. Si querés traer los últimos días ahora, usá esto.
          </p>
          {lastSync && (
            <p className="mt-2 text-sm text-gris">
              Última revisión: {new Date(lastSync).toLocaleString("es-AR", { timeZone: "America/Argentina/Cordoba", dateStyle: "short", timeStyle: "short" })}
            </p>
          )}
          <ActionForm action={syncNow} className="mt-5 flex flex-wrap items-end gap-3" resetOnSuccess={false}>
            <div>
              <label className="etiqueta" htmlFor="days">Días para atrás</label>
              <input id="days" name="days" type="number" min={1} max={365} defaultValue={30} className="campo num w-28" />
            </div>
            <Submit>Revisar ahora</Submit>
          </ActionForm>
          <p className="etiqueta mt-8">Dirección del webhook para Mercado Pago Developers</p>
          <code className="block break-all rounded-[4px] bg-hueso px-3 py-2 text-xs">{base}/api/mercadopago/webhook</code>
        </Section>

        <div className="space-y-4 md:space-y-5">
          <Section title="WhatsApp" aside={<Estado status={report.whatsapp.status} />}>
            <p className="etiqueta">Callback URL para Meta</p>
            <code className="block break-all rounded-[4px] bg-hueso px-3 py-2 text-xs">{base}/api/whatsapp/webhook</code>
          </Section>
          <Section title="Claude" aside={<Estado status={report.ai.status} />}>
            <p className="max-w-prose leading-relaxed text-tinta-2">Solo se usa cuando el bot no entiende un mensaje, con un tope de pedidos por día.</p>
          </Section>
        </div>

        <section className="hoja p-6 md:p-8 lg:col-span-2">
          <h2 className="display text-xl">Subir un CSV</h2>
          <p className="mt-2 max-w-prose leading-relaxed text-tinta-2">
            El reporte de dinero en cuenta o de liquidaciones de Mercado Pago, o el extracto de un banco. Necesita columnas de fecha, detalle y monto (negativo para gastos). Lo que ya estaba no se duplica.
          </p>
          <ActionForm action={uploadCsv} className="mt-5 flex flex-wrap items-end gap-3">
            <label className="etiqueta sr-only" htmlFor="file">Archivo CSV</label>
            <input id="file" name="file" type="file" accept=".csv,text/csv" className="campo max-w-sm file:mr-3 file:rounded-[3px] file:border-0 file:bg-hueso file:px-3 file:py-1 file:text-sm" required />
            <Submit>Importar</Submit>
          </ActionForm>
        </section>
      </div>
    </div>
  );
}
