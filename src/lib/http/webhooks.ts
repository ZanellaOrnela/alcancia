import { timingSafeEqual } from "node:crypto";
import { sendDailyAlerts } from "../alerts";
import { handleIncoming, handleReceipt } from "../bot/handle";
import { makeAiParser } from "../ai/claude";
import { makeReceiptReader } from "../ai/receipt";
import { refreshMep } from "../repo/rates";
import { refreshIpc } from "../repo/ipc";
import { getDb } from "../db/client";
import { todayIn } from "../dates";
import { EnvError, getCoreEnv, mercadoPagoModule, whatsappModule } from "../env";
import { getMyUserId, getPayment, importPayment, syncMercadoPago, verifyMercadoPagoSignature } from "../mercadopago/mercadopago";
import { claimEvent } from "../repo/kv";
import { materializeRecurring } from "../repo/plans";
import { downloadWhatsAppMedia, extractMessages, sameNumber, sendWhatsAppText, verifyMetaSignature } from "../whatsapp/whatsapp";

/**
 * Lógica de los endpoints públicos, separada de Next para poder testearla.
 * Cada handler devuelve la respuesta HTTP y, opcionalmente, trabajo para hacer
 * después de responder (Meta y Mercado Pago quieren un 200 rápido).
 */
export type HandlerResult = { response: Response; work?: () => Promise<void> };

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

function coreOrNull() {
  try {
    return getCoreEnv();
  } catch (e) {
    if (e instanceof EnvError) return null;
    throw e;
  }
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

// ---------- WhatsApp ----------

export function whatsappVerify(url: URL): Response {
  const mod = whatsappModule();
  if (mod.status !== "on" || !coreOrNull()) return json(503, { error: "WhatsApp no está configurado" });
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token") ?? "";
  const challenge = url.searchParams.get("hub.challenge") ?? "";
  if (mode === "subscribe" && safeEqual(token, mod.env.WHATSAPP_VERIFY_TOKEN) && /^[\w-]{1,200}$/.test(challenge)) {
    return new Response(challenge, { status: 200, headers: { "content-type": "text/plain" } });
  }
  return json(403, { error: "token inválido" });
}

export async function whatsappReceive(req: Request, fetchImpl: typeof fetch = fetch): Promise<HandlerResult> {
  const mod = whatsappModule();
  const core = coreOrNull();
  if (mod.status !== "on" || !core) return { response: json(503, { error: "WhatsApp no está configurado" }) };
  const raw = await req.text();
  if (raw.length > 1_000_000) return { response: json(413, { error: "demasiado grande" }) };
  if (!verifyMetaSignature(raw, req.headers.get("x-hub-signature-256"), mod.env.WHATSAPP_APP_SECRET)) {
    return { response: json(401, { error: "firma inválida" }) };
  }
  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return { response: json(400, { error: "json inválido" }) };
  }
  const env = mod.env;
  const messages = extractMessages(payload).filter((m) => !m.phoneNumberId || m.phoneNumberId === env.WHATSAPP_PHONE_NUMBER_ID);
  const work = async () => {
    const db = getDb();
    for (const m of messages) {
      if (!sameNumber(m.from, env.WHATSAPP_ALLOWED_NUMBER)) {
        console.warn("[whatsapp] mensaje de un número no autorizado, ignorado");
        continue;
      }
      if (!(await claimEvent(db, `wa:${m.id}`))) continue; // Meta reintenta: no procesar dos veces
      const today = todayIn(core.APP_TIMEZONE);
      let reply: string;
      if (m.text !== null) {
        reply = await handleIncoming(db, m.text, { channel: "whatsapp", today, ai: makeAiParser(db) });
      } else if (m.image) {
        const reader = makeReceiptReader(db);
        const media = reader ? await downloadWhatsAppMedia(env, m.image.mediaId, fetchImpl) : null;
        reply =
          reader && !media
            ? "No pude bajar la foto (tiene que ser JPG, PNG o WEBP de hasta 5 MB). Probá mandarla de nuevo."
            : await handleReceipt(
                db,
                { base64: media?.data.toString("base64") ?? "", mediaType: media?.mimeType ?? "image/jpeg" },
                m.image.caption,
                { channel: "whatsapp", today, ai: makeAiParser(db), reader },
              );
      } else {
        reply = "Por ahora entiendo mensajes de texto y fotos de tickets.";
      }
      await sendWhatsAppText(env, m.from, reply, fetchImpl);
    }
  };
  return { response: json(200, { ok: true }), work };
}

// ---------- Mercado Pago ----------

export async function mercadoPagoReceive(req: Request, fetchImpl: typeof fetch = fetch): Promise<HandlerResult> {
  const mod = mercadoPagoModule();
  const core = coreOrNull();
  if (mod.status !== "on" || !core) return { response: json(503, { error: "Mercado Pago no está configurado" }) };
  const url = new URL(req.url);
  const raw = await req.text();
  if (raw.length > 100_000) return { response: json(413, { error: "demasiado grande" }) };
  let body: { type?: string; topic?: string; data?: { id?: string | number } } = {};
  try {
    body = raw ? JSON.parse(raw) : {};
  } catch {
    return { response: json(400, { error: "json inválido" }) };
  }
  const dataId = url.searchParams.get("data.id") ?? url.searchParams.get("id") ?? (body.data?.id != null ? String(body.data.id) : null);
  const valid = verifyMercadoPagoSignatureFromRequest(req, dataId, mod.env.MP_WEBHOOK_SECRET);
  if (!valid) return { response: json(401, { error: "firma inválida" }) };
  const type = url.searchParams.get("type") ?? url.searchParams.get("topic") ?? body.type ?? body.topic;
  if (type !== "payment" || !dataId || !/^\d+$/.test(dataId)) return { response: json(200, { ok: true, ignored: true }) };
  const env = mod.env;
  const work = async () => {
    const db = getDb();
    const userId = await getMyUserId(db, env, fetchImpl);
    const payment = await getPayment(env, dataId, fetchImpl);
    await importPayment(db, payment, userId, core.APP_TIMEZONE);
  };
  return { response: json(200, { ok: true }), work };
}

function verifyMercadoPagoSignatureFromRequest(req: Request, dataId: string | null, secret: string): boolean {
  return verifyMercadoPagoSignature({
    signatureHeader: req.headers.get("x-signature"),
    requestId: req.headers.get("x-request-id"),
    dataId,
    secret,
  });
}

// ---------- Cron diario ----------

export async function dailyCron(req: Request, fetchImpl: typeof fetch = fetch): Promise<Response> {
  const core = coreOrNull();
  if (!core) return json(503, { error: "configuración incompleta" });
  const auth = req.headers.get("authorization") ?? "";
  if (!safeEqual(auth, `Bearer ${core.CRON_SECRET}`)) return json(401, { error: "no autorizado" });
  const db = getDb();
  const today = todayIn(core.APP_TIMEZONE);
  const fijos = await materializeRecurring(db, today);
  let mercadopago: unknown = "apagado";
  const mp = mercadoPagoModule();
  if (mp.status === "on") {
    try {
      mercadopago = await syncMercadoPago(db, mp.env, { tz: core.APP_TIMEZONE }, fetchImpl);
    } catch (err) {
      console.error("[cron] mercado pago", err);
      mercadopago = "error";
    }
  }
  const dolar = (await refreshMep(db, today, fetchImpl)) ? "ok" : "sin cotización";
  const inflacion = (await refreshIpc(db, today, fetchImpl)) ? "ok" : "sin datos";
  let avisos: unknown = "apagado";
  const wa = whatsappModule();
  if (wa.status === "on") {
    try {
      avisos = await sendDailyAlerts(db, wa.env, today, fetchImpl);
    } catch (err) {
      console.error("[cron] avisos", err);
      avisos = "error";
    }
  }
  return json(200, { ok: true, today, fijos, mercadopago, dolar, inflacion, avisos });
}
