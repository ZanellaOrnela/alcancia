import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { AiParser } from "../bot/handle";
import type { Db } from "../db/client";
import { rows } from "../db/rows";
import { isValidDate } from "../dates";
import { aiModule, type AiEnv } from "../env";
import type { Intent } from "../parser/intent";

/**
 * La IA solo se usa cuando las reglas no entienden un mensaje. Devuelve una
 * "intención" con el mismo formato que el parser local, que después se valida.
 * Hay un tope de pedidos por día (AI_DAILY_LIMIT) guardado en la base.
 */

export const AiIntentSchema = z.object({
  type: z.enum(["movimiento", "cuotas", "recurrente", "consulta", "desconocido"]),
  kind: z.enum(["gasto", "ingreso"]),
  amount_pesos: z.number().describe("Monto en la moneda indicada. 0 si no hay monto."),
  currency: z.enum(["ARS", "USD"]),
  description: z.string().describe("Descripción corta en español, 1 a 4 palabras, sin el monto."),
  date: z.string().describe("Fecha YYYY-MM-DD si el mensaje la menciona; si no, cadena vacía."),
  installments: z.number().int().describe("Cantidad de cuotas, 0 si no es en cuotas."),
  amount_is_per_installment: z.boolean(),
  frequency: z.enum(["mensual", "semanal", "anual", "ninguna"]),
  query: z.enum(["saldo", "resumen", "cuotas", "presupuestos", "fijos", "ultimos", "ninguna"]),
});
export type AiIntent = z.infer<typeof AiIntentSchema>;

const SYSTEM = `Interpretás mensajes de una persona en Argentina que anota sus finanzas personales por chat.
Respondé solo con el objeto pedido. Reglas:
- "lucas" = miles de pesos, "palo" = millón, "k" = mil. Los montos van como número (ej. 7 lucas = 7000).
- type "movimiento": un gasto o ingreso único. "cuotas": compra en cuotas (installments >= 2). "recurrente": se repite (frequency).
- type "consulta": pide información (saldo, resumen, cuotas, presupuestos, fijos, últimos movimientos); usá query.
- Si no es sobre finanzas o no se puede saber el monto, type "desconocido".
- Nunca inventes montos ni fechas que el mensaje no diga.`;

/** Suma 1 al contador del día si no llegó al tope. Devuelve false si ya no hay cupo. */
export async function takeAiQuota(db: Db, day: string, limit: number): Promise<boolean> {
  if (limit <= 0) return false;
  const result = await db.execute<{ count: number }>(sql`
    INSERT INTO ai_usage (day, count) VALUES (${day}, 1)
    ON CONFLICT (day) DO UPDATE SET count = ai_usage.count + 1
    WHERE ai_usage.count < ${limit}
    RETURNING count`);
  return rows(result).length > 0;
}

export function aiIntentToIntent(ai: AiIntent, originalText: string, today: string): Intent | null {
  const amountCents = Math.round(ai.amount_pesos * 100);
  const date = ai.date && isValidDate(ai.date) && ai.date <= today ? ai.date : null;
  const description = ai.description.trim().slice(0, 80);
  if (ai.type === "consulta") {
    if (ai.query === "ninguna") return null;
    return { type: "consulta", query: ai.query, month: null, categoryText: null };
  }
  if (ai.type === "desconocido") return null;
  if (!Number.isFinite(amountCents) || amountCents <= 0 || amountCents > 1e13) return null;
  if (ai.type === "cuotas" && ai.installments >= 2 && ai.installments <= 72) {
    return {
      type: "cuotas",
      amountCents,
      perInstallment: ai.amount_is_per_installment,
      count: ai.installments,
      currency: ai.currency,
      description: description || "Compra en cuotas",
      provider: /go ?cuotas/i.test(originalText) ? "GoCuotas" : "",
      firstDueOn: date,
      text: originalText,
    };
  }
  if (ai.type === "recurrente" && ai.frequency !== "ninguna") {
    return { type: "recurrente", kind: ai.kind, amountCents, currency: ai.currency, frequency: ai.frequency, description: description || "Fijo", startOn: date, text: originalText };
  }
  return { type: "movimiento", kind: ai.kind, amountCents, currency: ai.currency, description, date, text: `${description} ${originalText}` };
}

export type ClaudeCall = (text: string, today: string, env: AiEnv) => Promise<AiIntent | null>;

export const callClaude: ClaudeCall = async (text, today, env) => {
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 1, timeout: 20_000 });
  const response = await client.beta.messages.parse({
    model: env.ANTHROPIC_MODEL,
    max_tokens: 2000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "low", format: betaZodOutputFormat(AiIntentSchema) },
    system: SYSTEM,
    messages: [{ role: "user", content: `Hoy es ${today}. Mensaje:\n${text.slice(0, 500)}` }],
  });
  if (response.stop_reason !== "end_turn") return null;
  return response.parsed_output ?? null;
};

/** Arma el parser con IA si está configurada; si no, devuelve null y el bot usa solo reglas. */
export function makeAiParser(db: Db, call: ClaudeCall = callClaude, source: Record<string, string | undefined> = process.env): AiParser | null {
  const mod = aiModule(source);
  if (mod.status !== "on") return null;
  const env = mod.env;
  return async (text, today) => {
    const allowed = await takeAiQuota(db, today, env.AI_DAILY_LIMIT);
    if (!allowed) return { intent: null, limited: true };
    try {
      const out = await call(text, today, env);
      return { intent: out ? aiIntentToIntent(out, text, today) : null, limited: false };
    } catch (err) {
      console.error("[ai] error", err instanceof Anthropic.APIError ? `${err.status} ${err.message}` : err);
      return { intent: null, limited: false };
    }
  };
}
