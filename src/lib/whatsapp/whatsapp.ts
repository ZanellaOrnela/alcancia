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

export type IncomingMessage = { id: string; from: string; type: string; text: string | null; phoneNumberId: string | null };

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
