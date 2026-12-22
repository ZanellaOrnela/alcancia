import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "../src/lib/db/schema";
import type { Db } from "../src/lib/db/client";
import { runMigrations } from "../src/lib/db/migrate";
import { ensureDefaults } from "../src/lib/repo/setup";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("Falta DATABASE_URL. Ejemplo: DATABASE_URL=postgresql://... npm run db:migrate");
  process.exit(1);
}
const client = postgres(url, { max: 1, prepare: false, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : "require" });
const db = drizzle(client, { schema }) as unknown as Db;
try {
  const applied = await runMigrations(db);
  await ensureDefaults(db);
  console.log(applied.length ? `Migraciones aplicadas: ${applied.join(", ")}` : "La base ya estaba al día.");
} finally {
  await client.end();
}
