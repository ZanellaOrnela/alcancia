import { and, eq, gte, lt, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { loginAttempts } from "../db/schema";

export const MAX_FAILED = 5;
export const WINDOW_MINUTES = 15;

/** Después de 5 intentos fallidos en 15 minutos, el login queda bloqueado un rato. */
export async function isLoginBlocked(db: Db, now = new Date()): Promise<boolean> {
  const since = new Date(now.getTime() - WINDOW_MINUTES * 60_000);
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(loginAttempts)
    .where(and(eq(loginAttempts.succeeded, false), gte(loginAttempts.createdAt, since)));
  return Number(r?.n ?? 0) >= MAX_FAILED;
}

export async function recordLoginAttempt(db: Db, succeeded: boolean, now = new Date()): Promise<void> {
  await db.insert(loginAttempts).values({ succeeded, createdAt: now });
  const weekAgo = new Date(now.getTime() - 7 * 86400_000);
  await db.delete(loginAttempts).where(lt(loginAttempts.createdAt, weekAgo));
}
