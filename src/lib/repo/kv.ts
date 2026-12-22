import { eq, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { processedEvents, settings } from "../db/schema";

export async function getSetting(db: Db, key: string): Promise<string | null> {
  const [row] = await db.select().from(settings).where(eq(settings.key, key));
  return row?.value ?? null;
}

export async function setSetting(db: Db, key: string, value: string): Promise<void> {
  await db
    .insert(settings)
    .values({ key, value })
    .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: sql`now()` } });
}

/** Devuelve true la primera vez que ve un evento y false si ya lo procesó. */
export async function claimEvent(db: Db, id: string): Promise<boolean> {
  const inserted = await db.insert(processedEvents).values({ id }).onConflictDoNothing().returning({ id: processedEvents.id });
  return inserted.length > 0;
}
