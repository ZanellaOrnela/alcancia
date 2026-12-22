import { createHash } from "node:crypto";
import { jwtVerify, SignJWT } from "jose";
import type { CoreEnv } from "../env";

export const SESSION_COOKIE = "alcancia_session";
export const SESSION_DAYS = 30;

type SessionEnv = Pick<CoreEnv, "SESSION_SECRET" | "APP_PASSWORD_HASH">;

/** Huella del hash de la contraseña: si cambiás la contraseña, se cierran todas las sesiones. */
function passwordFingerprint(env: SessionEnv): string {
  return createHash("sha256").update(env.APP_PASSWORD_HASH).digest("hex").slice(0, 16);
}

function key(env: SessionEnv) {
  return new TextEncoder().encode(env.SESSION_SECRET);
}

export async function createSessionToken(env: SessionEnv, now = new Date()): Promise<string> {
  const iat = Math.floor(now.getTime() / 1000);
  return new SignJWT({ pf: passwordFingerprint(env) })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject("owner")
    .setAudience("alcancia")
    .setIssuedAt(iat)
    .setExpirationTime(iat + SESSION_DAYS * 86400)
    .sign(key(env));
}

export async function verifySessionToken(token: string | undefined, env: SessionEnv): Promise<boolean> {
  if (!token) return false;
  try {
    const { payload } = await jwtVerify(token, key(env), { algorithms: ["HS256"], audience: "alcancia", subject: "owner" });
    return payload.pf === passwordFingerprint(env);
  } catch {
    return false;
  }
}
