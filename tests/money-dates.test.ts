import { describe, expect, it } from "vitest";
import { formatMoney, parseAmount, splitEvenly } from "@/lib/money";
import { addMonths, monthRange, shiftMonth, toLocalDate } from "@/lib/dates";
import { buildSchedule, planProgress } from "@/lib/domain/installments";
import { dueOccurrences, monthlyEquivalent } from "@/lib/domain/recurrence";
import { budgetLevel, crossedThreshold } from "@/lib/domain/budgets";

describe("money", () => {
  it.each([
    ["3500", 350000],
    ["3.500", 350000],
    ["1.250.000", 125000000],
    ["3.500,50", 350050],
    ["3500.5", 350050],
    ["$2300", 230000],
    ["850k", 85000000],
    ["2,5k", 250000],
    ["20lucas", 2000000],
    ["1,2m", 120000000],
  ])("parseAmount(%s) = %i", (raw, cents) => expect(parseAmount(raw)).toBe(cents));
  it("rechaza basura y cero", () => {
    expect(parseAmount("abc")).toBeNull();
    expect(parseAmount("0")).toBeNull();
    expect(parseAmount("1.2.3")).toBeNull();
  });
  it("formatea en pesos", () => {
    expect(formatMoney(350000)).toBe("$ 3.500");
    expect(formatMoney(350050)).toBe("$ 3.500,50");
    expect(formatMoney(5000, "USD")).toContain("50");
  });
  it("reparte centavos", () => {
    expect(splitEvenly(1000, 3)).toEqual([334, 333, 333]);
    expect(splitEvenly(1000, 3).reduce((a, b) => a + b)).toBe(1000);
  });
});

describe("dates", () => {
  it("suma meses respetando fin de mes", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2026-01-31", 2, 31)).toBe("2026-03-31");
    expect(addMonths("2026-11-15", 3)).toBe("2027-02-15");
  });
  it("rangos de mes", () => {
    expect(monthRange("2026-12")).toEqual({ start: "2026-12-01", end: "2027-01-01" });
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
  });
  it("usa la hora de Córdoba", () => {
    // 22/12 a las 01:30 UTC todavía es 21/12 en Argentina
    expect(toLocalDate(new Date("2026-12-22T01:30:00Z"))).toBe("2026-12-21");
  });
});

describe("cuotas", () => {
  const schedule = buildSchedule({ totalCents: 10000000, count: 3, firstDueOn: "2026-12-31" });
  it("arma el cronograma mes a mes", () => {
    expect(schedule.map((s) => s.dueOn)).toEqual(["2026-12-31", "2027-01-31", "2027-02-28"]);
    expect(schedule.reduce((a, s) => a + s.amountCents, 0)).toBe(10000000);
  });
  it("calcula lo que falta", () => {
    const p = planProgress(schedule, "2027-01-31");
    expect(p).toMatchObject({ paidCount: 2, remainingCount: 1, nextDueOn: "2027-02-28", finishesOn: "2027-02-28" });
  });
});

describe("fijos", () => {
  it("genera las fechas atrasadas y la próxima", () => {
    const r = dueOccurrences({ frequency: "mensual", anchorDay: 31, nextRunOn: "2026-10-31", endOn: null }, "2026-12-22");
    expect(r.dates).toEqual(["2026-10-31", "2026-11-30"]);
    expect(r.nextRunOn).toBe("2026-12-31");
  });
  it("respeta la fecha de fin", () => {
    const r = dueOccurrences({ frequency: "semanal", anchorDay: 1, nextRunOn: "2026-12-01", endOn: "2026-12-10" }, "2026-12-22");
    expect(r.dates).toEqual(["2026-12-01", "2026-12-08"]);
  });
  it("equivalente mensual", () => {
    expect(monthlyEquivalent(1200, "anual")).toBe(100);
    expect(monthlyEquivalent(1200, "semanal")).toBe(5200);
  });
});

describe("presupuestos", () => {
  it("niveles", () => {
    expect(budgetLevel(70, 100).level).toBe("ok");
    expect(budgetLevel(85, 100).level).toBe("atencion");
    expect(budgetLevel(120, 100).level).toBe("excedido");
  });
  it("avisa solo al cruzar", () => {
    expect(crossedThreshold(70, 85, 100)).toBe("atencion");
    expect(crossedThreshold(85, 90, 100)).toBeNull();
    expect(crossedThreshold(90, 110, 100)).toBe("excedido");
  });
});
