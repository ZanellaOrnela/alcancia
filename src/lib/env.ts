import { z } from "zod";

/**
 * Configuración de la app. Todo se lee en el momento (no se cachea) y si falta
 * algo obligatorio la app se cierra: las rutas responden 503 y nadie entra.
 *
 * Los módulos opcionales (WhatsApp, Mercado Pago, IA) son "todo o nada": si
 * cargaste solo una parte de sus variables, el módulo queda apagado y se avisa
 * en /api/health, en vez de funcionar a medias.
 */

export class EnvError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Configuración incompleta: ${problems.join("; ")}`);
    this.name = "EnvError";
  }
}

const coreSchema = z.object({
  DATABASE_URL: z
    .string({ error: "DATABASE_URL es obligatoria" })
    .regex(/^postgres(ql)?:\/\//, "DATABASE_URL tiene que empezar con postgres:// o postgresql://"),
  SESSION_SECRET: z
    .string({ error: "SESSION_SECRET es obligatoria" })
    .min(32, "SESSION_SECRET tiene que tener al menos 32 caracteres"),
  APP_PASSWORD_HASH: z
    .string({ error: "APP_PASSWORD_HASH es obligatoria (generala con npm run hash-password)" })
    .regex(/^scrypt:\d+:\d+:\d+:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/, "APP_PASSWORD_HASH no tiene el formato esperado"),
  CRON_SECRET: z
    .string({ error: "CRON_SECRET es obligatoria" })
    .min(16, "CRON_SECRET tiene que tener al menos 16 caracteres"),
  APP_TIMEZONE: z.string().default("America/Argentina/Cordoba"),
});

export type CoreEnv = z.infer<typeof coreSchema>;

const whatsappSchema = z.object({
  WHATSAPP_ACCESS_TOKEN: z.string().min(10),
  WHATSAPP_PHONE_NUMBER_ID: z.string().regex(/^\d+$/),
  WHATSAPP_APP_SECRET: z.string().min(16),
  WHATSAPP_VERIFY_TOKEN: z.string().min(16),
  WHATSAPP_ALLOWED_NUMBER: z
    .string()
    .transform((v) => v.replace(/\D/g, ""))
    .pipe(z.string().min(8, "WHATSAPP_ALLOWED_NUMBER tiene que ser tu número con código de país")),
  WHATSAPP_GRAPH_VERSION: z.string().regex(/^v\d+\.\d+$/).default("v23.0"),
  // Opcionales: solo para los avisos que salen sin que escribas primero
  WHATSAPP_TEMPLATE_NAME: z.string().regex(/^[a-z0-9_]{1,512}$/, "WHATSAPP_TEMPLATE_NAME: solo minúsculas, números y _").optional(),
  WHATSAPP_TEMPLATE_LANG: z.string().regex(/^[a-z]{2,3}(_[A-Z]{2})?$/).default("es_AR"),
});
export type WhatsAppEnv = z.infer<typeof whatsappSchema>;

const mercadoPagoSchema = z.object({
  MP_ACCESS_TOKEN: z.string().regex(/^(APP_USR|TEST)-/, "MP_ACCESS_TOKEN tiene que empezar con APP_USR- o TEST-"),
  MP_WEBHOOK_SECRET: z.string().min(16),
});
export type MercadoPagoEnv = z.infer<typeof mercadoPagoSchema>;

const aiSchema = z.object({
  ANTHROPIC_API_KEY: z.string().min(10),
  ANTHROPIC_MODEL: z.string().default("claude-opus-5-6"),
  AI_DAILY_LIMIT: z.coerce.number().int().min(0).max(1000).default(30),
});
export type AiEnv = z.infer<typeof aiSchema>;

type Source = Record<string, string | undefined>;

function clean(source: Source, keys: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of keys) {
    const v = source[k];
    if (typeof v === "string" && v.trim() !== "") out[k] = v.trim();
  }
  return out;
}

function issues(err: z.ZodError): string[] {
  return err.issues.map((i) => `${i.path.join(".") || "?"}: ${i.message}`);
}

export function getCoreEnv(source: Source = process.env): CoreEnv {
  const parsed = coreSchema.safeParse(clean(source, Object.keys(coreSchema.shape)));
  if (!parsed.success) throw new EnvError(issues(parsed.error));
  return parsed.data;
}

type ModuleState<T> = { status: "off" } | { status: "on"; env: T } | { status: "error"; problems: string[] };

function optionalModule<T>(schema: z.ZodObject, required: string[], source: Source): ModuleState<T> {
  const values = clean(source, Object.keys(schema.shape));
  const present = required.filter((k) => k in values);
  if (present.length === 0) return { status: "off" };
  const missing = required.filter((k) => !(k in values));
  if (missing.length > 0) {
    return { status: "error", problems: missing.map((k) => `${k}: falta (el módulo queda apagado)`) };
  }
  const parsed = schema.safeParse(values);
  if (!parsed.success) return { status: "error", problems: issues(parsed.error) };
  return { status: "on", env: parsed.data as T };
}

export function whatsappModule(source: Source = process.env) {
  return optionalModule<WhatsAppEnv>(
    whatsappSchema,
    ["WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_APP_SECRET", "WHATSAPP_VERIFY_TOKEN", "WHATSAPP_ALLOWED_NUMBER"],
    source,
  );
}

export function mercadoPagoModule(source: Source = process.env) {
  return optionalModule<MercadoPagoEnv>(mercadoPagoSchema, ["MP_ACCESS_TOKEN", "MP_WEBHOOK_SECRET"], source);
}

export function aiModule(source: Source = process.env) {
  return optionalModule<AiEnv>(aiSchema, ["ANTHROPIC_API_KEY"], source);
}

export function configReport(source: Source = process.env) {
  let core: { ok: boolean; problems: string[] };
  try {
    getCoreEnv(source);
    core = { ok: true, problems: [] };
  } catch (e) {
    core = { ok: false, problems: e instanceof EnvError ? e.problems : ["error desconocido"] };
  }
  const describe = (m: ModuleState<unknown>) =>
    m.status === "error" ? { status: m.status, problems: m.problems } : { status: m.status };
  return {
    core,
    whatsapp: describe(whatsappModule(source)),
    mercadopago: describe(mercadoPagoModule(source)),
    ai: describe(aiModule(source)),
  };
}
