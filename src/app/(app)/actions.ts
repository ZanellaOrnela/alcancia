"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { parseTheme, THEME_COOKIE } from "@/lib/theme";
import { z } from "zod";
import type { ActionState } from "@/components/forms";
import { requireSession } from "@/lib/auth/guard";
import { handleIncoming } from "@/lib/bot/handle";
import { makeAiParser } from "@/lib/ai/claude";
import { isValidDate } from "@/lib/dates";
import { mercadoPagoModule } from "@/lib/env";
import { importCsv } from "@/lib/mercadopago/csv";
import { syncMercadoPago } from "@/lib/mercadopago/mercadopago";
import { parseAmount } from "@/lib/money";
import { setBudget } from "@/lib/repo/budgets";
import { createAccount, createCategory, fallbackCategory, listCategories, matchCategory } from "@/lib/repo/catalog";
import type { Db } from "@/lib/db/client";
import { setSetting } from "@/lib/repo/kv";
import { createInstallmentPlan, createRecurringRule, deletePlan, deleteRule, materializeRecurring, setRuleActive } from "@/lib/repo/plans";
import { createTransaction, deleteTransaction } from "@/lib/repo/transactions";
import { appContext } from "@/lib/server";

const ok = (message: string): ActionState => ({ ok: true, message, nonce: Date.now() });
const fail = (message: string): ActionState => ({ ok: false, message });

const amount = z
  .string()
  .transform((v, ctx) => {
    const cents = parseAmount(v);
    if (cents === null) {
      ctx.addIssue({ code: "custom", message: "Monto inválido" });
      return z.NEVER;
    }
    return cents;
  });
const date = z.string().refine(isValidDate, "Fecha inválida");
const optionalId = z
  .string()
  .optional()
  .transform((v) => (v && /^\d+$/.test(v) ? Number(v) : null));
const id = z.string().regex(/^\d+$/).transform(Number);
const currency = z.enum(["ARS", "USD"]).default("ARS");
const text = (max: number) => z.string().trim().max(max);

function form(data: FormData): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of data.entries()) if (typeof v === "string") out[k] = v;
  return out;
}

function firstError(err: z.ZodError): string {
  return err.issues[0]?.message ?? "Datos inválidos";
}

/** Si no eligieron categoría, la adivinamos por la descripción (igual que el chat). */
async function guessCategory(db: Db, categoryId: number | null, description: string, kind: "gasto" | "ingreso" | "transferencia") {
  if (categoryId || kind === "transferencia") return categoryId;
  const cats = await listCategories(db);
  return (matchCategory(cats, description, kind) ?? fallbackCategory(cats, kind))?.id ?? null;
}

function refresh() {
  revalidatePath("/", "layout");
}

// ---------- Movimientos ----------

const TxSchema = z.object({
  kind: z.enum(["gasto", "ingreso", "transferencia"]),
  amount,
  currency,
  occurredOn: date,
  description: text(200).default(""),
  accountId: optionalId,
  toAccountId: optionalId,
  categoryId: optionalId,
});

export async function addTransaction(_: ActionState, data: FormData): Promise<ActionState> {
  await requireSession();
  const parsed = TxSchema.safeParse(form(data));
  if (!parsed.success) return fail(firstError(parsed.error));
  const { db } = await appContext();
  try {
    const categoryId = await guessCategory(db, parsed.data.categoryId, parsed.data.description, parsed.data.kind);
    await createTransaction(db, { ...parsed.data, categoryId, amountCents: parsed.data.amount, source: "manual" });
  } catch (e) {
    return fail(e instanceof Error ? e.message : "No se pudo guardar");
  }
  refresh();
  return ok("Listo, guardado.");
}

export async function removeTransaction(data: FormData): Promise<void> {
  await requireSession();
  const parsed = id.safeParse(data.get("id"));
  if (!parsed.success) return;
  const { db } = await appContext();
  await deleteTransaction(db, parsed.data);
  refresh();
}

// ---------- Cuotas ----------

const PlanSchema = z.object({
  description: text(200).min(1, "Poné una descripción"),
  amount,
  mode: z.enum(["total", "cuota"]),
  count: z.coerce.number().int().min(2, "Mínimo 2 cuotas").max(72, "Máximo 72 cuotas"),
  currency,
  firstDueOn: date,
  accountId: optionalId,
  categoryId: optionalId,
  provider: text(60).default(""),
});

export async function addPlan(_: ActionState, data: FormData): Promise<ActionState> {
  await requireSession();
  const parsed = PlanSchema.safeParse(form(data));
  if (!parsed.success) return fail(firstError(parsed.error));
  const p = parsed.data;
  const { db } = await appContext();
  try {
    await createInstallmentPlan(db, {
      description: p.description,
      totalCents: p.mode === "cuota" ? p.amount * p.count : p.amount,
      installmentsCount: p.count,
      currency: p.currency,
      firstDueOn: p.firstDueOn,
      accountId: p.accountId,
      categoryId: await guessCategory(db, p.categoryId, p.description, "gasto"),
      provider: p.provider,
    });
  } catch (e) {
    return fail(e instanceof Error ? e.message : "No se pudo guardar");
  }
  refresh();
  return ok("Compra en cuotas guardada.");
}

export async function removePlan(data: FormData): Promise<void> {
  await requireSession();
  const parsed = id.safeParse(data.get("id"));
  if (!parsed.success) return;
  const { db } = await appContext();
  await deletePlan(db, parsed.data);
  refresh();
}

// ---------- Fijos ----------

const RuleSchema = z.object({
  description: text(200).min(1, "Poné una descripción"),
  kind: z.enum(["gasto", "ingreso"]),
  amount,
  currency,
  frequency: z.enum(["semanal", "mensual", "anual"]),
  startOn: date,
  endOn: z
    .string()
    .optional()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || isValidDate(v), "Fecha de fin inválida"),
  accountId: optionalId,
  categoryId: optionalId,
});

export async function addRule(_: ActionState, data: FormData): Promise<ActionState> {
  await requireSession();
  const parsed = RuleSchema.safeParse(form(data));
  if (!parsed.success) return fail(firstError(parsed.error));
  const { db, today } = await appContext();
  try {
    const categoryId = await guessCategory(db, parsed.data.categoryId, parsed.data.description, parsed.data.kind);
    await createRecurringRule(db, { ...parsed.data, categoryId, amountCents: parsed.data.amount });
    await materializeRecurring(db, today);
  } catch (e) {
    return fail(e instanceof Error ? e.message : "No se pudo guardar");
  }
  refresh();
  return ok("Fijo agendado.");
}

export async function toggleRule(data: FormData): Promise<void> {
  await requireSession();
  const parsed = id.safeParse(data.get("id"));
  if (!parsed.success) return;
  const { db } = await appContext();
  await setRuleActive(db, parsed.data, data.get("active") === "true");
  refresh();
}

export async function removeRule(data: FormData): Promise<void> {
  await requireSession();
  const parsed = id.safeParse(data.get("id"));
  if (!parsed.success) return;
  const { db } = await appContext();
  await deleteRule(db, parsed.data);
  refresh();
}

// ---------- Presupuestos ----------

export async function saveBudget(_: ActionState, data: FormData): Promise<ActionState> {
  await requireSession();
  const categoryId = id.safeParse(data.get("categoryId"));
  if (!categoryId.success) return fail("Categoría inválida");
  const raw = String(data.get("amount") ?? "").trim();
  const cents = raw === "" || raw === "0" ? null : parseAmount(raw);
  if (raw !== "" && raw !== "0" && cents === null) return fail("Monto inválido");
  const { db } = await appContext();
  await setBudget(db, categoryId.data, cents);
  refresh();
  return ok(cents ? "Presupuesto guardado." : "Presupuesto quitado.");
}

// ---------- Cuentas y categorías ----------

const AccountSchema = z.object({
  name: text(60).min(1, "Poné un nombre"),
  kind: z.enum(["efectivo", "banco", "billetera", "tarjeta_credito"]),
  currency,
  opening: z.string().optional().default(""),
  aliases: text(200).default(""),
});

export async function addAccount(_: ActionState, data: FormData): Promise<ActionState> {
  await requireSession();
  const parsed = AccountSchema.safeParse(form(data));
  if (!parsed.success) return fail(firstError(parsed.error));
  const raw = parsed.data.opening.trim();
  const negative = raw.startsWith("-");
  const cents = raw ? parseAmount(raw.replace(/^-/, "")) : 0;
  if (cents === null) return fail("Saldo inicial inválido");
  const { db } = await appContext();
  try {
    await createAccount(db, {
      name: parsed.data.name,
      kind: parsed.data.kind,
      currency: parsed.data.currency,
      openingBalanceCents: negative ? -cents : cents,
      aliases: parsed.data.aliases.toLowerCase(),
    });
  } catch {
    return fail("Ya existe una cuenta con ese nombre");
  }
  refresh();
  return ok("Cuenta creada.");
}

export async function setDefaultAccount(data: FormData): Promise<void> {
  await requireSession();
  const parsed = id.safeParse(data.get("id"));
  if (!parsed.success) return;
  const { db } = await appContext();
  await setSetting(db, "default_account_id", String(parsed.data));
  refresh();
}

const CategorySchema = z.object({
  name: text(40).min(1, "Poné un nombre"),
  emoji: text(8).default("•"),
  kind: z.enum(["gasto", "ingreso"]),
  keywords: text(500).default(""),
});

export async function addCategory(_: ActionState, data: FormData): Promise<ActionState> {
  await requireSession();
  const parsed = CategorySchema.safeParse(form(data));
  if (!parsed.success) return fail(firstError(parsed.error));
  const { db } = await appContext();
  try {
    await createCategory(db, { ...parsed.data, emoji: parsed.data.emoji || "•", keywords: parsed.data.keywords.toLowerCase() });
  } catch {
    return fail("Ya existe una categoría con ese nombre");
  }
  refresh();
  return ok("Categoría creada.");
}

// ---------- Chat ----------

export async function sendChat(_: ActionState, data: FormData): Promise<ActionState> {
  await requireSession();
  const message = String(data.get("message") ?? "").trim().slice(0, 500);
  if (!message) return null;
  const { db, today } = await appContext();
  await handleIncoming(db, message, { channel: "chat", today, ai: makeAiParser(db) });
  refresh();
  return { ok: true, message: "", nonce: Date.now() };
}

// ---------- Importar ----------

export async function syncNow(_: ActionState, data: FormData): Promise<ActionState> {
  await requireSession();
  const mod = mercadoPagoModule();
  if (mod.status !== "on") return fail("Mercado Pago no está configurado.");
  const days = Math.min(365, Math.max(1, Number(data.get("days") ?? 30) || 30));
  const { db, env } = await appContext();
  try {
    const r = await syncMercadoPago(db, mod.env, { tz: env.APP_TIMEZONE, days });
    refresh();
    return ok(`Listo: ${r.creados} nuevos, ${r.repetidos} ya estaban, ${r.ignorados} ignorados.`);
  } catch (e) {
    return fail(e instanceof Error ? e.message : "No se pudo sincronizar");
  }
}

export async function uploadCsv(_: ActionState, data: FormData): Promise<ActionState> {
  await requireSession();
  const file = data.get("file");
  if (!(file instanceof File) || file.size === 0) return fail("Elegí un archivo CSV.");
  if (file.size > 5_000_000) return fail("El archivo es muy grande (máximo 5 MB).");
  const { db } = await appContext();
  const r = await importCsv(db, await file.text());
  if (r.error) return fail(r.error);
  refresh();
  return ok(`Importé ${r.creados} movimientos (${r.repetidos} ya estaban, ${r.salteados} filas salteadas).`);
}

// ---------- Apariencia ----------

export async function setTheme(data: FormData): Promise<void> {
  await requireSession();
  const theme = parseTheme(String(data.get("theme") ?? ""));
  const store = await cookies();
  store.set(THEME_COOKIE, theme, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 365 * 86400, secure: process.env.NODE_ENV === "production" });
  revalidatePath("/", "layout");
}
