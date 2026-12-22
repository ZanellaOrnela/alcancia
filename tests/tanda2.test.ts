import { beforeEach, describe, expect, it } from "vitest";
import { makeTestDb } from "./helpers";
import type { Db } from "@/lib/db/client";
import { respond } from "@/lib/bot/handle";
import { parseMessage } from "@/lib/parser/parse";
import { createTransaction, listTransactions } from "@/lib/repo/transactions";
import { createRecurringRule } from "@/lib/repo/plans";
import { findCategoryByName, listCategories } from "@/lib/repo/catalog";
import { compareWithPrevious, ignoreCandidate, savingsSuggestions, subscriptionCandidates } from "@/lib/repo/insights";
import { fetchIpc, getIpc, indexFor, inflationFactor, IPC_URL, refreshIpc } from "@/lib/repo/ipc";
import { detectSubscriptions, detectionKey } from "@/lib/domain/subscriptions";
import { savingsReport } from "@/lib/domain/savings";
import { amountCell, csvCell, transactionsCsv } from "@/lib/export";
import { listGoals } from "@/lib/repo/goals";
import { setManualRate } from "@/lib/repo/rates";
import manifest from "@/app/manifest";

const today = "2026-12-22";
const ctx = { channel: "chat" as const, today };

let db: Db;
let cat: (name: string) => number;
beforeEach(async () => {
  db = await makeTestDb();
  const cats = await listCategories(db);
  cat = (name) => findCategoryByName(cats, name)!.id;
});

const gasto = (occurredOn: string, pesos: number, description: string, category = "Otros gastos") =>
  createTransaction(db, { kind: "gasto", amountCents: pesos * 100, occurredOn, description, categoryId: cat(category) });
const ingreso = (occurredOn: string, pesos: number) =>
  createTransaction(db, { kind: "ingreso", amountCents: pesos * 100, occurredOn, description: "Sueldo", categoryId: cat("Sueldo") });

// ---------- Comparar con el mes pasado ----------

describe("comparar con el mes pasado", () => {
  it("un mes en curso se compara hasta el mismo día", async () => {
    await gasto("2026-11-10", 10_000, "Super", "Supermercado");
    await gasto("2026-11-28", 50_000, "Super grande", "Supermercado"); // después del 22: no cuenta
    await gasto("2026-12-05", 15_000, "Super", "Supermercado");
    await gasto("2026-12-06", 3_000, "Uber", "Transporte");
    const c = await compareWithPrevious(db, "2026-12", today);
    expect(c.untilDay).toBe(22);
    expect(c.previousCents).toBe(1_000_000);
    expect(c.currentCents).toBe(1_800_000);
    expect(c.pct).toBe(80);
    expect(c.categories[0]).toMatchObject({ name: "Supermercado", deltaCents: 500_000 });
  });

  it("un mes cerrado se compara entero, y con IPC descuenta la inflación", async () => {
    await gasto("2026-10-10", 100_000, "Alquiler", "Casa");
    await gasto("2026-11-10", 110_000, "Alquiler", "Casa");
    const ipc = { months: { "2026-10": 100, "2026-11": 105 }, fetchedOn: today };
    const c = await compareWithPrevious(db, "2026-11", today, ipc);
    expect(c.untilDay).toBeNull();
    expect(c.pct).toBe(10);
    expect(c.realPct).toBe(5); // 110 contra 105 en pesos de noviembre
  });

  it("el resumen del chat lo cuenta", async () => {
    await gasto("2026-11-03", 10_000, "Pizza", "Comida y salidas");
    await gasto("2026-12-03", 20_000, "Pizza", "Comida y salidas");
    const reply = await respond(db, "resumen", ctx);
    expect(reply).toContain("Gastaste 100% más que a esta altura de noviembre");
    expect(reply).toContain("Comida y salidas (+$ 10.000)");
  });
});

// ---------- Inflación ----------

describe("IPC del INDEC", () => {
  const api = (rows: [string, number | null][]) =>
    (async (url: string | URL | Request) => {
      expect(String(url)).toBe(IPC_URL);
      return new Response(JSON.stringify({ data: rows }), { status: 200 });
    }) as typeof fetch;

  it("lee la serie y guarda una vez por semana", async () => {
    expect(await fetchIpc(api([["2026-09-01", 100], ["2026-10-01", 102.5], ["2026-11-01", null]]))).toEqual({ "2026-09": 100, "2026-10": 102.5 });
    await refreshIpc(db, today, api([["2026-10-01", 102.5]]));
    const boom = (async () => {
      throw new Error("no tendría que llamar");
    }) as typeof fetch;
    expect((await refreshIpc(db, "2026-12-25", boom))?.months["2026-10"]).toBe(102.5);
    expect((await refreshIpc(db, "2027-01-05", api([["2026-11-01", 104]])))?.months).toEqual({ "2026-10": 102.5, "2026-11": 104 });
  });

  it("los meses sin dato usan el último publicado", () => {
    const ipc = { months: { "2026-09": 100, "2026-10": 110 }, fetchedOn: today };
    expect(indexFor(ipc, "2026-12")).toBe(110);
    expect(indexFor(ipc, "2026-01")).toBeNull();
    expect(inflationFactor(ipc, "2026-09", "2026-12")).toBeCloseTo(1.1);
  });

  it("si la API falla no rompe nada", async () => {
    expect(await refreshIpc(db, today, (async () => new Response("x", { status: 500 })) as typeof fetch)).toBeNull();
    expect(await getIpc(db)).toBeNull();
  });
});

// ---------- Suscripciones ----------

describe("detectar suscripciones", () => {
  const months = ["2026-12", "2026-11", "2026-10", "2026-09"];
  const tx = (occurredOn: string, amountCents: number, description: string, categoryId: number | null = 7) => ({
    description, amountCents, currency: "ARS", occurredOn, kind: "gasto", categoryId, accountId: null, installmentPlanId: null, recurringRuleId: null, source: "manual",
  });

  it("encuentra lo que se repite con montos parecidos", () => {
    const list = [
      tx("2026-09-05", 990_000, "Spotify"),
      tx("2026-10-05", 990_000, "Spotify"),
      tx("2026-11-05", 1_090_000, "Spotify"),
      tx("2026-11-07", 3_000_000, "Gimnasio"),
      tx("2026-12-07", 3_000_000, "Gimnasio"),
      // el súper todas las semanas no es una suscripción
      ...["2026-10-01", "2026-10-08", "2026-10-15", "2026-11-01", "2026-11-08", "2026-12-01"].map((d) => tx(d, 2_000_000, "Super", 1)),
      // fuera de las categorías de suscripción: mismo monto pero distinto día, no cuenta
      tx("2026-09-03", 500_000, "Delivery", 2),
      tx("2026-10-17", 500_000, "Delivery", 2),
      tx("2026-11-28", 500_000, "Delivery", 2),
    ];
    const found = detectSubscriptions(list, { months, ruleKeys: [], ignored: [], subscriptionCategoryIds: [7] });
    expect(found.map((f) => f.description)).toEqual(["Spotify"]);
    expect(found[0]).toMatchObject({ day: 5, lastOn: "2026-11-05", amountCents: 1_090_000 });
    expect(detectSubscriptions(list, { months, ruleKeys: ["spotify"], ignored: [], subscriptionCategoryIds: [7] })).toEqual([]);
    expect(detectSubscriptions(list, { months, ruleKeys: [], ignored: ["spotify"], subscriptionCategoryIds: [7] })).toEqual([]);
    // sin saber que es una suscripción, un 10% de diferencia ya no alcanza
    expect(detectSubscriptions(list, { months, ruleKeys: [], ignored: [] })).toEqual([]);
  });

  it("un débito fijo en otra categoría: mismo monto y mismo día", () => {
    const list = [tx("2026-09-10", 1_500_000, "Seguro", 3), tx("2026-10-11", 1_500_000, "Seguro", 3), tx("2026-11-10", 1_500_000, "Seguro", 3)];
    expect(detectSubscriptions(list, { months, ruleKeys: [], ignored: [] }).map((c) => c.key)).toEqual(["seguro"]);
  });

  it("montos muy distintos no cuentan", () => {
    const list = [tx("2026-09-05", 100_000, "Kiosco"), tx("2026-10-05", 500_000, "Kiosco"), tx("2026-11-05", 100_000, "Kiosco")];
    expect(detectSubscriptions(list, { months, ruleKeys: [], ignored: [], subscriptionCategoryIds: [7] })).toEqual([]);
  });

  it("la clave ignora números y palabras de relleno", () => {
    expect(detectionKey("Pago Netflix 12/2026")).toBe("netflix");
    expect(detectionKey("Débito automático Personal")).toBe("automatico personal");
  });

  it("con la base, y 'no es fijo' la saca", async () => {
    for (const d of ["2026-09-10", "2026-10-10", "2026-11-10"]) await gasto(d, 9_500, "Netflix", "Servicios y suscripciones");
    const found = await subscriptionCandidates(db, today);
    expect(found.map((f) => f.key)).toEqual(["netflix"]);
    await ignoreCandidate(db, "netflix");
    expect(await subscriptionCandidates(db, today)).toEqual([]);
  });

  it("si ya está agendado, no lo sugiere", async () => {
    for (const d of ["2026-09-10", "2026-10-10", "2026-11-10"]) await gasto(d, 9_500, "Netflix", "Servicios y suscripciones");
    await createRecurringRule(db, { description: "Netflix", kind: "gasto", amountCents: 950_000, frequency: "mensual", startOn: "2026-12-10" });
    expect(await subscriptionCandidates(db, today)).toEqual([]);
  });
});

// ---------- Sugerencias de ahorro ----------

describe("sugerencias de ahorro", () => {
  it("dominio: capacidad, recortes y metas en dólares", () => {
    const r = savingsReport({
      history: [
        { month: "2026-11", ingresos: 100_000_000, gastos: 80_000_000 },
        { month: "2026-10", ingresos: 100_000_000, gastos: 90_000_000 },
        { month: "2026-09", ingresos: 0, gastos: 0 },
      ],
      categories: [
        { categoryId: 1, name: "Comida", lastCents: 6_000_000, averageCents: 4_000_000 },
        { categoryId: 2, name: "Super", lastCents: 10_200_000, averageCents: 10_000_000 },
      ],
      goals: [{ id: 1, name: "Auto", currency: "USD", remainingCents: 1_000_000, perMonthCents: 100_000, targetDate: "2027-09-30", reached: false }],
      rateCents: 120_000,
    });
    expect(r.capacityCents).toBe(15_000_000); // $ 150.000 por mes, sin contar el mes vacío
    expect(r.monthsUsed).toBe(2);
    expect(r.cuts.map((c) => c.name)).toEqual(["Comida"]);
    expect(r.cutsTotalCents).toBe(2_000_000);
    const [auto] = r.goals;
    expect(auto!.remainingArsCents).toBe(1_200_000_000); // US$ 10.000 a $ 1.200 = $ 12.000.000
    expect(auto!.neededPerMonthArsCents).toBe(120_000_000); // US$ 1.000 por mes = $ 1.200.000
    expect(auto!.gapArsCents).toBe(105_000_000); // te sobran $ 150.000: faltan $ 1.050.000 por mes
    expect(auto!.monthsAtCapacity).toBe(80);
  });

  it("sin cotización, la meta en dólares no se pasa a pesos", () => {
    const r = savingsReport({ history: [], categories: [], goals: [{ id: 1, name: "Auto", currency: "USD", remainingCents: 100, perMonthCents: null, targetDate: null, reached: false }], rateCents: null });
    expect(r.capacityCents).toBeNull();
    expect(r.goals[0]!.remainingArsCents).toBeNull();
  });

  it("los recortes no cuentan alquileres agendados ni cuotas", async () => {
    await createRecurringRule(db, { description: "Alquiler", kind: "gasto", amountCents: 50_000_000, frequency: "mensual", startOn: "2026-10-01" });
    const { materializeRecurring } = await import("@/lib/repo/plans");
    await materializeRecurring(db, today);
    await gasto("2026-08-10", 1_000, "Algo");
    const s = await savingsSuggestions(db, today);
    expect(s.cuts.find((c) => c.name === "Casa")).toBeUndefined();
  });

  it("chat: meta del auto en dólares y sugerencias", async () => {
    const reply = await respond(db, "meta auto 15000 usd para diciembre 2027", ctx);
    expect(reply).toContain("Creé la meta Auto");
    const [g] = await listGoals(db, today);
    expect(g).toMatchObject({ currency: "USD", targetCents: 1_500_000, targetDate: "2027-12-31" });
    expect(parseMessage("meta auto 15 mil dolares", { today })).toMatchObject({ type: "meta_nueva", currency: "USD", amountCents: 1_500_000 });
    expect(parseMessage("quiero juntar usd 8000 para un auto", { today })).toMatchObject({ type: "meta_nueva", currency: "USD", amountCents: 800_000, name: "auto" });

    await setManualRate(db, 120_000, today);
    for (const m of ["2026-08", "2026-09", "2026-10", "2026-11"]) {
      await ingreso(`${m}-01`, 1_000_000);
      await gasto(`${m}-05`, 600_000, "Alquiler", "Casa");
    }
    await gasto("2026-08-10", 40_000, "Salidas", "Comida y salidas");
    await gasto("2026-09-10", 40_000, "Salidas", "Comida y salidas");
    await gasto("2026-10-10", 40_000, "Salidas", "Comida y salidas");
    await gasto("2026-11-10", 100_000, "Salidas", "Comida y salidas");
    const s = await savingsSuggestions(db, today);
    expect(s.cuts[0]).toMatchObject({ name: "Comida y salidas", savingCents: 6_000_000 });
    const text = await respond(db, "cómo ahorro", ctx);
    expect(text).toContain("te sobraron en promedio");
    expect(text).toContain("Comida y salidas");
    expect(text).toContain("Auto: te faltan US$ 15.000 (unos $ 18.000.000)");
  });

  it("'ahorros' sigue mostrando las metas", () => {
    expect(parseMessage("mis ahorros", { today })).toMatchObject({ type: "consulta", query: "metas" });
    expect(parseMessage("cómo ahorro más", { today })).toMatchObject({ type: "consulta", query: "ahorro" });
  });
});

// ---------- Exportar ----------

describe("exportar a Excel", () => {
  it("formato argentino, signo y celdas seguras", async () => {
    await gasto("2026-12-01", 3_500, "Café; medialunas", "Comida y salidas");
    await createTransaction(db, { kind: "ingreso", amountCents: 85_000_050, occurredOn: "2026-12-02", description: "=HYPERLINK(\"x\")" });
    const csv = transactionsCsv(await listTransactions(db));
    expect(csv.startsWith("\uFEFFFecha;Tipo;Detalle")).toBe(true);
    expect(csv).toContain('2026-12-01;Gasto;"Café; medialunas";Comida y salidas;;;ARS;-3500,00;manual');
    expect(csv).toContain("'=HYPERLINK");
    expect(csv).toContain("850000,50");
    expect(amountCell(-5)).toBe("-0,05");
    expect(csvCell("+54 9 351")).toBe("'+54 9 351");
  });
});

// ---------- App en el celu ----------

describe("app en el celu", () => {
  it("el manifest abre como app, con íconos", () => {
    const m = manifest();
    expect(m.display).toBe("standalone");
    expect(m.start_url).toBe("/");
    expect(m.icons?.map((i) => i.sizes)).toEqual(["192x192", "512x512", "512x512"]);
  });
});
