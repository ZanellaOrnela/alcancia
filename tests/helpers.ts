import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "@/lib/db/schema";
import type { Db } from "@/lib/db/client";
import { runMigrations } from "@/lib/db/migrate";
import { ensureDefaults } from "@/lib/repo/setup";

export async function makeTestDb(opts: { defaults?: boolean } = {}): Promise<Db> {
  const client = new PGlite();
  const db = drizzle(client, { schema }) as unknown as Db;
  await runMigrations(db);
  if (opts.defaults !== false) await ensureDefaults(db);
  return db;
}

export const TEST_ENV = {
  DATABASE_URL: "postgres://user:pass@localhost:5432/alcancia",
  SESSION_SECRET: "x".repeat(40),
  // contraseña: "clave-de-prueba"
  APP_PASSWORD_HASH: "",
  CRON_SECRET: "cron-secret-de-prueba-123",
};
