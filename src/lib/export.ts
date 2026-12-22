import type { TxRow } from "./repo/transactions";

/**
 * Exporta movimientos a CSV para abrir con Excel o Google Sheets en
 * Argentina: separador ";", coma decimal y BOM para que respete los acentos.
 */

const KIND: Record<string, string> = { gasto: "Gasto", ingreso: "Ingreso", transferencia: "Transferencia" };

/** Excel ejecuta celdas que empiezan con = + - @: las neutralizamos. */
export function csvCell(value: string): string {
  let v = value.replace(/\r?\n/g, " ");
  if (/^[=+\-@\t]/.test(v)) v = `'${v}`;
  return /[;"]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export function amountCell(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)},${String(abs % 100).padStart(2, "0")}`;
}

export function transactionsCsv(rows: TxRow[], accountName: (id: number | null) => string = () => ""): string {
  const header = ["Fecha", "Tipo", "Detalle", "Categoría", "Cuenta", "Hacia", "Moneda", "Monto", "Origen"];
  const lines = rows.map((t) =>
    [
      t.occurredOn,
      KIND[t.kind] ?? t.kind,
      csvCell(t.description),
      csvCell(t.categoryName ?? ""),
      csvCell(t.accountName ?? ""),
      csvCell(t.kind === "transferencia" ? accountName(t.toAccountId) : ""),
      t.currency,
      // los montos con signo: lo que sale va en negativo
      amountCell(t.kind === "gasto" ? -t.amountCents : t.amountCents),
      t.installmentPlanId ? "cuota" : t.source,
    ].join(";"),
  );
  return "\uFEFF" + [header.join(";"), ...lines].join("\r\n") + "\r\n";
}
