import { beforeEach, describe, expect, it } from "vitest";
import { makeTestDb } from "./helpers";
import type { Db } from "@/lib/db/client";
import { respond, handleReceipt } from "@/lib/bot/handle";
import { parseMessage, parseTargetDate } from "@/lib/parser/parse";
import { projectMonth, pendingDatesInMonth } from "@/lib/domain/projection";
import { dueAfter, nextClosing, statementPeriod } from "@/lib/domain/statement";
import { goalProgress, monthsBetween } from "@/lib/domain/goals";
import { createTransaction, listTransactions, updateTransaction, getTransaction } from "@/lib/repo/transactions";
import { createInstallmentPlan, createRecurringRule } from "@/lib/repo/plans";
import { createAccount, listAccounts } from "@/lib/repo/catalog";
import { cardStatements, monthProjection } from "@/lib/repo/insights";
import { createPerson, sharedBalances } from "@/lib/repo/shared";
import { listGoals } from "@/lib/repo/goals";
import { currentRate, refreshMep, setManualRate, usdToArs, MEP_URL } from "@/lib/repo/rates";
import { cleanReceipt, type ReceiptData } from "@/lib/ai/receipt";
import { accounts } from "@/lib/db/schema";
import { eq } from "drizzle-orm";

const today = "2026-12-22";
const ctx = { channel: "whatsapp" as const, today };

let db: Db;
beforeEach(async () => {
  db = await makeTestDb();
});

// ---------- Editar y buscar ----------

describe("editar movimientos", () => {
  it("corrige monto, categoría y fecha", async () => {
    await respond(db, "gasté 3500 en el super", ctx);
    const [tx] = await listTransactions(db);
    const updated = await updateTransaction(db, tx!.id, {
      kind: "gasto",
      amountCents: 420000,
      currency: "ARS",
      occurredOn: "2026-12-20",
      description: "Farmacia",
      accountId: tx!.accountId,
      toAccountId: null,
      categoryId: null,
    });
    expect(updated).toMatchObject({ amountCents: 420000, occurredOn: "2026-12-20", description: "Farmacia", categoryId: null });
  });

  it("una cuota no se puede pasar a ingreso", async () => {
    await createInstallmentPlan(db, { description: "Heladera", totalCents: 30000000, installmentsCount: 3, firstDueOn: today });
    const cuota = (await listTransactions(db)).find((t) => t.installmentPlanId)!;
    await expect(
      updateTransaction(db, cuota.id, { kind: "ingreso", amountCents: 1000, currency: "ARS", occurredOn: today, description: "x", accountId: null, toAccountId: null, categoryId: null }),
    ).rejects.toThrow(/gasto/);
    const ok = await updateTransaction(db, cuota.id, { kind: "gasto", amountCents: 9_900_000, currency: "ARS", occurredOn: cuota.occurredOn, description: cuota.description, accountId: null, toAccountId: null, categoryId: cuota.categoryId });
    expect(ok.amountCents).toBe(9_900_000);
    expect((await getTransaction(db, cuota.id))!.installmentPlanId).toBe(cuota.installmentPlanId);
  });

  it("valida que una transferencia tenga destino", async () => {
    await respond(db, "café 2500", ctx);
    const [tx] = await listTransactions(db);
    await expect(
      updateTransaction(db, tx!.id, { kind: "transferencia", amountCents: 1000, currency: "ARS", occurredOn: today, description: "", accountId: tx!.accountId, toAccountId: null, categoryId: null }),
    ).rejects.toThrow(/destino/);
  });
});

describe("buscador", () => {
  it("busca sin importar acentos ni mayúsculas, y por fechas", async () => {
    await createTransaction(db, { kind: "gasto", amountCents: 100, occurredOn: "2026-10-05", description: "Verdulería del barrio" });
    await createTransaction(db, { kind: "gasto", amountCents: 100, occurredOn: "2026-12-05", description: "Uber al centro" });
    await createTransaction(db, { kind: "gasto", amountCents: 100, occurredOn: "2026-12-10", description: "UBER vuelta" });
    expect((await listTransactions(db, { q: "verduleria" })).map((t) => t.description)).toEqual(["Verdulería del barrio"]);
    expect(await listTransactions(db, { q: "uber" })).toHaveLength(2);
    expect(await listTransactions(db, { q: "uber centro" })).toHaveLength(1);
    expect(await listTransactions(db, { q: "uber", from: "2026-12-06" })).toHaveLength(1);
    expect(await listTransactions(db, { from: "2026-10-01", to: "2026-10-31" })).toHaveLength(1);
  });
  it("no se rompe con caracteres raros", async () => {
    await createTransaction(db, { kind: "gasto", amountCents: 100, occurredOn: today, description: "100% algodón" });
    expect(await listTransactions(db, { q: "100%" })).toHaveLength(1);
    expect(await listTransactions(db, { q: "_" })).toHaveLength(0);
  });
});

// ---------- Proyección ----------

describe("proyección de fin de mes", () => {
  it("cuenta lo libre, por día y al ritmo actual", () => {
    const p = projectMonth({
      today: "2026-12-10",
      month: "2026-12",
      ingresosCents: 100_000_00,
      gastosCents: 40_000_00,
      variableSpentSoFarCents: 10_000_00,
      pendingIncomeCents: 0,
      pendingExpenseCents: 20_000_00,
    });
    expect(p.freeCents).toBe(40_000_00);
    expect(p.daysLeft).toBe(22);
    expect(p.perDayCents).toBe(181_800); // $ 1.818 por día, sin centavos
    // 1000 por día de gasto variable, 21 días después de hoy
    expect(p.atCurrentPaceCents).toBe(40_000_00 - 21 * 1_000_00);
  });

  it("los fijos que faltan son los que todavía no se cargaron", () => {
    const rule = { frequency: "semanal" as const, anchorDay: 1, nextRunOn: "2026-12-24", endOn: null };
    expect(pendingDatesInMonth(rule, "2026-12")).toEqual(["2026-12-24", "2026-12-31"]);
    expect(pendingDatesInMonth({ ...rule, frequency: "mensual", nextRunOn: "2027-01-05" }, "2026-12")).toEqual([]);
  });

  it("con la base: fijos pendientes y cuotas del mes", async () => {
    await respond(db, "cobré 1 palo de sueldo", ctx);
    await respond(db, "gasté 100k en el super", ctx);
    await createRecurringRule(db, { description: "Netflix", kind: "gasto", amountCents: 1_000_000, frequency: "mensual", startOn: "2026-12-28" });
    const p = await monthProjection(db, today, "2026-12");
    expect(p.pendingExpenseCents).toBe(1_000_000);
    expect(p.freeCents).toBe(100_000_000 - 10_000_000 - 1_000_000);
    expect(await respond(db, "cómo llego a fin de mes", ctx)).toContain("libres");
  });
});

// ---------- Tarjeta ----------

describe("resumen de la tarjeta", () => {
  it("cierre y vencimiento", () => {
    expect(nextClosing("2026-12-22", 26)).toBe("2026-12-26");
    expect(nextClosing("2026-12-27", 26)).toBe("2027-01-26");
    expect(nextClosing("2027-02-10", 31)).toBe("2027-02-28");
    expect(dueAfter("2026-12-26", 7)).toBe("2027-01-07");
    expect(dueAfter("2026-12-05", 15)).toBe("2026-12-15");
    expect(statementPeriod("2026-12-22", 26, 7)).toEqual({ from: "2026-11-27", closesOn: "2026-12-26", dueOn: "2027-01-07" });
    expect(statementPeriod("2026-12-22", 26, 7, 1)).toEqual({ from: "2026-12-27", closesOn: "2027-01-26", dueOn: "2027-02-07" });
  });

  it("suma lo del período, cuotas incluidas, y avisa por chat", async () => {
    const visa = await createAccount(db, { name: "Visa", kind: "tarjeta_credito", currency: "ARS", openingBalanceCents: 0, aliases: "visa" });
    await db.update(accounts).set({ closingDay: 26, dueDay: 7 }).where(eq(accounts.id, visa.id));
    await createTransaction(db, { kind: "gasto", amountCents: 5_000_000, occurredOn: "2026-12-01", description: "Zapatillas", accountId: visa.id });
    await createTransaction(db, { kind: "gasto", amountCents: 1_000_000, occurredOn: "2026-11-20", description: "Anterior", accountId: visa.id });
    await createInstallmentPlan(db, { description: "Tele", totalCents: 6_000_000, installmentsCount: 3, firstDueOn: "2026-12-15", accountId: visa.id });
    const [c] = await cardStatements(db, today);
    expect(c!.open.totalCents).toBe(5_000_000 + 2_000_000);
    expect(c!.open.cuotasCents).toBe(2_000_000);
    expect(c!.nextCuotasCents).toBe(2_000_000);
    expect(c!.closed).toBeNull(); // el resumen anterior (cerró 26/11) ya venció el 7/12
    const reply = await respond(db, "tarjeta", ctx);
    expect(reply).toContain("Visa");
    expect(reply).toContain("$ 70.000");
  });

  it("sin días cargados, el chat explica cómo", async () => {
    expect(await respond(db, "resumen de la tarjeta", ctx)).toContain("Cuentas");
  });
});

// ---------- Dólar ----------

describe("dólar MEP", () => {
  const api = (compra: number) =>
    (async (url: string | URL | Request) => {
      expect(String(url)).toBe(MEP_URL);
      return new Response(JSON.stringify({ compra, venta: compra + 10, fechaActualizacion: "2026-12-22T15:00:00Z" }), { status: 200 });
    }) as typeof fetch;

  it("baja la cotización una vez por día y pasa dólares a pesos", async () => {
    const r = await refreshMep(db, today, api(1180));
    expect(r).toMatchObject({ buyCents: 118000, day: today, source: "mep" });
    const again = await refreshMep(db, today, (async () => {
      throw new Error("no tendría que llamar");
    }) as typeof fetch);
    expect(again?.buyCents).toBe(118000);
    expect(usdToArs(10_000, r!)).toBe(11_800_000);
  });

  it("si la API falla, queda la última; la manual manda", async () => {
    await refreshMep(db, "2026-12-21", api(1100));
    const failing = (async () => new Response("caído", { status: 500 })) as typeof fetch;
    expect((await refreshMep(db, today, failing))?.buyCents).toBe(110000);
    await setManualRate(db, 125000, today);
    expect((await currentRate(db))?.source).toBe("manual");
    await setManualRate(db, null, today);
    expect((await currentRate(db))?.source).toBe("mep");
  });

  it("el saldo por chat suma los dólares", async () => {
    await createAccount(db, { name: "Ahorro", kind: "banco", currency: "USD", openingBalanceCents: 50_000, aliases: "" });
    await setManualRate(db, 100_000, today);
    const reply = await respond(db, "saldo", ctx);
    expect(reply).toContain("Con tus dólares al MEP");
    expect(await respond(db, "dólar", ctx)).toContain("son $ 500.000");
  });
});

// ---------- Compartidos ----------

describe("gastos compartidos", () => {
  beforeEach(async () => {
    await createPerson(db, { name: "Sofi", aliases: "sofía" });
    await createPerson(db, { name: "Tomi" });
  });

  it("'compartido' divide en partes iguales con los de siempre", async () => {
    const reply = await respond(db, "super 30k compartido", ctx);
    expect(reply).toContain("Lo dividí entre 3");
    expect(reply).toContain("tu parte es $ 10.000");
    const [tx] = await listTransactions(db);
    expect(tx).toMatchObject({ amountCents: 3_000_000, categoryName: "Supermercado", description: "Super" });
    const b = await sharedBalances(db);
    expect(b.map((x) => x.balanceCents)).toEqual([1_000_000, 1_000_000]);
  });

  it("nombrar a alguien divide solo con esa persona", async () => {
    await respond(db, "pizza 12000 a medias con sofi", ctx);
    const b = await sharedBalances(db);
    expect(b.find((x) => x.person.name === "Sofi")!.balanceCents).toBe(600_000);
    expect(b.find((x) => x.person.name === "Tomi")!.balanceCents).toBe(0);
    const [tx] = await listTransactions(db);
    expect(tx!.description.toLowerCase()).not.toContain("sofi");
  });

  it("si pagó otra persona, anota tu parte como deuda", async () => {
    const reply = await respond(db, "Sofi pagó 18k de la luz", ctx);
    expect(reply).toContain("Tu parte es $ 6.000");
    expect(reply).toContain("Le debés $ 6.000 a Sofi");
    expect(await listTransactions(db)).toHaveLength(0);
  });

  it("pagos entre ustedes, y 'cuánto me deben'", async () => {
    await respond(db, "super 30k compartido", ctx);
    const paid = await respond(db, "Tomi me pagó 10 lucas", ctx);
    expect(paid).toContain("Con Tomi quedaron a mano");
    const reint = (await listTransactions(db)).find((t) => t.kind === "ingreso")!;
    expect(reint.categoryName).toBe("Reintegros");
    await respond(db, "Sofi pagó 9000 de internet", ctx);
    const out = await respond(db, "le pagué 1000 a sofi", ctx);
    expect(out).toContain("Anoté que le pagaste $ 1.000 a Sofi");
    const q = await respond(db, "cuánto me deben", ctx);
    expect(q).toContain("Sofi te debe $ 8.000");
  });

  it("deshacer borra el gasto y lo que te debían", async () => {
    await respond(db, "super 30k compartido", ctx);
    await respond(db, "borrar el último", ctx);
    expect((await sharedBalances(db)).every((b) => b.balanceCents === 0)).toBe(true);
  });

  it("sin personas cargadas, 'compartido' avisa", async () => {
    const fresh = await makeTestDb();
    const reply = await respond(fresh, "super 30k compartido", ctx);
    expect(reply).toContain("Compartidos");
  });

  it("el parser solo lee nombres que conoce", () => {
    expect(parseMessage("Sofi pagó 18k de la luz", { today, people: ["sofi"] }).type).toBe("gasto_ajeno");
    expect(parseMessage("Sofi pagó 18k de la luz", { today, people: [] }).type).toBe("movimiento");
    expect(parseMessage("me pagó sofía 5000", { today, people: ["sofi", "sofia"] })).toMatchObject({ type: "pago_compartido", direction: "in", amountCents: 500_000 });
  });
});

// ---------- Metas ----------

describe("metas de ahorro", () => {
  it("dominio: avance y cuánto por mes", () => {
    expect(monthsBetween("2026-12-22", "2027-05-31")).toBe(6);
    expect(goalProgress(600_000, 0, "2027-05-31", "2026-12-22")).toMatchObject({ perMonthCents: 100_000, percent: 0 });
    expect(goalProgress(600_000, 600_000, null, "2026-12-22")).toMatchObject({ reached: true, perMonthCents: null, percent: 100 });
    expect(goalProgress(600_000, 0, "2026-11-30", "2026-12-22").overdue).toBe(true);
  });

  it("fechas objetivo", () => {
    expect(parseTargetDate("diciembre", "2026-12-22")).toBe("2026-12-31");
    expect(parseTargetDate("marzo", "2026-12-22")).toBe("2027-03-31");
    expect(parseTargetDate("julio de 2028", "2026-12-22")).toBe("2028-07-31");
    expect(parseTargetDate("fin de año", "2026-12-22")).toBe("2026-12-31");
    expect(parseTargetDate("3/2027", "2026-12-22")).toBe("2027-03-31");
    expect(parseTargetDate("mañana", "2026-12-22")).toBeNull();
  });

  it("crear, sumar, sacar y consultar por chat", async () => {
    const created = await respond(db, "meta moto 3 palos para junio", ctx);
    expect(created).toContain("Creé la meta Moto");
    expect(created).toContain("por mes");
    expect(await respond(db, "aparté 200k para la moto", ctx)).toContain("Llevás $ 200.000 de $ 3.000.000");
    expect(await respond(db, "saqué 50k de la moto", ctx)).toContain("Llevás $ 150.000");
    expect(await respond(db, "metas", ctx)).toContain("Moto: $ 150.000 de $ 3.000.000 (5%)");
    const [g] = await listGoals(db, today);
    expect(g).toMatchObject({ name: "Moto", targetDate: "2027-06-30", savedCents: 15_000_000 });
    // "saqué 50k" sin meta con ese nombre sigue siendo un gasto común
    expect(parseMessage("saqué 5000 del cajero", { today, goals: ["moto"] }).type).toBe("movimiento");
  });

  it("'quiero juntar' también crea la meta", async () => {
    await respond(db, "quiero juntar 500 lucas para un viaje en marzo", ctx);
    const [g] = await listGoals(db, today);
    expect(g).toMatchObject({ name: "Viaje", targetCents: 50_000_000, targetDate: "2027-03-31" });
  });

  it("aportar a una meta que no existe lista las que hay", async () => {
    await respond(db, "meta viaje 1 palo", ctx);
    expect(await respond(db, "aparté 10k para el auto", ctx)).toContain("Tus metas: Viaje");
  });
});

// ---------- Fotos de tickets ----------

const receipt = (over: Partial<ReceiptData> = {}): ReceiptData => ({
  is_receipt: true,
  total: 15430.5,
  currency: "ARS",
  merchant: "Farmacity",
  date: "2026-12-21",
  installments: 0,
  category_hint: "farmacia",
  ...over,
});

describe("fotos de tickets", () => {
  const image = { base64: "aGVsbG8=", mediaType: "image/jpeg" as const };

  it("anota el gasto que leyó, con la fecha del ticket", async () => {
    const reply = await handleReceipt(db, image, "con efectivo", { ...ctx, reader: async () => ({ data: receipt(), limited: false }) });
    expect(reply).toContain("Leí el ticket de Farmacity");
    const [tx] = await listTransactions(db);
    expect(tx).toMatchObject({ amountCents: 1_543_050, occurredOn: "2026-12-21", categoryName: "Salud", accountName: "Efectivo", source: "whatsapp" });
  });

  it("un ticket en cuotas arma el plan", async () => {
    await handleReceipt(db, image, "", { ...ctx, reader: async () => ({ data: receipt({ total: 90000, installments: 3, merchant: "Garbarino", category_hint: "tecnología" }), limited: false }) });
    expect((await listTransactions(db)).filter((t) => t.installmentPlanId)).toHaveLength(3);
  });

  it("compartido en el comentario lo divide", async () => {
    await createPerson(db, { name: "Sofi" });
    await handleReceipt(db, image, "compartido", { ...ctx, reader: async () => ({ data: receipt({ total: 20000 }), limited: false }) });
    expect((await sharedBalances(db))[0]!.balanceCents).toBe(1_000_000);
  });

  it("sin IA, sin cupo o sin ticket, no anota nada", async () => {
    expect(await handleReceipt(db, image, "", { ...ctx, reader: null })).toContain("ANTHROPIC_API_KEY");
    expect(await handleReceipt(db, image, "", { ...ctx, reader: async () => ({ data: null, limited: true }) })).toContain("cupo");
    expect(await handleReceipt(db, image, "", { ...ctx, reader: async () => ({ data: null, limited: false }) })).toContain("No pude leer");
    expect(await listTransactions(db)).toHaveLength(0);
  });

  it("valida lo que devuelve la IA", () => {
    expect(cleanReceipt(receipt({ is_receipt: false }), today)).toBeNull();
    expect(cleanReceipt(receipt({ total: 0 }), today)).toBeNull();
    expect(cleanReceipt(receipt({ date: "2027-01-01" }), today)!.date).toBe("");
    expect(cleanReceipt(receipt({ installments: 1 }), today)!.installments).toBe(0);
  });
});

it("las cuentas nuevas siguen sin días de cierre", async () => {
  const list = await listAccounts(db);
  expect(list.every((a) => a.closingDay === null && a.dueDay === null)).toBe(true);
});
