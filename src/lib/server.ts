import "server-only";
import { getDb } from "./db/client";
import { todayIn } from "./dates";
import { getCoreEnv } from "./env";
import { ensureDefaults } from "./repo/setup";

let defaultsChecked = false;

/** Base de datos + "hoy" en la zona horaria de la app. Crea categorías y cuentas la primera vez. */
export async function appContext() {
  const env = getCoreEnv();
  const db = getDb();
  if (!defaultsChecked) {
    await ensureDefaults(db);
    defaultsChecked = true;
  }
  return { db, env, today: todayIn(env.APP_TIMEZONE) };
}
