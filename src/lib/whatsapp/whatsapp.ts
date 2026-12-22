import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { WhatsAppEnv } from "../env";

/** Meta firma cada POST con HMAC-SHA256 del cuerpo crudo usando el App Secret. */
export function verifyMetaSignature(rawBody: string, header: string | null, appSecret: string): boolean {
  if (!header || !header.startsWith("sha256=")) return false;
  const received = Buffer.from(header.slice("sha256=".length), "hex");
  const expected = createHmac("sha256", appSecret).update(rawBody, "utf8").digest();
  return received.length === expected.length && timingSafeEqual(received, expected);
}

const MessageSchema = z.object({
  from: z.string(),
  id: z.string(),
  timestamp: z.string().optional(),
  type: z.string(),
  text: z.object({ body: z.string() }).optional(),
  image: z.object({ id: z.string(), mime_type: z.string().optional(), caption: z.string().optional() }).optional(),
});

const PayloadSchema = z.object({
  object: z.string(),
  entry: z.array(
    z.object({
      changes: z.array(
        z.object({
          field: z.string().optional(),
          value: z.object({
            metadata: z.object({ phone_number_id: z.string() }).optional(),
            messages: z.array(MessageSchema).optional(),
          }),
        }),
      ),
    }),
  ),
});

export type IncomingImage = { mediaId: string; mimeType: string; caption: string };
export type IncomingMessage = {
  id: string;
  from: string;
  type: string;
  text: string | null;
  image: IncomingImage | null;
  phoneNumberId: string | null;
};

/** Saca los mensajes entrantes del payload de Meta (ignora estados de entrega y otros eventos). */
export function extractMessages(payload: unknown): IncomingMessage[] {
  const parsed = PayloadSchema.safeParse(payload);
  if (!parsed.success || parsed.data.object !== "whatsapp_business_account") return [];
  const out: IncomingMessage[] = [];
  for (const entry of parsed.data.entry) {
    for (const change of entry.changes) {
      for (const m of change.value.messages ?? []) {
        out.push({
          id: m.id,
          from: m.from.replace(/\D/g, ""),
          type: m.type,
          text: m.type === "text" ? (m.text?.body ?? null) : null,
          image:
            m.type === "image" && m.image
              ? { mediaId: m.image.id, mimeType: m.image.mime_type ?? "image/jpeg", caption: (m.image.caption ?? "").slice(0, 300) }
              : null,
          phoneNumberId: change.value.metadata?.phone_number_id ?? null,
        });
      }
    }
  }
  return out;
}

/**
 * Argentina: WhatsApp manda los números móviles como 549 + área + número, pero
 * para responder a veces hay que usar 54 + área + 15... Comparamos sin el 9.
 */
export function sameNumber(a: string, b: string): boolean {
  const norm = (n: string) => {
    const d = n.replace(/\D/g, "");
    return d.startsWith("549") ? `54${d.slice(3)}` : d;
  };
  return norm(a) === norm(b);
}

export async function sendWhatsAppText(env: WhatsAppEnv, to: string, body: string, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const url = `https://graph.facebook.com/${env.WHATSAPP_GRAPH_VERSION}/${env.WHATSAPP_PHONE_NUMBER_ID}/messages`;
  const res = await fetchImpl(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", to, type: "text", text: { body: body.slice(0, 4000), preview_url: false } }),
  });
  if (!res.ok) {
    console.error("[whatsapp] envío falló", res.status, (await res.text()).slice(0, 300));
    return false;
  }
  return true;
}

export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;
export type ImageType = (typeof IMAGE_TYPES)[number];
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/** El link de descarga que da Meta tiene que ser de sus servidores: no mandamos el token a otro lado. */
export function isMetaMediaUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" && /(^|\.)(fbsbx\.com|whatsapp\.net|facebook\.com|fbcdn\.net)$/.test(u.hostname);
  } catch {
    return false;
  }
}

/** Baja una foto que te mandaron por WhatsApp (dos pasos: pedir el link y bajar el archivo). */
export async function downloadWhatsAppMedia(
  env: WhatsAppEnv,
  mediaId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ data: Buffer; mimeType: ImageType } | null> {
  if (!/^\d+$/.test(mediaId)) return null;
  const auth = { Authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN}` };
  const meta = await fetchImpl(`https://graph.facebook.com/${env.WHATSAPP_GRAPH_VERSION}/${mediaId}`, { headers: auth });
  if (!meta.ok) return null;
  const info = z.object({ url: z.string(), mime_type: z.string(), file_size: z.number().optional() }).safeParse(await meta.json());
  if (!info.success || !isMetaMediaUrl(info.data.url)) return null;
  const mimeType = info.data.mime_type.split(";")[0]!.trim() as ImageType;
  if (!IMAGE_TYPES.includes(mimeType)) return null;
  if ((info.data.file_size ?? 0) > MAX_IMAGE_BYTES) return null;
  const file = await fetchImpl(info.data.url, { headers: auth });
  if (!file.ok) return null;
  const data = Buffer.from(await file.arrayBuffer());
  if (data.length === 0 || data.length > MAX_IMAGE_BYTES) return null;
  return { data, mimeType };
}

/** Mensaje con plantilla aprobada (lo único que deja Meta fuera de las 24 horas de charla). */
export async function sendWhatsAppTemplate(
  env: WhatsAppEnv,
  to: string,
  name: string,
  language: string,
  bodyText: string,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  const url = `https://graph.facebook.com/${env.WHATSAPP_GRAPH_VERSION}/${env.WHATSAPP_PHONE_NUMBER_ID}/messages`;
  const text = bodyText.replace(/[\r\n\t]+/g, " ").replace(/ {4,}/g, "   ").slice(0, 1000);
  const res = await fetchImpl(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to,
      type: "template",
      template: { name, language: { code: language }, components: [{ type: "body", parameters: [{ type: "text", text }] }] },
    }),
  });
  if (!res.ok) {
    console.error("[whatsapp] plantilla falló", res.status, (await res.text()).slice(0, 300));
    return false;
  }
  return true;
}
