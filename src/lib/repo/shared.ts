import { and, asc, desc, eq, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { people, sharedItems, type Person, type SharedItem } from "../db/schema";
import { isValidDate } from "../dates";
import { splitEvenly, type Currency } from "../money";
import { containsWord, normalize } from "../text";

/**
 * Gastos compartidos. Cada renglón de shared_items mueve lo que una persona te
 * debe: positivo si te debe (pagaste vos), negativo si le debés o si te pagó.
 * El saldo con cada persona es la suma de sus renglones.
 */

export async function listPeople(db: Db, includeArchived = false): Promise<Person[]> {
  const q = db.select().from(people);
  return (includeArchived ? q : q.where(eq(people.archived, false))).orderBy(asc(people.name));
}

export async function createPerson(db: Db, input: { name: string; aliases?: string; sharesByDefault?: boolean }): Promise<Person> {
  const name = input.name.trim().slice(0, 60);
  if (!name) throw new Error("Poné un nombre");
  const [row] = await db
    .insert(people)
    .values({ name, aliases: (input.aliases ?? "").slice(0, 200), sharesByDefault: input.sharesByDefault ?? true })
    .onConflictDoNothing()
    .returning();
  if (!row) throw new Error(`Ya tenés a ${name}`);
  return row;
}

export async function setPersonDefault(db: Db, id: number, sharesByDefault: boolean): Promise<void> {
  await db.update(people).set({ sharesByDefault }).where(eq(people.id, id));
}

export async function archivePerson(db: Db, id: number): Promise<void> {
  await db.update(people).set({ archived: true }).where(eq(people.id, id));
}

function namesOf(p: Person): string[] {
  return [p.name, ...p.aliases.split(",")].map(normalize).filter(Boolean);
}

/** Personas cuyo nombre o apodo aparece en el texto. */
export function mentionedPeople(list: Person[], text: string): Person[] {
  const t = normalize(text);
  return list.filter((p) => !p.archived && namesOf(p).some((n) => containsWord(t, n)));
}

export function findPerson(list: Person[], text: string): Person | null {
  const n = normalize(text);
  return list.find((p) => !p.archived && namesOf(p).includes(n)) ?? mentionedPeople(list, text)[0] ?? null;
}

/** Con quién se divide: los nombrados en el texto, o si no nombró a nadie, los "de siempre". */
export function participantsFor(list: Person[], text: string): Person[] {
  const named = mentionedPeople(list, text);
  if (named.length) return named;
  return list.filter((p) => !p.archived && p.sharesByDefault);
}

/**
 * Pagaste vos: cada participante te debe su parte. Se divide en partes iguales
 * entre vos y ellos; si sobran centavos, te los quedás vos.
 */
export async function shareMyExpense(
  db: Db,
  input: { transactionId: number | null; totalCents: number; currency?: Currency; description: string; occurredOn: string; participants: Person[] },
): Promise<{ myShareCents: number; eachCents: number[] }> {
  if (input.participants.length === 0) throw new Error("No hay con quién dividir");
  if (!isValidDate(input.occurredOn)) throw new Error("Fecha inválida");
  const parts = splitEvenly(input.totalCents, input.participants.length + 1);
  const [mine, ...theirs] = parts as [number, ...number[]];
  await db.insert(sharedItems).values(
    input.participants.map((p, i) => ({
      personId: p.id,
      amountCents: theirs[i]!,
      currency: input.currency ?? "ARS",
      description: input.description.slice(0, 200),
      occurredOn: input.occurredOn,
      transactionId: input.transactionId,
    })),
  );
  return { myShareCents: mine, eachCents: theirs };
}

/**
 * Pagó otra persona algo compartido: le debés tu parte. `sharedCount` es entre
 * cuántos se divide en total (vos incluida).
 */
export async function shareTheirExpense(
  db: Db,
  input: { payer: Person; totalCents: number; sharedCount: number; currency?: Currency; description: string; occurredOn: string },
): Promise<number> {
  const count = Math.max(2, input.sharedCount);
  const parts = splitEvenly(input.totalCents, count);
  // Si sobran centavos, los pone quien pagó: tu parte es la más chica.
  const mine = parts[parts.length - 1]!;
  await db.insert(sharedItems).values({
    personId: input.payer.id,
    amountCents: -mine,
    currency: input.currency ?? "ARS",
    description: input.description.slice(0, 200),
    occurredOn: input.occurredOn,
  });
  return mine;
}

/** Un pago entre ustedes. direction "in": te pagó; "out": le pagaste. */
export async function recordSettlement(
  db: Db,
  input: { person: Person; amountCents: number; direction: "in" | "out"; currency?: Currency; occurredOn: string; transactionId?: number | null },
): Promise<SharedItem> {
  if (input.amountCents <= 0) throw new Error("El monto tiene que ser mayor a cero");
  const [row] = await db
    .insert(sharedItems)
    .values({
      personId: input.person.id,
      amountCents: input.direction === "in" ? -input.amountCents : input.amountCents,
      currency: input.currency ?? "ARS",
      description: input.direction === "in" ? `${input.person.name} te pagó` : `Le pagaste a ${input.person.name}`,
      occurredOn: input.occurredOn,
      transactionId: input.transactionId ?? null,
    })
    .returning();
  return row!;
}

export type PersonBalance = { person: Person; balanceCents: number; lastOn: string | null };

/** Saldo en pesos con cada persona: positivo = te debe, negativo = le debés. */
export async function sharedBalances(db: Db, currency: Currency = "ARS"): Promise<PersonBalance[]> {
  const list = await listPeople(db);
  const sums = await db
    .select({
      personId: sharedItems.personId,
      total: sql<number>`coalesce(sum(${sharedItems.amountCents}), 0)::bigint`,
      lastOn: sql<string | null>`max(${sharedItems.occurredOn})::text`,
    })
    .from(sharedItems)
    .where(eq(sharedItems.currency, currency))
    .groupBy(sharedItems.personId);
  return list.map((person) => {
    const s = sums.find((x) => x.personId === person.id);
    return { person, balanceCents: Number(s?.total ?? 0), lastOn: s?.lastOn ?? null };
  });
}

export async function sharedHistory(db: Db, personId?: number, limit = 30): Promise<(SharedItem & { personName: string })[]> {
  const result = await db
    .select({ item: sharedItems, personName: people.name })
    .from(sharedItems)
    .innerJoin(people, eq(people.id, sharedItems.personId))
    .where(personId ? and(eq(sharedItems.personId, personId)) : undefined)
    .orderBy(desc(sharedItems.occurredOn), desc(sharedItems.id))
    .limit(limit);
  return result.map((r) => ({ ...r.item, personName: r.personName }));
}

export async function deleteSharedItem(db: Db, id: number): Promise<void> {
  await db.delete(sharedItems).where(eq(sharedItems.id, id));
}
