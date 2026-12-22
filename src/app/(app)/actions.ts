"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { parseTheme, THEME_COOKIE } from "@/lib/theme";
import { z } from "zod";
import type { ActionState } from "@/components/forms";
import { requireSession } from "@/lib/auth/guard";
import { handleIncoming } from "@/lib/bot/handle";
import { makeAiParser } from "@/lib/ai/claude";
import { addMonths, isValidDate } from "@/lib/dates";
import { ignoreCandidate } from "@/lib/repo/insights";
import { mercadoPagoModule } from "@/lib/env";
import { importCsv } from "@/lib/mercadopago/csv";
import { syncMercadoPago } from "@/lib/mercadopago/mercadopago";
import { formatMoney, parseAmount } from "@/lib/money";
import { setBudget } from "@/lib/repo/budgets";
import { createAccount, createCategory, fallbackCategory, listCategories, matchCategory } from "@/lib/repo/catalog";
import type { Db } from "@/lib/db/client";
import { setSetting } from "@/lib/repo/kv";
import { createInstallmentPlan, createRecurringRule, deletePlan, deleteRule, materializeRecurring, setRuleActive } from "@/lib/repo/plans";
import { createTransaction, deleteTransaction, getTransaction, updateTransaction } from "@/lib/repo/transactions";
import { handleReceipt } from "@/lib/bot/handle";
import { makeReceiptReader } from "@/lib/ai/receipt";
import { IMAGE_TYPES, type ImageType } from "@/lib/whatsapp/whatsapp";
import { setAlertsEnabled } from "@/lib/alerts";
import { whatsappModule } from "@/lib/env";
import { addContribution, archiveGoal, createGoal, updateGoal } from "@/lib/repo/goals";
import { setManualRate } from "@/lib/repo/rates";
import {
  archivePerson,
  createPerson,
  deleteSharedItem,
  listPeople,
  participantsFor,
  recordSettlement,
  setPersonDefault,
  shareMyExpense,
  shareTheirExpense,
} from "@/lib/repo/shared";
import { accounts } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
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
  let note = "";
  try {
    const categoryId = await guessCategory(db, parsed.data.categoryId, parsed.data.description, parsed.data.kind);
    const tx = await createTransaction(db, { ...parsed.data, categoryId, amountCents: parsed.data.amount, source: "manual" });
    if (data.get("shared") === "on" && tx.kind === "gasto") {
      const participants = participantsFor(await listPeople(db), "");
      if (participants.length === 0) note = " Para dividirlo, sumá personas en Compartidos.";
      else {
        await shareMyExpense(db, { transactionId: tx.id, totalCents: tx.amountCents, currency: tx.currency, description: tx.description, occurredOn: tx.occurredOn, participants });
        note = ` Lo dividí con ${participants.map((p) => p.name).join(" y ")}.`;
      }
    }
  } catch (e) {
    return fail(e instanceof Error ? e.message : "No se pudo guardar");
  }
  refresh();
  return ok(`Listo, guardado.${note}`);
}

export async function editTransaction(_: ActionState, data: FormData): Promise<ActionState> {
  await requireSession();
  const txId = id.safeParse(data.get("id"));
  const parsed = TxSchema.safeParse(form(data));
  if (!txId.success) return fail("Movimiento inválido");
  if (!parsed.success) return fail(firstError(parsed.error));
  const { db } = await appContext();
  try {
    const current = await getTransaction(db, txId.data);
    if (!current) return fail("Ese movimiento ya no existe");
    const categoryId = await guessCategory(db, parsed.data.categoryId, parsed.data.description, parsed.data.kind);
    await updateTransaction(db, txId.data, {
      kind: parsed.data.kind,
      amountCents: parsed.data.amount,
      currency: parsed.data.currency,
      occurredOn: parsed.data.occurredOn,
      description: parsed.data.description || current.description,
      accountId: parsed.data.accountId,
      toAccountId: parsed.data.toAccountId,
      categoryId,
    });
  } catch (e) {
    return fail(e instanceof Error ? e.message : "No se pudo guardar");
  }
  refresh();
  return ok("Corregido.");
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

// ---------- Fotos de tickets ----------

export async function uploadReceipt(_: ActionState, data: FormData): Promise<ActionState> {
  await requireSession();
  const file = data.get("photo");
  if (!(file instanceof File) || file.size === 0) return fail("Elegí una foto del ticket.");
  if (file.size > 4 * 1024 * 1024) return fail("La foto es muy grande (máximo 4 MB).");
  const type = file.type as ImageType;
  if (!IMAGE_TYPES.includes(type)) return fail("Tiene que ser una foto JPG, PNG o WEBP.");
  const caption = String(data.get("caption") ?? "").trim().slice(0, 300);
  const { db, today } = await appContext();
  const base64 = Buffer.from(await file.arrayBuffer()).toString("base64");
  await handleReceipt(db, { base64, mediaType: type }, caption, { channel: "chat", today, ai: makeAiParser(db), reader: makeReceiptReader(db) });
  refresh();
  return { ok: true, message: "", nonce: Date.now() };
}

// ---------- Compartidos ----------

export async function addPerson(_: ActionState, data: FormData): Promise<ActionState> {
  await requireSession();
  const parsed = z.object({ name: text(60).min(1, "Poné un nombre"), aliases: text(200).default("") }).safeParse(form(data));
  if (!parsed.success) return fail(firstError(parsed.error));
  const { db } = await appContext();
  try {
    await createPerson(db, { name: parsed.data.name, aliases: parsed.data.aliases.toLowerCase(), sharesByDefault: data.get("default") === "on" });
  } catch (e) {
    return fail(e instanceof Error ? e.message : "No se pudo guardar");
  }
  refresh();
  return ok("Listo.");
}

export async function togglePersonDefault(data: FormData): Promise<void> {
  await requireSession();
  const parsed = id.safeParse(data.get("id"));
  if (!parsed.success) return;
  const { db } = await appContext();
  await setPersonDefault(db, parsed.data, data.get("value") === "true");
  refresh();
}

export async function removePerson(data: FormData): Promise<void> {
  await requireSession();
  const parsed = id.safeParse(data.get("id"));
  if (!parsed.success) return;
  const { db } = await appContext();
  await archivePerson(db, parsed.data);
  refresh();
}

export async function addSettlement(_: ActionState, data: FormData): Promise<ActionState> {
  await requireSession();
  const parsed = z
    .object({ personId: id, amount, direction: z.enum(["in", "out"]), occurredOn: date, accountId: optionalId })
    .safeParse(form(data));
  if (!parsed.success) return fail(firstError(parsed.error));
  const { db } = await appContext();
  const person = (await listPeople(db)).find((p) => p.id === parsed.data.personId);
  if (!person) return fail("No encontré a esa persona");
  const cats = await listCategories(db);
  const category = parsed.data.direction === "in"
    ? (cats.find((c) => c.kind === "ingreso" && c.name === "Reintegros") ?? fallbackCategory(cats, "ingreso"))
    : fallbackCategory(cats, "gasto");
  const tx = await createTransaction(db, {
    kind: parsed.data.direction === "in" ? "ingreso" : "gasto",
    amountCents: parsed.data.amount,
    occurredOn: parsed.data.occurredOn,
    description: parsed.data.direction === "in" ? `${person.name} te pagó` : `Pago a ${person.name}`,
    accountId: parsed.data.accountId,
    categoryId: category?.id ?? null,
    source: "manual",
  });
  await recordSettlement(db, { person, amountCents: parsed.data.amount, direction: parsed.data.direction, occurredOn: parsed.data.occurredOn, transactionId: tx.id });
  refresh();
  return ok("Pago anotado.");
}

export async function addTheirExpense(_: ActionState, data: FormData): Promise<ActionState> {
  await requireSession();
  const parsed = z
    .object({ personId: id, amount, description: text(200).min(1, "Poné qué pagó"), occurredOn: date, between: z.coerce.number().int().min(2).max(10) })
    .safeParse(form(data));
  if (!parsed.success) return fail(firstError(parsed.error));
  const { db } = await appContext();
  const payer = (await listPeople(db)).find((p) => p.id === parsed.data.personId);
  if (!payer) return fail("No encontré a esa persona");
  const mine = await shareTheirExpense(db, {
    payer,
    totalCents: parsed.data.amount,
    sharedCount: parsed.data.between,
    description: `${parsed.data.description} (pagó ${payer.name})`,
    occurredOn: parsed.data.occurredOn,
  });
  refresh();
  return ok(`Anotado: tu parte es ${formatMoney(mine)}.`);
}

export async function removeSharedItem(data: FormData): Promise<void> {
  await requireSession();
  const parsed = id.safeParse(data.get("id"));
  if (!parsed.success) return;
  const { db } = await appContext();
  await deleteSharedItem(db, parsed.data);
  refresh();
}

// ---------- Metas ----------

const optionalDate = z
  .string()
  .optional()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || isValidDate(v), "Fecha inválida");

export async function addGoal(_: ActionState, data: FormData): Promise<ActionState> {
  await requireSession();
  const parsed = z.object({ name: text(60).min(1, "Poné un nombre"), amount, currency, targetDate: optionalDate }).safeParse(form(data));
  if (!parsed.success) return fail(firstError(parsed.error));
  const { db } = await appContext();
  try {
    await createGoal(db, { name: parsed.data.name, targetCents: parsed.data.amount, currency: parsed.data.currency, targetDate: parsed.data.targetDate });
  } catch (e) {
    return fail(e instanceof Error ? e.message : "No se pudo guardar");
  }
  refresh();
  return ok("Meta creada.");
}

export async function contributeGoal(_: ActionState, data: FormData): Promise<ActionState> {
  await requireSession();
  const parsed = z.object({ goalId: id, amount, direction: z.enum(["in", "out"]).default("in"), occurredOn: date }).safeParse(form(data));
  if (!parsed.success) return fail(firstError(parsed.error));
  const { db } = await appContext();
  await addContribution(db, {
    goalId: parsed.data.goalId,
    amountCents: parsed.data.direction === "in" ? parsed.data.amount : -parsed.data.amount,
    occurredOn: parsed.data.occurredOn,
  });
  refresh();
  return ok(parsed.data.direction === "in" ? "Sumado." : "Restado.");
}

export async function editGoal(_: ActionState, data: FormData): Promise<ActionState> {
  await requireSession();
  const parsed = z.object({ goalId: id, amount, targetDate: optionalDate }).safeParse(form(data));
  if (!parsed.success) return fail(firstError(parsed.error));
  const { db } = await appContext();
  try {
    await updateGoal(db, parsed.data.goalId, { targetCents: parsed.data.amount, targetDate: parsed.data.targetDate });
  } catch (e) {
    return fail(e instanceof Error ? e.message : "No se pudo guardar");
  }
  refresh();
  return ok("Meta actualizada.");
}

export async function removeGoal(data: FormData): Promise<void> {
  await requireSession();
  const parsed = id.safeParse(data.get("id"));
  if (!parsed.success) return;
  const { db } = await appContext();
  await archiveGoal(db, parsed.data);
  refresh();
}

// ---------- Tarjetas, dólar y avisos ----------

const day = z
  .string()
  .optional()
  .transform((v) => (v && /^\d{1,2}$/.test(v) ? Number(v) : null))
  .refine((v) => v === null || (v >= 1 && v <= 31), "El día va de 1 a 31");

export async function saveCardDays(_: ActionState, data: FormData): Promise<ActionState> {
  await requireSession();
  const parsed = z.object({ accountId: id, closingDay: day, dueDay: day }).safeParse(form(data));
  if (!parsed.success) return fail(firstError(parsed.error));
  const { closingDay, dueDay } = parsed.data;
  if ((closingDay === null) !== (dueDay === null)) return fail("Cargá los dos días, o ninguno.");
  const { db } = await appContext();
  await db.update(accounts).set({ closingDay, dueDay }).where(eq(accounts.id, parsed.data.accountId));
  refresh();
  return ok("Guardado.");
}

export async function saveManualRate(_: ActionState, data: FormData): Promise<ActionState> {
  await requireSession();
  const raw = String(data.get("rate") ?? "").trim();
  const { db, today } = await appContext();
  if (raw === "") {
    await setManualRate(db, null, today);
    refresh();
    return ok("Vuelvo a usar el MEP del día.");
  }
  const cents = parseAmount(raw);
  if (cents === null) return fail("Cotización inválida");
  await setManualRate(db, cents, today);
  refresh();
  return ok("Cotización guardada.");
}

export async function toggleAlerts(data: FormData): Promise<void> {
  await requireSession();
  const on = data.get("value") === "on";
  if (on && whatsappModule().status !== "on") return;
  const { db } = await appContext();
  await setAlertsEnabled(db, on);
  refresh();
}

// ---------- Fijos detectados y sugerencias de ahorro ----------

export async function scheduleCandidate(data: FormData): Promise<void> {
  await requireSession();
  const parsed = z
    .object({ description: text(200).min(1), amount: z.string().regex(/^\d+$/).transform(Number), currency, lastOn: date, accountId: optionalId, categoryId: optionalId })
    .safeParse(form(data));
  if (!parsed.success) return;
  const { db, today } = await appContext();
  const p = parsed.data;
  await createRecurringRule(db, {
    description: p.description,
    kind: "gasto",
    amountCents: p.amount,
    currency: p.currency,
    frequency: "mensual",
    startOn: addMonths(p.lastOn, 1),
    accountId: p.accountId,
    categoryId: p.categoryId,
  });
  await materializeRecurring(db, today);
  refresh();
}

export async function dismissCandidate(data: FormData): Promise<void> {
  await requireSession();
  const key = String(data.get("key") ?? "").trim().slice(0, 120);
  if (!key) return;
  const { db } = await appContext();
  await ignoreCandidate(db, key);
  refresh();
}

export async function budgetFromAverage(data: FormData): Promise<void> {
  await requireSession();
  const categoryId = id.safeParse(data.get("categoryId"));
  const cents = z.string().regex(/^\d+$/).transform(Number).safeParse(data.get("amount"));
  if (!categoryId.success || !cents.success || cents.data <= 0) return;
  const { db } = await appContext();
  // Redondeado a miles de pesos, que es como se piensa un tope
  await setBudget(db, categoryId.data, Math.ceil(cents.data / 100_000) * 100_000);
  refresh();
}
