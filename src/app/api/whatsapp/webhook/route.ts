import { after } from "next/server";
import { whatsappReceive, whatsappVerify } from "@/lib/http/webhooks";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET(req: Request) {
  return whatsappVerify(new URL(req.url));
}

export async function POST(req: Request) {
  const { response, work } = await whatsappReceive(req);
  if (work) after(() => work().catch((err) => console.error("[whatsapp] error procesando", err)));
  return response;
}
