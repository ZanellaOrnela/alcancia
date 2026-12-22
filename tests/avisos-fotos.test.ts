import { createHmac } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { makeTestDb } from "./helpers";
import { setDbForTests, type Db } from "@/lib/db/client";
import { hashPassword } from "@/lib/auth/password";
import { whatsappReceive } from "@/lib/http/webhooks";
import { downloadWhatsAppMedia, extractMessages, isMetaMediaUrl, sendWhatsAppTemplate } from "@/lib/whatsapp/whatsapp";
import { buildAlerts, chatWindowOpen, sendDailyAlerts, setAlertsEnabled } from "@/lib/alerts";
import { whatsappModule, type WhatsAppEnv } from "@/lib/env";
import { createInstallmentPlan, createRecurringRule } from "@/lib/repo/plans";
import { setBudget } from "@/lib/repo/budgets";
import { findCategoryByName, listCategories } from "@/lib/repo/catalog";
import { createTransaction } from "@/lib/repo/transactions";
import { logMessage } from "@/lib/repo/messages";

const ENV: Record<string, string> = {
  DATABASE_URL: "postgres://u:p@localhost:5432/db",
  SESSION_SECRET: "s".repeat(40),
  APP_PASSWORD_HASH: hashPassword("clave-de-prueba"),
  CRON_SECRET: "c".repeat(20),
  WHATSAPP_ACCESS_TOKEN: "token-de-prueba-123",
  WHATSAPP_PHONE_NUMBER_ID: "111222333",
  WHATSAPP_APP_SECRET: "secreto-app-de-prueba",
  WHATSAPP_VERIFY_TOKEN: "verificacion-de-prueba",
  WHATSAPP_ALLOWED_NUMBER: "5493515551234",
};
const saved: Record<string, string | undefined> = {};
const WA: WhatsAppEnv = {
  WHATSAPP_ACCESS_TOKEN: ENV.WHATSAPP_ACCESS_TOKEN!,
  WHATSAPP_PHONE_NUMBER_ID: ENV.WHATSAPP_PHONE_NUMBER_ID!,
  WHATSAPP_APP_SECRET: ENV.WHATSAPP_APP_SECRET!,
  WHATSAPP_VERIFY_TOKEN: ENV.WHATSAPP_VERIFY_TOKEN!,
  WHATSAPP_ALLOWED_NUMBER: ENV.WHATSAPP_ALLOWED_NUMBER!,
  WHATSAPP_GRAPH_VERSION: "v23.0",
  WHATSAPP_TEMPLATE_NAME: "aviso_alcancia",
  WHATSAPP_TEMPLATE_LANG: "es_AR",
};

let db: Db;
beforeAll(() => {
  for (const [k, v] of Object.entries(ENV)) {
    saved[k] = process.env[k];
    process.env[k] = v;
  }
  delete process.env.ANTHROPIC_API_KEY;
});
afterAll(() => {
  for (const k of Object.keys(ENV)) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  setDbForTests(null);
});
beforeEach(async () => {
  db = await makeTestDb();
  setDbForTests(db);
});

const today = "2026-12-22"; // martes

type Sent = { url: string; body: Record<string, unknown> };
function recorder(sent: Sent[], status = 200) {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    sent.push({ url: String(input), body: JSON.parse(String(init?.body ?? "{}")) });
    return new Response("{}", { status });
  }) as typeof fetch;
}

describe("fotos por WhatsApp", () => {
  const imagePayload = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [
      {
        changes: [
          {
            value: {
              metadata: { phone_number_id: "111222333" },
              messages: [{ from: "5493515551234", id: "wamid.foto", type: "image", image: { id: "998877", mime_type: "image/jpeg", caption: "con mp" } }],
            },
          },
        ],
      },
    ],
  });

  it("lee la foto y el comentario del mensaje", () => {
    const [m] = extractMessages(JSON.parse(imagePayload));
    expect(m).toMatchObject({ type: "image", text: null, image: { mediaId: "998877", mimeType: "image/jpeg", caption: "con mp" } });
  });

  it("solo baja archivos de los servidores de Meta", async () => {
    expect(isMetaMediaUrl("https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1")).toBe(true);
    expect(isMetaMediaUrl("https://evil.example.com/fbsbx.com")).toBe(false);
    expect(isMetaMediaUrl("http://lookaside.fbsbx.com/x")).toBe(false);
    const calls: string[] = [];
    const f = (async (input: string | URL | Request) => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith("/998877")) return new Response(JSON.stringify({ url: "https://attacker.example.com/x", mime_type: "image/jpeg" }));
      return new Response("img");
    }) as typeof fetch;
    expect(await downloadWhatsAppMedia(WA, "998877", f)).toBeNull();
    expect(calls).toHaveLength(1);
  });

  it("baja la imagen en dos pasos", async () => {
    const f = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/998877")) return new Response(JSON.stringify({ url: "https://lookaside.fbsbx.com/whatsapp/x", mime_type: "image/jpeg", file_size: 3 }));
      return new Response(new Uint8Array([1, 2, 3]));
    }) as typeof fetch;
    const media = await downloadWhatsAppMedia(WA, "998877", f);
    expect(media?.mimeType).toBe("image/jpeg");
    expect(media?.data.length).toBe(3);
    expect(await downloadWhatsAppMedia(WA, "../../me", f)).toBeNull();
  });

  it("sin IA configurada, contesta que hace falta activarla", async () => {
    const sent: Sent[] = [];
    const sig = "sha256=" + createHmac("sha256", ENV.WHATSAPP_APP_SECRET!).update(imagePayload).digest("hex");
    const { work } = await whatsappReceive(new Request("https://x", { method: "POST", body: imagePayload, headers: { "x-hub-signature-256": sig } }), recorder(sent));
    await work!();
    const reply = sent.find((s) => s.url.endsWith("/messages"))!;
    expect(JSON.stringify(reply.body)).toContain("ANTHROPIC_API_KEY");
  });
});

describe("avisos por WhatsApp", () => {
  it("las variables de la plantilla se aceptan en el env", () => {
    const mod = whatsappModule({ ...ENV, WHATSAPP_TEMPLATE_NAME: "aviso_alcancia" });
    expect(mod.status).toBe("on");
    if (mod.status === "on") expect(mod.env.WHATSAPP_TEMPLATE_LANG).toBe("es_AR");
    expect(whatsappModule({ ...ENV, WHATSAPP_TEMPLATE_NAME: "Aviso Alcancía" }).status).toBe("error");
  });

  it("arma los avisos de vencimientos y topes", async () => {
    await createInstallmentPlan(db, { description: "Heladera", totalCents: 30_000_000, installmentsCount: 3, firstDueOn: "2026-12-23" });
    await createRecurringRule(db, { description: "Netflix", kind: "gasto", amountCents: 950_000, frequency: "mensual", startOn: "2026-12-23" });
    const cats = await listCategories(db);
    const comida = findCategoryByName(cats, "Comida y salidas")!;
    await setBudget(db, comida.id, 1_000_000);
    await createTransaction(db, { kind: "gasto", amountCents: 900_000, occurredOn: today, description: "Cena", categoryId: comida.id });
    const alerts = await buildAlerts(db, today);
    const text = alerts.map((a) => a.text).join(" | ");
    expect(text).toContain("Mañana vence: Heladera (cuota 1/3) $ 100.000, Netflix $ 9.500");
    expect(text).toContain("90% del tope de Comida y salidas");
    expect(text).not.toContain("gastaste"); // el resumen semanal es solo los lunes
    expect((await buildAlerts(db, "2026-12-21")).some((a) => a.key.startsWith("aviso:semana"))).toBe(true);
  });

  it("vienen apagados, y prendidos mandan una plantilla una sola vez", async () => {
    await createRecurringRule(db, { description: "Netflix", kind: "gasto", amountCents: 950_000, frequency: "mensual", startOn: "2026-12-23" });
    const sent: Sent[] = [];
    expect(await sendDailyAlerts(db, WA, today, recorder(sent))).toBe("apagado");
    await setAlertsEnabled(db, true);
    expect(await sendDailyAlerts(db, WA, today, recorder(sent))).toEqual({ enviados: 1 });
    expect(sent).toHaveLength(1);
    const body = sent[0]!.body as { type: string; template: { name: string; components: { parameters: { text: string }[] }[] } };
    expect(body.type).toBe("template");
    expect(body.template.name).toBe("aviso_alcancia");
    expect(body.template.components[0]!.parameters[0]!.text).not.toMatch(/\n/);
    expect(await sendDailyAlerts(db, WA, today, recorder(sent))).toEqual({ enviados: 0 });
    expect(sent).toHaveLength(1);
  });

  it("si escribiste hace poco, va como mensaje común (no hace falta plantilla)", async () => {
    await createRecurringRule(db, { description: "Gym", kind: "gasto", amountCents: 3_500_000, frequency: "mensual", startOn: "2026-12-23" });
    await setAlertsEnabled(db, true);
    await logMessage(db, "whatsapp", "in", "hola");
    expect(await chatWindowOpen(db)).toBe(true);
    const sent: Sent[] = [];
    await sendDailyAlerts(db, { ...WA, WHATSAPP_TEMPLATE_NAME: undefined }, today, recorder(sent));
    expect((sent[0]!.body as { type: string }).type).toBe("text");
  });

  it("sin plantilla y sin charla abierta, no manda nada; si falla, reintenta mañana", async () => {
    await createRecurringRule(db, { description: "Gym", kind: "gasto", amountCents: 3_500_000, frequency: "mensual", startOn: "2026-12-23" });
    await setAlertsEnabled(db, true);
    const sent: Sent[] = [];
    expect(await sendDailyAlerts(db, { ...WA, WHATSAPP_TEMPLATE_NAME: undefined }, today, recorder(sent))).toBe("sin plantilla");
    expect(sent).toHaveLength(0);
    expect(await sendDailyAlerts(db, WA, today, recorder(sent, 500))).toBe("error");
    expect(await sendDailyAlerts(db, WA, today, recorder(sent))).toEqual({ enviados: 1 });
  });

  it("la plantilla limpia saltos de línea", async () => {
    const sent: Sent[] = [];
    await sendWhatsAppTemplate(WA, "549351", "aviso_alcancia", "es_AR", "uno\ndos\t\ttres", recorder(sent));
    const body = sent[0]!.body as { template: { components: { parameters: { text: string }[] }[] } };
    expect(body.template.components[0]!.parameters[0]!.text).toBe("uno dos tres");
  });
});
