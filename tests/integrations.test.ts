import { createHmac } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { makeTestDb } from "./helpers";
import { setDbForTests, type Db } from "@/lib/db/client";
import { hashPassword } from "@/lib/auth/password";
import { dailyCron, mercadoPagoReceive, whatsappReceive, whatsappVerify } from "@/lib/http/webhooks";
import { importPayment, syncMercadoPago, type MpPayment } from "@/lib/mercadopago/mercadopago";
import { extractRows, importCsv, parseCsv, parseSignedAmount } from "@/lib/mercadopago/csv";
import { listTransactions } from "@/lib/repo/transactions";
import { createRecurringRule, listPlans } from "@/lib/repo/plans";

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
  MP_ACCESS_TOKEN: "TEST-123-abc",
  MP_WEBHOOK_SECRET: "secreto-webhook-mp",
};
const saved: Record<string, string | undefined> = {};

let db: Db;
beforeAll(() => {
  for (const [k, v] of Object.entries(ENV)) {
    saved[k] = process.env[k];
    process.env[k] = v;
  }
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

function waPayload(from: string, text: string, id = "wamid.1") {
  return JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "111222333" }, messages: [{ from, id, type: "text", text: { body: text } }] } }] }],
  });
}
function signed(body: string) {
  return "sha256=" + createHmac("sha256", ENV.WHATSAPP_APP_SECRET!).update(body).digest("hex");
}
function fakeFetch(routes: Record<string, unknown>, sent: unknown[] = []) {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith("https://graph.facebook.com/")) {
      sent.push(JSON.parse(String(init?.body)));
      return new Response("{}", { status: 200 });
    }
    for (const [prefix, body] of Object.entries(routes)) {
      if (url.includes(prefix)) return new Response(JSON.stringify(typeof body === "function" ? (body as (u: string) => unknown)(url) : body), { status: 200 });
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
}

describe("webhook de WhatsApp", () => {
  it("verificación de Meta", () => {
    const ok = whatsappVerify(new URL("https://x/api?hub.mode=subscribe&hub.verify_token=verificacion-de-prueba&hub.challenge=12345"));
    expect(ok.status).toBe(200);
    const bad = whatsappVerify(new URL("https://x/api?hub.mode=subscribe&hub.verify_token=otro&hub.challenge=12345"));
    expect(bad.status).toBe(403);
  });

  it("rechaza sin firma", async () => {
    const body = waPayload("5493515551234", "café 2500");
    const { response, work } = await whatsappReceive(new Request("https://x", { method: "POST", body }));
    expect(response.status).toBe(401);
    expect(work).toBeUndefined();
  });

  it("procesa un gasto de tu número, responde, y no duplica si Meta reintenta", async () => {
    const body = waPayload("5493515551234", "café 2500");
    const sent: { to: string; text: { body: string } }[] = [];
    const req = () => new Request("https://x", { method: "POST", body, headers: { "x-hub-signature-256": signed(body) } });
    const first = await whatsappReceive(req(), fakeFetch({}, sent));
    expect(first.response.status).toBe(200);
    await first.work!();
    const again = await whatsappReceive(req(), fakeFetch({}, sent));
    await again.work!();
    expect(await listTransactions(db)).toHaveLength(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe("5493515551234");
    expect(sent[0]!.text.body).toContain("$ 2.500");
  });

  it("ignora mensajes de otros números", async () => {
    const body = waPayload("5491100000000", "gasté 99999 en algo");
    const sent: unknown[] = [];
    const { work } = await whatsappReceive(new Request("https://x", { method: "POST", body, headers: { "x-hub-signature-256": signed(body) } }), fakeFetch({}, sent));
    await work!();
    expect(await listTransactions(db)).toHaveLength(0);
    expect(sent).toHaveLength(0);
  });
});

describe("Mercado Pago", () => {
  const me = "777";
  const payment = (over: Partial<MpPayment> = {}): MpPayment => ({
    id: "1001",
    status: "approved",
    date_created: "2026-12-20T15:00:00.000-03:00",
    date_approved: "2026-12-20T15:00:05.000-03:00",
    transaction_amount: 4500,
    currency_id: "ARS",
    description: "Uber viaje",
    operation_type: "regular_payment",
    payment_type_id: "account_money",
    installments: 1,
    collector_id: "999",
    payer: { id: me },
    transaction_details: null,
    ...over,
  });

  it("importa un pago tuyo como gasto, con categoría", async () => {
    expect(await importPayment(db, payment(), me, "America/Argentina/Cordoba")).toBe("creado");
    expect(await importPayment(db, payment(), me, "America/Argentina/Cordoba")).toBe("repetido");
    const [tx] = await listTransactions(db);
    expect(tx).toMatchObject({ kind: "gasto", amountCents: 450000, occurredOn: "2026-12-20", categoryName: "Transporte", accountName: "Mercado Pago", externalId: "mp:1001" });
  });

  it("un cobro es ingreso, y lo no aprobado o ajeno se ignora", async () => {
    expect(await importPayment(db, payment({ id: "2", collector_id: me, payer: { id: "5" }, description: "Freelance web" }), me, "America/Argentina/Cordoba")).toBe("creado");
    expect(await importPayment(db, payment({ id: "3", status: "pending" }), me, "America/Argentina/Cordoba")).toBe("ignorado");
    expect(await importPayment(db, payment({ id: "4", payer: { id: "8" } }), me, "America/Argentina/Cordoba")).toBe("ignorado");
    const txs = await listTransactions(db);
    expect(txs).toHaveLength(1);
    expect(txs[0]).toMatchObject({ kind: "ingreso", categoryName: "Freelance" });
  });

  it("un pago en cuotas arma el plan", async () => {
    await importPayment(db, payment({ id: "50", transaction_amount: 60000, installments: 3, description: "Auriculares" }), me, "America/Argentina/Cordoba");
    const plans = await listPlans(db, "2026-12-22");
    expect(plans[0]).toMatchObject({ installmentsCount: 3, provider: "Mercado Pago", totalCents: 6_000_000 });
    expect(await listTransactions(db)).toHaveLength(3);
  });

  it("sincroniza pagos enviados y recibidos sin duplicar", async () => {
    const f = fakeFetch({
      "/users/me": { id: 777 },
      "/v1/payments/search": (url: string) =>
        url.includes("payer.id=777")
          ? { results: [payment({ id: "10" }), payment({ id: "11", transaction_amount: 1200, description: "Netflix" })] }
          : { results: [payment({ id: "12", collector_id: "777", payer: { id: "1" }, description: "Sueldo" })] },
    });
    const env = { MP_ACCESS_TOKEN: "TEST-1", MP_WEBHOOK_SECRET: "x".repeat(20) };
    const r1 = await syncMercadoPago(db, env, { tz: "America/Argentina/Cordoba" }, f);
    expect(r1).toEqual({ creados: 3, repetidos: 0, ignorados: 0 });
    const r2 = await syncMercadoPago(db, env, { tz: "America/Argentina/Cordoba" }, f);
    expect(r2.creados).toBe(0);
    expect(await listTransactions(db)).toHaveLength(3);
  });

  it("webhook: firma válida importa el pago", async () => {
    const ts = String(Date.now());
    const v1 = createHmac("sha256", ENV.MP_WEBHOOK_SECRET!).update(`id:1001;request-id:r1;ts:${ts};`).digest("hex");
    const req = new Request("https://x/api/mercadopago/webhook?data.id=1001&type=payment", {
      method: "POST",
      body: JSON.stringify({ type: "payment", data: { id: "1001" } }),
      headers: { "x-signature": `ts=${ts},v1=${v1}`, "x-request-id": "r1" },
    });
    const { response, work } = await mercadoPagoReceive(req, fakeFetch({ "/users/me": { id: 777 }, "/v1/payments/1001": payment() }));
    expect(response.status).toBe(200);
    await work!();
    expect(await listTransactions(db)).toHaveLength(1);
  });

  it("webhook: firma inválida se rechaza", async () => {
    const req = new Request("https://x/api/mercadopago/webhook?data.id=1001&type=payment", {
      method: "POST",
      body: "{}",
      headers: { "x-signature": `ts=${Date.now()},v1=abcd`, "x-request-id": "r1" },
    });
    const { response, work } = await mercadoPagoReceive(req);
    expect(response.status).toBe(401);
    expect(work).toBeUndefined();
  });
});

describe("CSV", () => {
  it("lee comillas, ; y montos argentinos", () => {
    expect(parseCsv('a;b\n"x;y";"1.234,50"\n')).toEqual([["a", "b"], ["x;y", "1.234,50"]]);
    expect(parseSignedAmount("-1.234,56")).toBe(-123456);
    expect(parseSignedAmount("1500.5")).toBe(150050);
    expect(parseSignedAmount("(200)")).toBe(-20000);
  });
  it("reconoce el reporte de liquidaciones (créditos y débitos)", () => {
    const csv = "DATE,SOURCE_ID,DESCRIPTION,NET_CREDIT_AMOUNT,NET_DEBIT_AMOUNT\n2026-12-01T10:00:00,555,payment,0,3500.00\n2026-12-02T10:00:00,556,payment,10000.00,0\n";
    const { rows } = extractRows(csv);
    expect(rows).toEqual([
      { date: "2026-12-01", amountCents: -350000, description: "payment", id: "555" },
      { date: "2026-12-02", amountCents: 1000000, description: "payment", id: "556" },
    ]);
  });
  it("importa y no duplica", async () => {
    const csv = "Fecha;Descripción;Monto\n01/12/2026;Supermercado Dia;-15.000,00\n05/12/2026;Sueldo;850.000,00\n05/12/2026;fila mala;\n";
    expect(await importCsv(db, csv)).toEqual({ creados: 2, repetidos: 0, salteados: 1 });
    expect(await importCsv(db, csv)).toEqual({ creados: 0, repetidos: 2, salteados: 1 });
    const txs = await listTransactions(db);
    expect(txs.map((t) => t.categoryName).sort()).toEqual(["Sueldo", "Supermercado"]);
  });
  it("avisa si no hay columnas", async () => {
    expect((await importCsv(db, "a,b\n1,2\n")).error).toBeTruthy();
  });
});

describe("cron diario", () => {
  it("pide el secreto", async () => {
    expect((await dailyCron(new Request("https://x"))).status).toBe(401);
    expect((await dailyCron(new Request("https://x", { headers: { authorization: "Bearer otro" } }))).status).toBe(401);
  });
  it("genera los fijos vencidos", async () => {
    await createRecurringRule(db, { description: "Alquiler", kind: "gasto", amountCents: 50_000_000, frequency: "mensual", startOn: "2026-10-01" });
    const f = fakeFetch({ "/users/me": { id: 777 }, "/v1/payments/search": { results: [] } });
    const res = await dailyCron(new Request("https://x", { headers: { authorization: `Bearer ${ENV.CRON_SECRET}` } }), f);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.fijos).toBeGreaterThanOrEqual(3);
    const again = await dailyCron(new Request("https://x", { headers: { authorization: `Bearer ${ENV.CRON_SECRET}` } }), f);
    expect((await again.json()).fijos).toBe(0);
  });
});
