import { createHash } from "node:crypto";
import type { Db } from "../db/client";
import { isValidDate } from "../dates";
import { parseAmount } from "../money";
import { defaultAccount, fallbackCategory, listAccounts, listCategories, matchCategory } from "../repo/catalog";
import { createTransactionOnce } from "../repo/transactions";
import { normalize } from "../text";

/**
 * Importa un CSV de movimientos (por ejemplo el reporte de "Dinero en cuenta"
 * o "Liquidaciones" que se baja de Mercado Pago, o un extracto del banco).
 * Reconoce las columnas por nombre; los montos negativos son gastos.
 */

export function parseCsv(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, "");
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : firstLine.includes("\t") ? "\t" : ",";
  const out: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]!;
    if (quoted) {
      if (ch === '"' && clean[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && clean[i + 1] === "\n") i++;
      row.push(field);
      if (row.some((f) => f.trim() !== "")) out.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== "")) out.push(row);
  return out;
}

const COLS = {
  date: ["fecha", "date", "fecha de origen", "fecha de creacion", "fecha de liberacion", "release_date", "date_created", "transaction_date", "fecha de operacion"],
  amount: ["monto", "importe", "amount", "valor", "monto neto", "net_amount", "transaction_amount", "real_amount", "monto bruto"],
  credit: ["net_credit_amount", "credito", "ingreso", "credit"],
  debit: ["net_debit_amount", "debito", "egreso", "debit"],
  description: ["descripcion", "description", "detalle", "concepto", "tipo de operacion", "transaction_type", "description_type"],
  id: ["source_id", "id de operacion", "operation_id", "id", "reference_id", "numero de operacion", "id de la operacion"],
};

function findCol(headers: string[], names: string[]): number {
  for (const n of names) {
    const i = headers.indexOf(n);
    if (i >= 0) return i;
  }
  return -1;
}

export function parseCsvDate(raw: string): string | null {
  const s = raw.trim();
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return isValidDate(iso[0]) ? iso[0] : null;
  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/);
  if (dmy) {
    const y = dmy[3]!.length === 2 ? `20${dmy[3]}` : dmy[3]!;
    const d = `${y}-${dmy[2]!.padStart(2, "0")}-${dmy[1]!.padStart(2, "0")}`;
    return isValidDate(d) ? d : null;
  }
  return null;
}

/** "-1.234,56" → -123456 centavos. */
export function parseSignedAmount(raw: string): number | null {
  let s = raw.trim().replace(/\s|\$|ARS/gi, "");
  if (!s) return null;
  let negative = false;
  if (s.startsWith("-") || (s.startsWith("(") && s.endsWith(")"))) {
    negative = true;
    s = s.replace(/^[-(]|\)$/g, "");
  }
  if (s.startsWith("+")) s = s.slice(1);
  if (/^\d+\.\d{1,2}$/.test(s) || /^\d+$/.test(s)) {
    const v = Math.round(Number(s) * 100);
    return v === 0 ? null : negative ? -v : v;
  }
  const cents = parseAmount(s);
  return cents === null ? null : negative ? -cents : cents;
}

export type CsvRow = { date: string; amountCents: number; description: string; id: string | null };

export function extractRows(text: string): { rows: CsvRow[]; skipped: number; error?: string } {
  const table = parseCsv(text);
  if (table.length < 2) return { rows: [], skipped: 0, error: "El archivo está vacío" };
  const headers = table[0]!.map((h) => normalize(h).replace(/\s+/g, " "));
  const iDate = findCol(headers, COLS.date);
  const iAmount = findCol(headers, COLS.amount);
  const iCredit = findCol(headers, COLS.credit);
  const iDebit = findCol(headers, COLS.debit);
  const iDesc = findCol(headers, COLS.description);
  const iId = findCol(headers, COLS.id);
  if (iDate < 0 || (iAmount < 0 && iCredit < 0 && iDebit < 0)) {
    return { rows: [], skipped: table.length - 1, error: "No encontré columnas de fecha y monto" };
  }
  const rowsOut: CsvRow[] = [];
  let skipped = 0;
  for (const r of table.slice(1)) {
    const date = parseCsvDate(r[iDate] ?? "");
    let amount: number | null = null;
    if (iAmount >= 0) amount = parseSignedAmount(r[iAmount] ?? "");
    if (amount === null && (iCredit >= 0 || iDebit >= 0)) {
      const credit = iCredit >= 0 ? (parseSignedAmount(r[iCredit] ?? "") ?? 0) : 0;
      const debit = iDebit >= 0 ? (parseSignedAmount(r[iDebit] ?? "") ?? 0) : 0;
      amount = Math.abs(credit) - Math.abs(debit) || null;
    }
    if (!date || !amount) {
      skipped++;
      continue;
    }
    const id = iId >= 0 ? (r[iId] ?? "").trim() || null : null;
    rowsOut.push({ date, amountCents: amount, description: (iDesc >= 0 ? r[iDesc] : "")?.trim() || "", id });
  }
  return { rows: rowsOut, skipped };
}

export async function importCsv(db: Db, text: string): Promise<{ creados: number; repetidos: number; salteados: number; error?: string }> {
  if (text.length > 5_000_000) return { creados: 0, repetidos: 0, salteados: 0, error: "El archivo es muy grande (máximo 5 MB)" };
  const { rows, skipped, error } = extractRows(text);
  if (error) return { creados: 0, repetidos: 0, salteados: skipped, error };
  const [accs, cats] = await Promise.all([listAccounts(db), listCategories(db)]);
  const account = accs.find((a) => a.isMercadoPago) ?? (await defaultAccount(db, accs));
  const seenIds = new Map<string, number>();
  let creados = 0;
  let repetidos = 0;
  for (const row of rows) {
    const kind = row.amountCents > 0 ? "ingreso" : "gasto";
    let externalId: string;
    if (row.id && /^\d+$/.test(row.id)) {
      const n = seenIds.get(row.id) ?? 0;
      seenIds.set(row.id, n + 1);
      externalId = n === 0 ? `mp:${row.id}` : `mp:${row.id}:${n}`;
    } else {
      externalId = `csv:${createHash("sha1").update(`${row.date}|${row.amountCents}|${row.description}|${row.id ?? ""}`).digest("hex").slice(0, 20)}`;
    }
    const description = row.description || (kind === "ingreso" ? "Ingreso importado" : "Gasto importado");
    const category = matchCategory(cats, description, kind) ?? fallbackCategory(cats, kind);
    const tx = await createTransactionOnce(db, {
      kind,
      amountCents: Math.abs(row.amountCents),
      currency: "ARS",
      occurredOn: row.date,
      description: description.slice(0, 120),
      accountId: account?.id ?? null,
      categoryId: category?.id ?? null,
      source: "csv",
      externalId,
    });
    if (tx) creados++;
    else repetidos++;
  }
  return { creados, repetidos, salteados: skipped };
}
