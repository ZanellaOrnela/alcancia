import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { configReport, EnvError, getCoreEnv, whatsappModule } from "@/lib/env";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { createSessionToken, verifySessionToken } from "@/lib/auth/session";
import { isLoginBlocked, recordLoginAttempt } from "@/lib/auth/attempts";
import { verifyMetaSignature, sameNumber, extractMessages } from "@/lib/whatsapp/whatsapp";
import { verifyMercadoPagoSignature } from "@/lib/mercadopago/mercadopago";
import { takeAiQuota, aiIntentToIntent, makeAiParser } from "@/lib/ai/claude";
import { makeTestDb } from "./helpers";

const PASSWORD_HASH = hashPassword("clave-de-prueba");
const core = {
  DATABASE_URL: "postgres://u:p@localhost:5432/db",
  SESSION_SECRET: "s".repeat(40),
  APP_PASSWORD_HASH: PASSWORD_HASH,
  CRON_SECRET: "c".repeat(20),
};

describe("configuración: cierre total", () => {
  it("falla si falta algo obligatorio", () => {
    expect(() => getCoreEnv({})).toThrow(EnvError);
    expect(() => getCoreEnv({ ...core, SESSION_SECRET: "corto" })).toThrow(/SESSION_SECRET/);
    expect(() => getCoreEnv({ ...core, APP_PASSWORD_HASH: "texto-plano" })).toThrow(/APP_PASSWORD_HASH/);
    expect(getCoreEnv(core).APP_TIMEZONE).toBe("America/Argentina/Cordoba");
  });
  it("los módulos opcionales son todo o nada", () => {
    expect(whatsappModule({}).status).toBe("off");
    expect(whatsappModule({ WHATSAPP_ACCESS_TOKEN: "x".repeat(20) }).status).toBe("error");
    const on = whatsappModule({
      WHATSAPP_ACCESS_TOKEN: "x".repeat(20),
      WHATSAPP_PHONE_NUMBER_ID: "123456",
      WHATSAPP_APP_SECRET: "a".repeat(32),
      WHATSAPP_VERIFY_TOKEN: "v".repeat(20),
      WHATSAPP_ALLOWED_NUMBER: "+54 9 351 555-1234",
    });
    expect(on).toMatchObject({ status: "on", env: { WHATSAPP_ALLOWED_NUMBER: "5493515551234" } });
  });
  it("el reporte no muestra valores", () => {
    const r = JSON.stringify(configReport({ ...core, MP_ACCESS_TOKEN: "APP_USR-secreto-muy-secreto" }));
    expect(r).not.toContain("secreto");
    expect(r).not.toContain("clave");
  });
});

describe("contraseña y sesión", () => {
  it("verifica la contraseña correcta y rechaza otras", () => {
    expect(verifyPassword("clave-de-prueba", PASSWORD_HASH)).toBe(true);
    expect(verifyPassword("otra-cosa-123", PASSWORD_HASH)).toBe(false);
    expect(verifyPassword("clave-de-prueba", "basura")).toBe(false);
    expect(() => hashPassword("corta")).toThrow();
  });
  it("la sesión vale solo con el mismo secreto y la misma contraseña", async () => {
    const token = await createSessionToken(core);
    expect(await verifySessionToken(token, core)).toBe(true);
    expect(await verifySessionToken(token, { ...core, SESSION_SECRET: "z".repeat(40) })).toBe(false);
    expect(await verifySessionToken(token, { ...core, APP_PASSWORD_HASH: hashPassword("nueva-clave-123") })).toBe(false);
    expect(await verifySessionToken(undefined, core)).toBe(false);
    expect(await verifySessionToken("abc.def.ghi", core)).toBe(false);
  });
  it("la sesión vence", async () => {
    const old = await createSessionToken(core, new Date(Date.now() - 31 * 86400_000));
    expect(await verifySessionToken(old, core)).toBe(false);
  });
  it("bloquea el login después de 5 intentos fallidos", async () => {
    const db = await makeTestDb();
    for (let i = 0; i < 4; i++) await recordLoginAttempt(db, false);
    expect(await isLoginBlocked(db)).toBe(false);
    await recordLoginAttempt(db, false);
    expect(await isLoginBlocked(db)).toBe(true);
    expect(await isLoginBlocked(db, new Date(Date.now() + 16 * 60_000))).toBe(false);
  });
});

describe("firmas de webhooks", () => {
  it("WhatsApp: HMAC del cuerpo crudo", () => {
    const body = '{"hola":"mundo"}';
    const sig = "sha256=" + createHmac("sha256", "secreto-app").update(body).digest("hex");
    expect(verifyMetaSignature(body, sig, "secreto-app")).toBe(true);
    expect(verifyMetaSignature(body + " ", sig, "secreto-app")).toBe(false);
    expect(verifyMetaSignature(body, sig, "otro")).toBe(false);
    expect(verifyMetaSignature(body, null, "secreto-app")).toBe(false);
    expect(verifyMetaSignature(body, "sha256=zz", "secreto-app")).toBe(false);
  });
  it("Mercado Pago: manifest id/request-id/ts", () => {
    const now = 1_766_400_000_000;
    const ts = String(now);
    const manifest = `id:123456;request-id:req-1;ts:${ts};`;
    const v1 = createHmac("sha256", "secreto-mp").update(manifest).digest("hex");
    const base = { signatureHeader: `ts=${ts},v1=${v1}`, requestId: "req-1", dataId: "123456", secret: "secreto-mp", nowMs: now };
    expect(verifyMercadoPagoSignature(base)).toBe(true);
    expect(verifyMercadoPagoSignature({ ...base, dataId: "999" })).toBe(false);
    expect(verifyMercadoPagoSignature({ ...base, secret: "otro" })).toBe(false);
    expect(verifyMercadoPagoSignature({ ...base, signatureHeader: null })).toBe(false);
    expect(verifyMercadoPagoSignature({ ...base, nowMs: now + 3600_000 })).toBe(false); // reenvío viejo
  });
  it("Mercado Pago: ids alfanuméricos en minúscula", () => {
    const ts = "1766400000";
    const v1 = createHmac("sha256", "s").update(`id:abc123;ts:${ts};`).digest("hex");
    expect(verifyMercadoPagoSignature({ signatureHeader: ` ts=${ts}, v1=${v1}`, requestId: null, dataId: "ABC123", secret: "s", nowMs: 1766400000_000 })).toBe(true);
  });
});

describe("WhatsApp: payload y números", () => {
  it("compara números argentinos con y sin 9", () => {
    expect(sameNumber("5493515551234", "543515551234")).toBe(true);
    expect(sameNumber("5493515551234", "5493515559999")).toBe(false);
  });
  it("ignora payloads raros", () => {
    expect(extractMessages({ object: "page", entry: [] })).toEqual([]);
    expect(extractMessages("hola")).toEqual([]);
  });
});

describe("IA: tope diario", () => {
  it("cuenta y corta en el límite", async () => {
    const db = await makeTestDb();
    expect(await takeAiQuota(db, "2026-12-22", 2)).toBe(true);
    expect(await takeAiQuota(db, "2026-12-22", 2)).toBe(true);
    expect(await takeAiQuota(db, "2026-12-22", 2)).toBe(false);
    expect(await takeAiQuota(db, "2026-12-23", 2)).toBe(true);
    expect(await takeAiQuota(db, "2026-12-23", 0)).toBe(false);
  });
  it("sin clave no hay IA", async () => {
    const db = await makeTestDb();
    expect(makeAiParser(db, undefined, {})).toBeNull();
  });
  it("no llama a Claude cuando no hay cupo", async () => {
    const db = await makeTestDb();
    let calls = 0;
    const parser = makeAiParser(db, async () => { calls++; return null; }, { ANTHROPIC_API_KEY: "sk-ant-xxxxxxxxxx", AI_DAILY_LIMIT: "1" })!;
    await parser("algo", "2026-12-22");
    const second = await parser("algo", "2026-12-22");
    expect(calls).toBe(1);
    expect(second.limited).toBe(true);
  });
  it("valida lo que devuelve la IA", () => {
    const base = { kind: "gasto" as const, currency: "ARS" as const, description: "pelo", date: "", installments: 0, amount_is_per_installment: false, frequency: "ninguna" as const, query: "ninguna" as const };
    expect(aiIntentToIntent({ ...base, type: "movimiento", amount_pesos: 7000 }, "x", "2026-12-22")).toMatchObject({ amountCents: 700000 });
    expect(aiIntentToIntent({ ...base, type: "movimiento", amount_pesos: -5 }, "x", "2026-12-22")).toBeNull();
    expect(aiIntentToIntent({ ...base, type: "movimiento", amount_pesos: 10, date: "2030-01-01" }, "x", "2026-12-22")).toMatchObject({ date: null });
  });
});
