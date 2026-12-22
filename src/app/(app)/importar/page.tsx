import { headers } from "next/headers";
import { ActionForm, Submit } from "@/components/forms";
import { PageHeader } from "@/components/ui";
import { configReport } from "@/lib/env";
import { getSetting } from "@/lib/repo/kv";
import { appContext } from "@/lib/server";
import { syncNow, uploadCsv } from "../actions";

const STATUS = { on: "✅ conectado", off: "⚪ sin configurar", error: "⚠️ configuración incompleta" } as const;

export default async function Importar() {
  const { db } = await appContext();
  const report = configReport();
  const lastSync = await getSetting(db, "mp_last_sync");
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "tu-app.vercel.app";
  const base = `https://${host}`;
  return (
    <>
      <PageHeader title="Importar y conexiones" />
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card">
          <h2 className="text-lg font-bold">Mercado Pago</h2>
          <p className="mt-1 text-sm">{STATUS[report.mercadopago.status]}</p>
          {lastSync && <p className="text-xs text-gris">Última sincronización: {new Date(lastSync).toLocaleString("es-AR", { timeZone: "America/Argentina/Cordoba" })}</p>}
          <p className="mt-3 text-sm text-gris">
            Los pagos nuevos llegan solos por webhook y además se revisa todo una vez por día. Con este botón traés los últimos días ahora.
          </p>
          <ActionForm action={syncNow} className="mt-3 flex items-end gap-2" resetOnSuccess={false}>
            <div>
              <label className="label" htmlFor="days">Días para atrás</label>
              <input id="days" name="days" type="number" min={1} max={365} defaultValue={30} className="input w-28" />
            </div>
            <Submit>Sincronizar ahora</Submit>
          </ActionForm>
          <p className="mt-4 text-xs text-gris">URL del webhook para cargar en Mercado Pago Developers:</p>
          <code className="mt-1 block break-all rounded-lg bg-crema p-2 text-xs">{base}/api/mercadopago/webhook</code>
        </section>

        <section className="card">
          <h2 className="text-lg font-bold">WhatsApp</h2>
          <p className="mt-1 text-sm">{STATUS[report.whatsapp.status]}</p>
          <p className="mt-3 text-xs text-gris">URL de callback para Meta:</p>
          <code className="mt-1 block break-all rounded-lg bg-crema p-2 text-xs">{base}/api/whatsapp/webhook</code>
          <h2 className="mt-6 text-lg font-bold">IA (Claude)</h2>
          <p className="mt-1 text-sm">{STATUS[report.ai.status]}</p>
          <p className="mt-1 text-xs text-gris">Solo se usa cuando el bot no entiende un mensaje, con un tope de pedidos por día.</p>
        </section>

        <section className="card lg:col-span-2">
          <h2 className="text-lg font-bold">Subir un CSV</h2>
          <p className="mt-1 text-sm text-gris">
            Sirve para el reporte de “Dinero en cuenta” o “Liquidaciones” de Mercado Pago, o el extracto de un banco. Reconoce las columnas de fecha,
            monto (negativo = gasto) y descripción. Lo que ya estaba no se duplica.
          </p>
          <ActionForm action={uploadCsv} className="mt-3 flex flex-wrap items-end gap-2">
            <input name="file" type="file" accept=".csv,text/csv" className="input max-w-sm" required />
            <Submit>Importar</Submit>
          </ActionForm>
        </section>
      </div>
    </>
  );
}
