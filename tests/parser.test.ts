import { describe, expect, it } from "vitest";
import { parseMessage } from "@/lib/parser/parse";

const ctx = { today: "2026-12-22" };
const p = (s: string) => parseMessage(s, ctx);

describe("parseMessage: gastos e ingresos", () => {
  it("gasto simple con verbo", () => {
    expect(p("gasté 3500 en el super")).toMatchObject({ type: "movimiento", kind: "gasto", amountCents: 350000, description: "super" });
  });
  it("gasto sin verbo", () => {
    expect(p("uber 2.300,50")).toMatchObject({ type: "movimiento", kind: "gasto", amountCents: 230050, description: "uber" });
  });
  it("montos con k, lucas y palos", () => {
    expect(p("cobré 850k de sueldo")).toMatchObject({ type: "movimiento", kind: "ingreso", amountCents: 85_000_000 });
    expect(p("20 lucas en ropa")).toMatchObject({ amountCents: 2_000_000, kind: "gasto" });
    expect(p("me pagaron 1,5 palos del proyecto")).toMatchObject({ kind: "ingreso", amountCents: 150_000_000 });
  });
  it("fechas relativas y absolutas", () => {
    expect(p("ayer pagué 12000 de luz")).toMatchObject({ date: "2026-12-21", amountCents: 1_200_000 });
    expect(p("café 2500 el 3")).toMatchObject({ date: "2026-12-03", amountCents: 250_000 });
    expect(p("farmacia 8000 el 28")).toMatchObject({ date: "2026-11-28" });
    expect(p("cine 9000 15/12")).toMatchObject({ date: "2026-12-15", amountCents: 900_000 });
  });
  it("dólares", () => {
    expect(p("gasté 50 usd en hosting")).toMatchObject({ currency: "USD", amountCents: 5000 });
  });
  it("ingreso por transferencia recibida", () => {
    expect(p("me transfirieron 30000 de mamá")).toMatchObject({ type: "movimiento", kind: "ingreso", amountCents: 3_000_000 });
  });
});

describe("parseMessage: cuotas, fijos y transferencias", () => {
  it("total en cuotas", () => {
    expect(p("compré zapatillas 120000 en 6 cuotas con gocuotas")).toMatchObject({
      type: "cuotas",
      amountCents: 12_000_000,
      count: 6,
      perInstallment: false,
      provider: "GoCuotas",
      description: "zapatillas",
    });
  });
  it("valor por cuota", () => {
    expect(p("notebook 12 cuotas de 85.000")).toMatchObject({ type: "cuotas", count: 12, perInstallment: true, amountCents: 8_500_000 });
  });
  it("fijo mensual", () => {
    expect(p("netflix 9500 todos los meses")).toMatchObject({ type: "recurrente", frequency: "mensual", amountCents: 950_000, description: "netflix" });
    expect(p("gym 25000 por mes")).toMatchObject({ type: "recurrente", frequency: "mensual" });
  });
  it("transferencia entre cuentas", () => {
    expect(p("pasé 20000 de mp a efectivo")).toMatchObject({ type: "transferencia", amountCents: 2_000_000, fromText: "mp", toText: "efectivo" });
  });
});

describe("parseMessage: consultas y comandos", () => {
  it.each([
    ["saldo", "saldo"],
    ["¿cuánto tengo?", "saldo"],
    ["resumen", "resumen"],
    ["cómo vengo este mes", "resumen"],
    ["cuotas", "cuotas"],
    ["presupuestos", "presupuestos"],
    ["fijos", "fijos"],
    ["últimos movimientos", "ultimos"],
  ])("%s → %s", (text, query) => {
    expect(p(text)).toMatchObject({ type: "consulta", query });
  });
  it("gasto por categoría y mes pasado", () => {
    expect(p("cuánto gasté en comida el mes pasado")).toMatchObject({ type: "consulta", query: "categoria", categoryText: "comida", month: "2026-11" });
  });
  it("mes por nombre", () => {
    expect(p("resumen de octubre")).toMatchObject({ query: "resumen", month: "2026-10" });
  });
  it("presupuesto", () => {
    expect(p("presupuesto comida 80000")).toEqual({ type: "presupuesto", categoryText: "comida", amountCents: 8_000_000 });
  });
  it("deshacer y ayuda", () => {
    expect(p("borrar el último")).toEqual({ type: "deshacer" });
    expect(p("ayuda")).toEqual({ type: "ayuda" });
    expect(p("hola")).toEqual({ type: "ayuda" });
  });
  it("texto sin sentido", () => {
    expect(p("qué onda el clima")).toMatchObject({ type: "desconocido" });
  });
});
