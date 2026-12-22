import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { Db } from "../db/client";
import { toLocalDate } from "../dates";
import type { MercadoPagoEnv } from "../env";
import { fallbackCategory, listAccounts, listCategories, matchCategory } from "../repo/catalog";
import { getSetting, setSetting } from "../repo/kv";
import { createInstallmentPlan } from "../repo/plans";
import { createTransactionOnce } from "../repo/transactions";

const API = "https://api.mercadopago.com";

// ---------- Firma del webhook ----------

/**
 * Mercado Pago manda `x-signature: ts=...,v1=...` y `x-request-id`. La firma es
 * HMAC-SHA256 (clave secreta del webhook) de:  id:<data.id>;request-id:<x-request-id>;ts:<ts>;
 * data.id viene en la URL; si es alfanumérico va en minúsculas. Rechazamos
 * notificaciones con ts de hace más de `toleranceSec` para evitar reenvíos viejos.
 */
export function verifyMercadoPagoSignature(input: {
  signatureHeader: string | null;
  requestId: string | null;
  dataId: string | null;
  secret: string;
  nowMs?: number;
  toleranceSec?: number;
}): boolean {
  if (!input.signatureHeader) return false;
  const parts = Object.fromEntries(
    input.signatureHeader.split(",").map((p) => {
      const [k, ...v] = p.trim().split("=");
      return [k?.trim() ?? "", v.join("=").trim()];
    }),
  ) as Record<string, string>;
  const ts = parts.ts;
  const v1 = parts.v1;
  if (!ts || !v1 || !/^\d+$/.test(ts) || !/^[0-9a-f]+$/i.test(v1)) return false;
  const tolerance = input.toleranceSec ?? 600;
  const tsMs = ts.length > 11 ? Number(ts) : Number(ts) * 1000;
  if (Math.abs((input.nowMs ?? Date.now()) - tsMs) > tolerance * 1000) return false;

  let manifest = "";
  if (input.dataId) manifest += `id:${/[a-z]/i.test(input.dataId) ? input.dataId.toLowerCase() : input.dataId};`;
  if (input.requestId) manifest += `request-id:${input.requestId};`;
  manifest += `ts:${ts};`;
  const expected = createHmac("sha256", input.secret).update(manifest).digest();
  const received = Buffer.from(v1, "hex");
  return received.length === expected.length && timingSafeEqual(received, expected);
}

// ---------- API ----------

export const PaymentSchema = z.object({
  id: z.union([z.number(), z.string()]).transform(String),
  status: z.string(),
  date_created: z.string().nullish(),
  date_approved: z.string().nullish(),
  transaction_amount: z.number(),
  currency_id: z.string().nullish(),
  description: z.string().nullish(),
  operation_type: z.string().nullish(),
  payment_type_id: z.string().nullish(),
  installments: z.number().nullish(),
  collector_id: z.union([z.number(), z.string()]).nullish().transform((v) => (v == null ? null : String(v))),
  payer: z.object({ id: z.union([z.number(), z.string()]).nullish().transform((v) => (v == null ? null : String(v))) }).nullish(),
  transaction_details: z.object({ installment_amount: z.number().nullish() }).nullish(),
});
export type MpPayment = z.infer<typeof PaymentSchema>;

type Fetch = typeof fetch;

async function mpGet<T>(env: MercadoPagoEnv, path: string, schema: z.ZodType<T>, fetchImpl: Fetch): Promise<T> {
  const res = await fetchImpl(`${API}${path}`, { headers: { Authorization: `Bearer ${env.MP_ACCESS_TOKEN}` } });
  if (!res.ok) throw new Error(`Mercado Pago respondió ${res.status} en ${path.split("?")[0]}`);
  return schema.parse(await res.json());
}

export async function getMyUserId(db: Db, env: MercadoPagoEnv, fetchImpl: Fetch = fetch): Promise<string> {
  const cached = await getSetting(db, "mp_user_id");
  if (cached) return cached;
  const me = await mpGet(env, "/users/me", z.object({ id: z.union([z.number(), z.string()]).transform(String) }), fetchImpl);
  await setSetting(db, "mp_user_id", me.id);
  return me.id;
}

export async function getPayment(env: MercadoPagoEnv, id: string, fetchImpl: Fetch = fetch): Promise<MpPayment> {
  if (!/^\d+$/.test(id)) throw new Error("id de pago inválido");
  return mpGet(env, `/v1/payments/${id}`, PaymentSchema, fetchImpl);
}

const SearchSchema = z.object({
  results: z.array(z.unknown()),
  paging: z.object({ total: z.number(), limit: z.number(), offset: z.number() }).optional(),
});

/** Busca pagos donde sos quien cobra (ingresos) o quien paga (gastos) desde una fecha. */
export async function searchPayments(
  env: MercadoPagoEnv,
  opts: { role: "collector" | "payer"; userId: string; beginIso: string; endIso: string },
  fetchImpl: Fetch = fetch,
): Promise<MpPayment[]> {
  const out: MpPayment[] = [];
  for (let offset = 0; offset < 1000; offset += 50) {
    const params = new URLSearchParams({
      sort: "date_created",
      criteria: "desc",
      range: "date_created",
      begin_date: opts.beginIso,
      end_date: opts.endIso,
      limit: "50",
      offset: String(offset),
    });
    params.set(opts.role === "payer" ? "payer.id" : "collector.id", opts.userId);
    const page = await mpGet(env, `/v1/payments/search?${params}`, SearchSchema, fetchImpl);
    for (const r of page.results) {
      const p = PaymentSchema.safeParse(r);
      if (p.success) out.push(p.data);
    }
    if (page.results.length < 50) break;
  }
  return out;
}

// ---------- Guardar en la app ----------

export type ImportResult = "creado" | "repetido" | "ignorado";

/**
 * Convierte un pago de Mercado Pago en un movimiento. Solo pagos aprobados en
 * los que tu cuenta participa. Si pagaste en cuotas, arma el plan de cuotas.
 */
export async function importPayment(db: Db, payment: MpPayment, myUserId: string, tz: string): Promise<ImportResult> {
  if (payment.status !== "approved") return "ignorado";
  const isIncome = payment.collector_id === myUserId;
  const isExpense = payment.payer?.id === myUserId;
  if (isIncome === isExpense) return "ignorado"; // ni nuestro, o pago a uno mismo
  const currency = payment.currency_id === "USD" ? "USD" : payment.currency_id === "ARS" || !payment.currency_id ? "ARS" : null;
  if (!currency) return "ignorado";
  const amountCents = Math.round(payment.transaction_amount * 100);
  if (amountCents <= 0) return "ignorado";

  const when = payment.date_approved ?? payment.date_created;
  const occurredOn = when ? toLocalDate(new Date(when), tz) : toLocalDate(new Date(), tz);
  const kind = isIncome ? "ingreso" : "gasto";
  const description = (payment.description?.trim() || (isIncome ? "Cobro Mercado Pago" : "Pago Mercado Pago")).slice(0, 120);

  const [accs, cats] = await Promise.all([listAccounts(db), listCategories(db)]);
  const account = accs.find((a) => a.isMercadoPago) ?? null;
  const category = matchCategory(cats, description, kind) ?? fallbackCategory(cats, kind);
  const externalId = `mp:${payment.id}`;

  const installments = payment.installments ?? 1;
  if (kind === "gasto" && installments >= 2 && installments <= 72) {
    const { created } = await createInstallmentPlan(db, {
      description,
      totalCents: amountCents,
      installmentsCount: installments,
      currency,
      firstDueOn: occurredOn,
      accountId: account?.id ?? null,
      categoryId: category?.id ?? null,
      provider: "Mercado Pago",
      externalId,
      source: "mercadopago",
    });
    return created ? "creado" : "repetido";
  }

  const tx = await createTransactionOnce(db, {
    kind,
    amountCents,
    currency,
    occurredOn,
    description,
    accountId: account?.id ?? null,
    categoryId: category?.id ?? null,
    source: "mercadopago",
    externalId,
  });
  return tx ? "creado" : "repetido";
}

/** Trae los pagos de los últimos `days` días (por defecto desde la última sincronización). */
export async function syncMercadoPago(
  db: Db,
  env: MercadoPagoEnv,
  opts: { tz: string; now?: Date; days?: number },
  fetchImpl: Fetch = fetch,
): Promise<{ creados: number; repetidos: number; ignorados: number }> {
  const now = opts.now ?? new Date();
  const userId = await getMyUserId(db, env, fetchImpl);
  const last = await getSetting(db, "mp_last_sync");
  const fallbackStart = new Date(now.getTime() - (opts.days ?? 30) * 86400_000);
  // Volvemos 2 días atrás de la última sync por si algún pago se aprobó tarde.
  const start = last && !opts.days ? new Date(Math.min(new Date(last).getTime() - 2 * 86400_000, now.getTime())) : fallbackStart;
  const range = { beginIso: start.toISOString(), endIso: now.toISOString(), userId };
  const payments = [
    ...(await searchPayments(env, { ...range, role: "collector" }, fetchImpl)),
    ...(await searchPayments(env, { ...range, role: "payer" }, fetchImpl)),
  ];
  const result = { creados: 0, repetidos: 0, ignorados: 0 };
  const seen = new Set<string>();
  for (const p of payments) {
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    const r = await importPayment(db, p, userId, opts.tz);
    if (r === "creado") result.creados++;
    else if (r === "repetido") result.repetidos++;
    else result.ignorados++;
  }
  await setSetting(db, "mp_last_sync", now.toISOString());
  return result;
}
