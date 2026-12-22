import { drizzle } from "drizzle-orm/postgres-js";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import postgres from "postgres";
import * as schema from "./schema";
import { getCoreEnv } from "../env";

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

let instance: Db | null = null;
let override: Db | null = null;

/** Conexión única a Postgres. Falla (y la app se cierra) si DATABASE_URL no está. */
export function getDb(): Db {
  if (override) return override;
  if (instance) return instance;
  const { DATABASE_URL } = getCoreEnv();
  const client = postgres(DATABASE_URL, {
    max: 3,
    prepare: false, // compatible con el pooler de Supabase (modo transacción)
    ssl: /localhost|127\.0\.0\.1/.test(DATABASE_URL) ? false : "require",
  });
  instance = drizzle(client, { schema }) as unknown as Db;
  return instance;
}

/** Solo para tests: usa otra base (por ejemplo PGlite en memoria). */
export function setDbForTests(db: Db | null) {
  override = db;
}

export { schema };
