import { isValidMonth, monthOf } from "./dates";

export type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export async function monthParam(searchParams: SearchParams, today: string): Promise<string> {
  const sp = await searchParams;
  const raw = typeof sp.mes === "string" ? sp.mes : "";
  return isValidMonth(raw) ? raw : monthOf(today);
}

export async function numberParam(searchParams: SearchParams, key: string): Promise<number | undefined> {
  const sp = await searchParams;
  const raw = sp[key];
  return typeof raw === "string" && /^\d+$/.test(raw) ? Number(raw) : undefined;
}
