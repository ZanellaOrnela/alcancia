import { beforeEach, describe, expect, it } from "vitest";
import { makeTestDb } from "./helpers";
import type { Db } from "@/lib/db/client";
import { handleIncoming, respond } from "@/lib/bot/handle";
import { listTransactions, monthTotals, accountBalances } from "@/lib/repo/transactions";
import { listPlans, listRecurringRules } from "@/lib/repo/plans";
import { recentMessages } from "@/lib/repo/messages";

const today = "2026-12-22";
const ctx = { channel: "whatsapp" as const, today };

let db: Db;
beforeEach(async () => {
  db = await makeTestDb();
});

describe("bot", () => {
  it("carga un gasto con categoría y cuenta", async () => {
    const reply = await respond(db, "gasté 3500 en el super con efectivo", ctx);
    expect(reply).toContain("$ 3.500");
    expect(reply).toContain("Supermercado");
    expect(reply).toContain("Efectivo");
    const [tx] = await listTransactions(db);
    expect(tx).toMatchObject({ kind: "gasto", amountCents: 350000, categoryName: "Supermercado", accountName: "Efectivo", source: "whatsapp" });
  });

  it("'mercado pago' es la cuenta, no el supermercado", async () => {
    await respond(db, "uber 2300 con mercado pago", ctx);
    const [tx] = await listTransactions(db);
    expect(tx).toMatchObject({ categoryName: "Transporte", accountName: "Mercado Pago" });
  });

  it("usa Mercado Pago como cuenta por defecto y 'Otros' si no reconoce la categoría", async () => {
    await respond(db, "gasté 1000 en algo raro", ctx);
    const [tx] = await listTransactions(db);
    expect(tx).toMatchObject({ categoryName: "Otros gastos", accountName: "Mercado Pago" });
  });

  it("ingresos y resumen del mes", async () => {
    await respond(db, "cobré 850k de sueldo", ctx);
    await respond(db, "pizza 15000", ctx);
    const totals = await monthTotals(db, "2026-12");
    expect(totals).toEqual({ ingresos: 85_000_000, gastos: 1_500_000, balance: 83_500_000 });
    const resumen = await respond(db, "resumen", ctx);
    expect(resumen).toContain("diciembre 2026");
    expect(resumen).toContain("$ 850.000");
    expect(resumen).toContain("Comida y salidas");
  });

  it("cuotas: crea el plan y todas las cuotas", async () => {
    const reply = await respond(db, "compré zapatillas 120000 en 6 cuotas con gocuotas", ctx);
    expect(reply).toContain("6 cuotas de $ 20.000");
    const plans = await listPlans(db, today);
    expect(plans).toHaveLength(1);
    expect(plans[0]).toMatchObject({ provider: "GoCuotas", paidCount: 1, remainingCount: 5, remainingCents: 10_000_000 });
    const txs = await listTransactions(db);
    expect(txs).toHaveLength(6);
    expect(txs.map((t) => t.occurredOn).sort()[5]).toBe("2027-05-22");
    // Solo la cuota de diciembre cuenta en el mes
    expect((await monthTotals(db, "2026-12")).gastos).toBe(2_000_000);
    const cuotas = await respond(db, "cuotas", ctx);
    expect(cuotas).toContain("faltan 5 de 6");
    expect(cuotas).toContain("pagás $ 20.000");
  });

  it("fijos: agenda y carga el de hoy", async () => {
    const reply = await respond(db, "netflix 9500 todos los meses", ctx);
    expect(reply).toContain("Agendé Netflix");
    const rules = await listRecurringRules(db);
    expect(rules[0]!.rule).toMatchObject({ frequency: "mensual", nextRunOn: "2027-01-22" });
    expect(rules[0]!.categoryName).toBe("Servicios y suscripciones");
    expect(await listTransactions(db)).toHaveLength(1);
  });

  it("presupuesto y aviso al cruzar el 80%", async () => {
    await respond(db, "presupuesto comida 10000", ctx);
    const first = await respond(db, "pizza 5000", ctx);
    expect(first).toContain("Te quedan $ 5.000");
    const second = await respond(db, "helado 4000", ctx);
    expect(second).toContain("Ojo");
    expect(second).toContain("90%");
    const third = await respond(db, "sushi 3000", ctx);
    expect(third).toContain("Te pasaste");
  });

  it("transferencia entre cuentas mueve saldos", async () => {
    await respond(db, "cobré 100000 de sueldo", ctx); // entra a Mercado Pago
    await respond(db, "pasé 20000 de mp a efectivo", ctx);
    const balances = await accountBalances(db, today);
    expect(balances.find((b) => b.name === "Mercado Pago")!.balanceCents).toBe(8_000_000);
    expect(balances.find((b) => b.name === "Efectivo")!.balanceCents).toBe(2_000_000);
    const saldo = await respond(db, "saldo", ctx);
    expect(saldo).toContain("Total en pesos: $ 100.000");
  });

  it("deshacer borra lo último del canal (y una compra en cuotas entera)", async () => {
    await respond(db, "café 2500", ctx);
    await respond(db, "tele 300000 en 3 cuotas", ctx);
    const reply = await respond(db, "borrar el último", ctx);
    expect(reply).toContain("cuotas");
    const txs = await listTransactions(db);
    expect(txs).toHaveLength(1);
    expect(txs[0]!.description).toBe("Café");
  });

  it("usa la IA solo si las reglas no entienden, y respeta el tope", async () => {
    let calls = 0;
    const ai = async () => {
      calls++;
      return {
        intent: { type: "movimiento" as const, kind: "gasto" as const, amountCents: 700000, currency: "ARS" as const, description: "Peluquería", date: null, text: "peluquería" },
        limited: false,
      };
    };
    await respond(db, "gasté 1000 en café", { ...ctx, ai });
    expect(calls).toBe(0);
    const reply = await respond(db, "hoy me corté el pelo, fueron siete lucas", { ...ctx, ai });
    expect(calls).toBe(1);
    expect(reply).toContain("$ 7.000");
    const limited = await respond(db, "bla bla", { ...ctx, ai: async () => ({ intent: null, limited: true }) });
    expect(limited).toContain("cupo diario");
  });

  it("guarda el historial de mensajes", async () => {
    await handleIncoming(db, "saldo", ctx);
    const msgs = await recentMessages(db);
    expect(msgs.map((m) => m.direction)).toEqual(["in", "out"]);
  });
});

describe("bot: descripciones", () => {
  it("no deja el nombre de la cuenta en la descripción", async () => {
    const db = await makeTestDb();
    await respond(db, "gasté 4500 en la verdulería con efectivo", ctx);
    await respond(db, "uber 2300 con mercado pago", ctx);
    const txs = await listTransactions(db);
    expect(txs.map((t) => t.description).sort()).toEqual(["Uber", "Verdulería"]);
  });
});
