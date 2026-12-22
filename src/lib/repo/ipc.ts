import { z } from "zod";
import type { Db } from "../db/client";
import { addDays, compareDates } from "../dates";
import { getSetting, setSetting } from "./kv";

/**
 * Inflación: índice de precios al consumidor (IPC nivel general nacional) del
 * INDEC, de la API de series de tiempo de datos.gob.ar. Se baja una vez por
 * semana y se guarda en settings. El INDEC publica cada mes a mediados del
 * siguiente, así que los últimos meses usan el último índice que hay.
 */

export const IPC_URL = "https://apis.datos.gob.ar/series/api/series/?ids=148.3_INIVELNAL_DICI_M_26&format=json&last=36";
const KEY = "ipc_indec";

const ApiSchema = z.object({ data: z.array(z.tuple([z.string(), z.number().nullable()])) });

export type Ipc = { months: Record<string, number>; fetchedOn: string };

export async function fetchIpc(fetchImpl: typeof fetch = fetch): Promise<Record<string, number> | null> {
  try {
    const res = await fetchImpl(IPC_URL, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const parsed = ApiSchema.safeParse(await res.json());
    if (!parsed.success) return null;
    const months: Record<string, number> = {};
    for (const [date, value] of parsed.data.data) {
      if (value !== null && value > 0 && /^\d{4}-\d{2}-01$/.test(date)) months[date.slice(0, 7)] = value;
    }
    return Object.keys(months).length ? months : null;
  } catch {
    return null;
  }
}

export async function getIpc(db: Db): Promise<Ipc | null> {
  const raw = await getSetting(db, KEY);
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Ipc;
    return v && typeof v.months === "object" && typeof v.fetchedOn === "string" ? v : null;
  } catch {
    return null;
  }
}

/** Actualiza si lo guardado tiene más de una semana. Si falla, queda lo último. */
export async function refreshIpc(db: Db, today: string, fetchImpl: typeof fetch = fetch): Promise<Ipc | null> {
  const stored = await getIpc(db);
  if (stored && compareDates(stored.fetchedOn, addDays(today, -7)) > 0) return stored;
  const months = await fetchIpc(fetchImpl);
  if (!months) return stored;
  const ipc = { months: { ...(stored?.months ?? {}), ...months }, fetchedOn: today };
  await setSetting(db, KEY, JSON.stringify(ipc));
  return ipc;
}

/** Índice de un mes; si todavía no salió, el último publicado antes. */
export function indexFor(ipc: Ipc, month: string): number | null {
  if (ipc.months[month]) return ipc.months[month]!;
  const earlier = Object.keys(ipc.months).filter((m) => m < month).sort();
  const last = earlier[earlier.length - 1];
  return last ? ipc.months[last]! : null;
}

/** Cuánto vale hoy un peso de `month` (1,3 = 30% de inflación entre medio). */
export function inflationFactor(ipc: Ipc, month: string, toMonth: string): number | null {
  const from = indexFor(ipc, month);
  const to = indexFor(ipc, toMonth);
  return from && to ? to / from : null;
}

/** El último mes con dato publicado. */
export function lastPublished(ipc: Ipc): string | null {
  const keys = Object.keys(ipc.months).sort();
  return keys[keys.length - 1] ?? null;
}
