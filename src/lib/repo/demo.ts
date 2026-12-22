import type { Db } from "../db/client";
import { addDays, addMonths, monthOf } from "../dates";
import { setBudget } from "./budgets";
import { findCategoryByName, listAccounts, listCategories } from "./catalog";
import { createInstallmentPlan, createRecurringRule, materializeRecurring } from "./plans";
import { createTransaction } from "./transactions";
import { createAccount } from "./catalog";
import { accounts } from "../db/schema";
import { eq } from "drizzle-orm";
import { addContribution, createGoal } from "./goals";
import { createPerson, recordSettlement, shareMyExpense, shareTheirExpense } from "./shared";
import { setManualRate } from "./rates";

/** Datos inventados para probar la app. Todo con source "demo". */
export async function seedDemo(db: Db, today: string): Promise<number> {
  const [accs, cats] = await Promise.all([listAccounts(db), listCategories(db)]);
  const mp = accs.find((a) => a.isMercadoPago)!;
  const cash = accs.find((a) => a.kind === "efectivo") ?? mp;
  const cat = (name: string) => findCategoryByName(cats, name)!.id;
  const start = `${monthOf(addMonths(today, -2))}-01`;
  let n = 0;
  const add = async (daysFromStart: number, kind: "gasto" | "ingreso", pesos: number, description: string, category: string, account = mp.id) => {
    const occurredOn = addDays(start, daysFromStart);
    if (occurredOn > today) return;
    // Los precios suben un poco cada mes, como en la vida real
    const month = Math.floor(daysFromStart / 30);
    const amountCents = Math.round(pesos * (kind === "gasto" ? 1 + 0.06 * month : 1)) * 100;
    await createTransaction(db, { kind, amountCents, occurredOn, description, categoryId: cat(category), accountId: account, source: "demo" });
    n++;
  };
  for (let m = 0; m < 3; m++) {
    const d = m * 30;
    await add(d + 4, "ingreso", 900000, "Sueldo", "Sueldo");
    await add(d + 2, "gasto", 38500, "Super Dia", "Supermercado");
    await add(d + 9, "gasto", 52300, "Carrefour", "Supermercado");
    await add(d + 16, "gasto", 27800, "Verdulería", "Supermercado", cash.id);
    await add(d + 6, "gasto", 14500, "Pizza con amigas", "Comida y salidas");
    await add(d + 13, "gasto", 9800, "Café y medialunas", "Comida y salidas", cash.id);
    await add(d + 20, "gasto", 23000, "PedidosYa", "Comida y salidas");
    await add(d + 3, "gasto", 6200, "Uber", "Transporte");
    await add(d + 11, "gasto", 18000, "Carga SUBE", "Transporte");
    await add(d + 18, "gasto", 31000, "Farmacia", "Salud");
    await add(d + 22, "ingreso", 120000, "Proyecto web", "Freelance");
    await add(d + 7, "gasto", 4500, "Spotify", "Servicios y suscripciones");
  }
  await createInstallmentPlan(db, { description: "Perfumes", totalCents: 18000000, installmentsCount: 6, firstDueOn: addMonths(today, -1), accountId: mp.id, categoryId: cat("Ropa y cuidado personal"), provider: "GoCuotas", source: "demo" });
  await createInstallmentPlan(db, { description: "Auriculares", totalCents: 9000000, installmentsCount: 3, firstDueOn: today, accountId: mp.id, categoryId: cat("Tecnología"), provider: "Mercado Pago", source: "demo" });
  await createRecurringRule(db, { description: "Alquiler", kind: "gasto", amountCents: 45000000, frequency: "mensual", startOn: addDays(start, 9), accountId: mp.id, categoryId: cat("Casa") });
  await createRecurringRule(db, { description: "Netflix", kind: "gasto", amountCents: 950000, frequency: "mensual", startOn: addDays(start, 14), accountId: mp.id, categoryId: cat("Servicios y suscripciones") });
  await createRecurringRule(db, { description: "Gimnasio", kind: "gasto", amountCents: 3500000, frequency: "mensual", startOn: addDays(start, 1), accountId: mp.id, categoryId: cat("Deporte") });
  n += await materializeRecurring(db, today);
  // Tarjeta con cierre y vencimiento, y una cuenta en dólares
  const visa = await createAccount(db, { name: "Visa", kind: "tarjeta_credito", currency: "ARS", openingBalanceCents: 0, aliases: "visa,tarjeta" });
  await db.update(accounts).set({ closingDay: 26, dueDay: 7 }).where(eq(accounts.id, visa.id));
  await add(70, "gasto", 64000, "Zapatillas", "Ropa y cuidado personal", visa.id);
  await add(75, "gasto", 18500, "Nafta", "Transporte", visa.id);
  await createInstallmentPlan(db, { description: "Notebook", totalCents: 72000000, installmentsCount: 12, firstDueOn: addMonths(today, -2), accountId: visa.id, categoryId: cat("Tecnología"), provider: "", source: "demo" });
  await createAccount(db, { name: "Ahorro USD", kind: "banco", currency: "USD", openingBalanceCents: 85000, aliases: "dolares,usd" });
  await setManualRate(db, 118000, today);

  // Gastos compartidos con personas inventadas
  const sofi = await createPerson(db, { name: "Sofi", aliases: "sofía" });
  const tomi = await createPerson(db, { name: "Tomi" });
  const superCompartido = await createTransaction(db, { kind: "gasto", amountCents: 4500000, occurredOn: addDays(today, -3), description: "Super del finde", categoryId: cat("Supermercado"), accountId: mp.id, source: "demo" });
  await shareMyExpense(db, { transactionId: superCompartido.id, totalCents: 4500000, description: "Super del finde", occurredOn: addDays(today, -3), participants: [sofi, tomi] });
  await shareTheirExpense(db, { payer: sofi, totalCents: 2700000, sharedCount: 3, description: "Internet (pagó Sofi)", occurredOn: addDays(today, -6) });
  await recordSettlement(db, { person: tomi, amountCents: 1000000, direction: "in", occurredOn: addDays(today, -1) });

  // Metas
  const viaje = await createGoal(db, { name: "Viaje a Bariloche", targetCents: 150000000, targetDate: addMonths(today, 6) });
  await addContribution(db, { goalId: viaje.id, amountCents: 32000000, occurredOn: addDays(today, -40) });
  await addContribution(db, { goalId: viaje.id, amountCents: 18000000, occurredOn: addDays(today, -10) });
  const auto = await createGoal(db, { name: "Auto", targetCents: 1200000, currency: "USD", targetDate: addMonths(today, 18) });
  await addContribution(db, { goalId: auto.id, amountCents: 150000, occurredOn: addDays(today, -15) });
  const fondo = await createGoal(db, { name: "Fondo de emergencia", targetCents: 200000000 });
  await addContribution(db, { goalId: fondo.id, amountCents: 45000000, occurredOn: addDays(today, -20) });

  await setBudget(db, cat("Supermercado"), 15000000);
  await setBudget(db, cat("Comida y salidas"), 5000000);
  await setBudget(db, cat("Transporte"), 3000000);
  return n;
}
