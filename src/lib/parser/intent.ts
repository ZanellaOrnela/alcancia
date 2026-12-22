import type { Currency } from "../money";
import type { Frequency } from "../domain/recurrence";

export type QueryKind = "saldo" | "resumen" | "categoria" | "cuotas" | "presupuestos" | "fijos" | "ultimos";

export type Intent =
  | {
      type: "movimiento";
      kind: "gasto" | "ingreso";
      amountCents: number;
      currency: Currency;
      description: string;
      date: string | null;
      text: string;
    }
  | {
      type: "cuotas";
      amountCents: number;
      perInstallment: boolean;
      count: number;
      currency: Currency;
      description: string;
      provider: string;
      firstDueOn: string | null;
      text: string;
    }
  | {
      type: "recurrente";
      kind: "gasto" | "ingreso";
      amountCents: number;
      currency: Currency;
      frequency: Frequency;
      description: string;
      startOn: string | null;
      text: string;
    }
  | { type: "transferencia"; amountCents: number; currency: Currency; fromText: string; toText: string; date: string | null }
  | { type: "consulta"; query: QueryKind; month: string | null; categoryText: string | null }
  | { type: "presupuesto"; categoryText: string; amountCents: number }
  | { type: "deshacer" }
  | { type: "ayuda" }
  | { type: "desconocido"; text: string };
