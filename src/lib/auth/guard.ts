import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getCoreEnv } from "../env";
import { SESSION_COOKIE, verifySessionToken } from "./session";

/** Para páginas y server actions: sin sesión válida, a /login. Sin configuración, error (la app no abre). */
export async function requireSession(): Promise<void> {
  if (!(await hasSession())) redirect("/login");
}

export async function hasSession(): Promise<boolean> {
  const env = getCoreEnv();
  const store = await cookies();
  return verifySessionToken(store.get(SESSION_COOKIE)?.value, env);
}
