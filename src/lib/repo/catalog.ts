import { and, asc, eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { accounts, categories, settings, type Account, type Category } from "../db/schema";
import { containsWord, normalize } from "../text";

export async function listCategories(db: Db, kind?: "gasto" | "ingreso"): Promise<Category[]> {
  const where = kind ? and(eq(categories.archived, false), eq(categories.kind, kind)) : eq(categories.archived, false);
  return db.select().from(categories).where(where).orderBy(asc(categories.kind), asc(categories.name));
}

export async function listAccounts(db: Db, includeArchived = false): Promise<Account[]> {
  const q = db.select().from(accounts);
  return (includeArchived ? q : q.where(eq(accounts.archived, false))).orderBy(asc(accounts.id));
}

function keywordsOf(c: Category): string[] {
  return [c.name, ...c.keywords.split(",")].map((k) => normalize(k)).filter(Boolean);
}

/** Elige la categoría cuya palabra clave más larga aparece en el texto. */
export function matchCategory(cats: Category[], text: string, kind: "gasto" | "ingreso"): Category | null {
  const t = normalize(text);
  let best: { cat: Category; len: number } | null = null;
  for (const c of cats) {
    if (c.kind !== kind || c.archived) continue;
    for (const k of keywordsOf(c)) {
      if (containsWord(t, k) && (!best || k.length > best.len)) best = { cat: c, len: k.length };
    }
  }
  return best?.cat ?? null;
}

export function fallbackCategory(cats: Category[], kind: "gasto" | "ingreso"): Category | null {
  const name = kind === "gasto" ? "otros gastos" : "otros ingresos";
  return cats.find((c) => c.kind === kind && normalize(c.name) === name) ?? cats.find((c) => c.kind === kind) ?? null;
}

export function findCategoryByName(cats: Category[], name: string, kind?: "gasto" | "ingreso"): Category | null {
  const n = normalize(name);
  return (
    cats.find((c) => (!kind || c.kind === kind) && normalize(c.name) === n) ??
    cats.find((c) => (!kind || c.kind === kind) && keywordsOf(c).includes(n)) ??
    null
  );
}

export function matchAccount(accs: Account[], text: string): Account | null {
  const t = normalize(text);
  let best: { acc: Account; len: number } | null = null;
  for (const a of accs) {
    if (a.archived) continue;
    const names = [a.name, ...a.aliases.split(",")].map(normalize).filter(Boolean);
    for (const n of names) {
      if (containsWord(t, n) && (!best || n.length > best.len)) best = { acc: a, len: n.length };
    }
  }
  return best?.acc ?? null;
}

export async function defaultAccount(db: Db, accs?: Account[]): Promise<Account | null> {
  const list = accs ?? (await listAccounts(db));
  const [row] = await db.select().from(settings).where(eq(settings.key, "default_account_id"));
  const id = row ? Number(row.value) : NaN;
  return list.find((a) => a.id === id) ?? list.find((a) => a.isMercadoPago) ?? list[0] ?? null;
}

export async function createAccount(
  db: Db,
  input: { name: string; kind: Account["kind"]; currency: Account["currency"]; openingBalanceCents: number; aliases: string },
): Promise<Account> {
  const [row] = await db.insert(accounts).values(input).returning();
  return row!;
}

export async function createCategory(
  db: Db,
  input: { name: string; emoji: string; kind: Category["kind"]; keywords: string },
): Promise<Category> {
  const [row] = await db.insert(categories).values(input).returning();
  return row!;
}
