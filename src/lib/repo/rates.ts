import { z } from "zod";
import type { Db } from "../db/client";
import { getSetting, setSetting } from "./kv";

/**
 * Cotización del dólar MEP para pasar los dólares a pesos. Se baja de
 * dolarapi.com una vez por día (lo hace el cron, y la pantalla de inicio si el
 * cron todavía no corrió) y se guarda en settings. Si preferís un valor tuyo,
 * lo cargás en Cuentas y ese manda.
 */

export const MEP_URL = "https://dolarapi.com/v1/dolares/bolsa";
const KEY = "dolar_mep";
const MANUAL_KEY = "dolar_mep_manual";

const ApiSchema = z.object({ compra: z.number().positive(), venta: z.number().positive(), fechaActualizacion: z.string().optional() });

export type Rate = {
  /** Pesos que te dan por cada dólar (centavos). Es el que usamos para valuar lo que tenés. */
  buyCents: number;
  sellCents: number;
  day: string;
  source: "mep" | "manual";
};

export async function fetchMep(fetchImpl: typeof fetch = fetch): Promise<{ buyCents: number; sellCents: number } | null> {
  try {
    const res = await fetchImpl(MEP_URL, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(4000) });
    if (!res.ok) return null;
    const parsed = ApiSchema.safeParse(await res.json());
    if (!parsed.success) return null;
    return { buyCents: Math.round(parsed.data.compra * 100), sellCents: Math.round(parsed.data.venta * 100) };
  } catch {
    return null;
  }
}

function parseStored(raw: string | null): Rate | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<Rate>;
    if (typeof v.buyCents === "number" && v.buyCents > 0 && typeof v.day === "string") {
      return { buyCents: v.buyCents, sellCents: v.sellCents ?? v.buyCents, day: v.day, source: v.source === "manual" ? "manual" : "mep" };
    }
  } catch {
    // valor viejo o roto: se ignora
  }
  return null;
}

export async function setManualRate(db: Db, buyCents: number | null, today: string): Promise<void> {
  if (buyCents === null) {
    await setSetting(db, MANUAL_KEY, "");
    return;
  }
  if (!Number.isInteger(buyCents) || buyCents <= 0) throw new Error("La cotización tiene que ser mayor a cero");
  await setSetting(db, MANUAL_KEY, JSON.stringify({ buyCents, sellCents: buyCents, day: today, source: "manual" }));
}

/** Baja la cotización si la guardada no es de hoy. Nunca tira error: si falla, queda la última. */
export async function refreshMep(db: Db, today: string, fetchImpl: typeof fetch = fetch): Promise<Rate | null> {
  const stored = parseStored(await getSetting(db, KEY));
  if (stored && stored.day === today) return stored;
  const fresh = await fetchMep(fetchImpl);
  if (!fresh) return stored;
  const rate: Rate = { ...fresh, day: today, source: "mep" };
  await setSetting(db, KEY, JSON.stringify(rate));
  return rate;
}

/** La cotización a usar: la manual si la cargaste, si no la última del MEP. */
export async function currentRate(db: Db): Promise<Rate | null> {
  const manual = parseStored(await getSetting(db, MANUAL_KEY));
  if (manual) return manual;
  return parseStored(await getSetting(db, KEY));
}

export function usdToArs(usdCents: number, rate: Rate): number {
  return Math.round((usdCents * rate.buyCents) / 100);
}
