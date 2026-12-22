import { hasSession } from "@/lib/auth/guard";
import { isValidDate, isValidMonth } from "@/lib/dates";
import { EnvError } from "@/lib/env";
import { transactionsCsv } from "@/lib/export";
import { listAccounts } from "@/lib/repo/catalog";
import { listTransactions } from "@/lib/repo/transactions";
import { appContext } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Bajar movimientos en CSV. Los mismos filtros que la pantalla de Movimientos; sin filtros, todo. */
export async function GET(req: Request) {
  try {
    if (!(await hasSession())) return new Response("No autorizado", { status: 401 });
  } catch (e) {
    if (e instanceof EnvError) return new Response("Configuración incompleta", { status: 503 });
    throw e;
  }
  const { db } = await appContext();
  const sp = new URL(req.url).searchParams;
  const str = (k: string) => (sp.get(k) ?? "").trim().slice(0, 80);
  const num = (k: string) => (/^\d+$/.test(str(k)) ? Number(str(k)) : undefined);
  const month = isValidMonth(str("mes")) ? str("mes") : undefined;
  const from = isValidDate(str("desde")) ? str("desde") : undefined;
  const to = isValidDate(str("hasta")) ? str("hasta") : undefined;
  const [rows, accounts] = await Promise.all([
    listTransactions(db, { month: from || to || str("q") ? undefined : month, q: str("q") || undefined, from, to, categoryId: num("categoria"), accountId: num("cuenta"), limit: 100_000 }),
    listAccounts(db, true),
  ]);
  const name = (id: number | null) => accounts.find((a) => a.id === id)?.name ?? "";
  const file = `alcancia-${month ?? from ?? "movimientos"}.csv`;
  return new Response(transactionsCsv(rows, name), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${file}"`,
      "cache-control": "no-store",
    },
  });
}
