import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "../src/lib/db/schema";
import type { Db } from "../src/lib/db/client";
import { runMigrations } from "../src/lib/db/migrate";
import { ensureDefaults } from "../src/lib/repo/setup";
import { seedDemo } from "../src/lib/repo/demo";
import { todayIn } from "../src/lib/dates";

// Carga datos de EJEMPLO (inventados) para ver la app con contenido. No usar con tus datos reales.
const url = process.env.DATABASE_URL;
if (!url) {
  console.error("Falta DATABASE_URL");
  process.exit(1);
}
const client = postgres(url, { max: 1, prepare: false, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : "require" });
const db = drizzle(client, { schema }) as unknown as Db;
try {
  await runMigrations(db);
  await ensureDefaults(db);
  const n = await seedDemo(db, todayIn(process.env.APP_TIMEZONE ?? "America/Argentina/Cordoba"));
  console.log(`Listo: ${n} movimientos de ejemplo.`);
} finally {
  await client.end();
}
