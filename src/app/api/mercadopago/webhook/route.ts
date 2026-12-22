import { after } from "next/server";
import { mercadoPagoReceive } from "@/lib/http/webhooks";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function POST(req: Request) {
  const { response, work } = await mercadoPagoReceive(req);
  if (work) after(() => work().catch((err) => console.error("[mercadopago] error procesando", err)));
  return response;
}
