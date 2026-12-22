import type { Db } from "../db/client";
import { addDays, addMonths, monthOf } from "../dates";
import { setBudget } from "./budgets";
import { findCategoryByName, listAccounts, listCategories } from "./catalog";
import { createInstallmentPlan, createRecurringRule, materializeRecurring } from "./plans";
import { createTransaction } from "./transactions";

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
    await createTransaction(db, { kind, amountCents: pesos * 100, occurredOn, description, categoryId: cat(category), accountId: account, source: "demo" });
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
  }
  await createInstallmentPlan(db, { description: "Perfumes", totalCents: 18000000, installmentsCount: 6, firstDueOn: addMonths(today, -1), accountId: mp.id, categoryId: cat("Ropa y cuidado personal"), provider: "GoCuotas", source: "demo" });
  await createInstallmentPlan(db, { description: "Auriculares", totalCents: 9000000, installmentsCount: 3, firstDueOn: today, accountId: mp.id, categoryId: cat("Tecnología"), provider: "Mercado Pago", source: "demo" });
  await createRecurringRule(db, { description: "Alquiler", kind: "gasto", amountCents: 45000000, frequency: "mensual", startOn: addDays(start, 9), accountId: mp.id, categoryId: cat("Casa") });
  await createRecurringRule(db, { description: "Netflix", kind: "gasto", amountCents: 950000, frequency: "mensual", startOn: addDays(start, 14), accountId: mp.id, categoryId: cat("Servicios y suscripciones") });
  await createRecurringRule(db, { description: "Gimnasio", kind: "gasto", amountCents: 3500000, frequency: "mensual", startOn: addDays(start, 1), accountId: mp.id, categoryId: cat("Deporte") });
  n += await materializeRecurring(db, today);
  await setBudget(db, cat("Supermercado"), 15000000);
  await setBudget(db, cat("Comida y salidas"), 5000000);
  await setBudget(db, cat("Transporte"), 3000000);
  return n;
}
