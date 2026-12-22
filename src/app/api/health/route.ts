import { configReport } from "@/lib/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Dice qué módulos están prendidos. Nunca muestra valores, solo estados. */
export async function GET() {
  const r = configReport();
  const body = {
    ok: r.core.ok,
    core: r.core.ok ? "ok" : "faltan variables",
    whatsapp: r.whatsapp.status,
    mercadopago: r.mercadopago.status,
    ia: r.ai.status,
  };
  return Response.json(body, { status: r.core.ok ? 200 : 503, headers: { "cache-control": "no-store" } });
}
