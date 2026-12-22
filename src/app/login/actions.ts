"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { ActionState } from "@/components/forms";
import { isLoginBlocked, recordLoginAttempt } from "@/lib/auth/attempts";
import { verifyPassword } from "@/lib/auth/password";
import { createSessionToken, SESSION_COOKIE, SESSION_DAYS } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { getCoreEnv } from "@/lib/env";

export async function login(_: ActionState, data: FormData): Promise<ActionState> {
  const env = getCoreEnv();
  const db = getDb();
  if (await isLoginBlocked(db)) return { ok: false, message: "Demasiados intentos. Esperá 15 minutos." };
  const password = String(data.get("password") ?? "").slice(0, 200);
  const valid = password.length > 0 && verifyPassword(password, env.APP_PASSWORD_HASH);
  await recordLoginAttempt(db, valid);
  if (!valid) return { ok: false, message: "Contraseña incorrecta." };
  const store = await cookies();
  store.set(SESSION_COOKIE, await createSessionToken(env), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_DAYS * 86400,
  });
  redirect("/");
}

export async function logout(): Promise<void> {
  const store = await cookies();
  store.delete(SESSION_COOKIE);
  redirect("/login");
}
