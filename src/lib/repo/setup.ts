import { sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { accounts, categories } from "../db/schema";

type Seed = { name: string; emoji: string; kind: "gasto" | "ingreso"; keywords: string[] };

export const DEFAULT_CATEGORIES: Seed[] = [
  { name: "Supermercado", emoji: "🛒", kind: "gasto", keywords: ["super", "supermercado", "chino", "almacen", "almacén", "verduleria", "verdulería", "carniceria", "carnicería", "dietetica", "dietética", "carrefour", "coto", "jumbo", "disco", "vea", "changomas", "mercado"] },
  { name: "Comida y salidas", emoji: "🍔", kind: "gasto", keywords: ["comida", "almuerzo", "cena", "desayuno", "merienda", "delivery", "pedidosya", "pedidos ya", "rappi", "cafe", "café", "bar", "restaurante", "resto", "birra", "cerveza", "helado", "pizza", "empanadas", "sushi", "hamburguesa", "mcdonalds", "burger", "salida", "facturas"] },
  { name: "Transporte", emoji: "🚌", kind: "gasto", keywords: ["uber", "cabify", "didi", "taxi", "remis", "colectivo", "bondi", "sube", "nafta", "combustible", "peaje", "estacionamiento", "ypf", "shell", "axion", "moto", "auto", "mecanico", "mecánico"] },
  { name: "Casa", emoji: "🏠", kind: "gasto", keywords: ["alquiler", "expensas", "luz", "gas", "agua", "internet", "wifi", "epec", "ecogas", "aguas cordobesas", "limpieza", "mueble", "ferreteria", "ferretería", "hogar"] },
  { name: "Servicios y suscripciones", emoji: "📱", kind: "gasto", keywords: ["netflix", "spotify", "disney", "hbo", "max", "youtube", "icloud", "google one", "celular", "claro", "personal", "movistar", "chatgpt", "claude", "suscripcion", "suscripción", "prime", "paramount"] },
  { name: "Salud", emoji: "💊", kind: "gasto", keywords: ["farmacia", "medico", "médico", "obra social", "prepaga", "dentista", "odontologo", "remedio", "remedios", "analisis", "análisis", "psicologo", "psicólogo", "turno"] },
  { name: "Deporte", emoji: "🏋️", kind: "gasto", keywords: ["gym", "gimnasio", "entrenamiento", "pileta", "crossfit", "suplemento", "proteina", "proteína", "creatina"] },
  { name: "Educación", emoji: "🎓", kind: "gasto", keywords: ["facultad", "universidad", "facu", "cuota up", "curso", "libro", "libros", "permiso de examen", "fotocopias", "apuntes", "udemy", "platzi"] },
  { name: "Ropa y cuidado personal", emoji: "👗", kind: "gasto", keywords: ["ropa", "zapatillas", "remera", "pantalon", "pantalón", "campera", "perfume", "perfumes", "peluqueria", "peluquería", "maquillaje", "mascara", "máscara", "protector", "cosmetica", "cosmética", "uñas", "depilacion", "depilación"] },
  { name: "Regalos", emoji: "🎁", kind: "gasto", keywords: ["regalo", "regalos", "cumple", "cumpleaños"] },
  { name: "Ocio", emoji: "🎮", kind: "gasto", keywords: ["cine", "juego", "steam", "recital", "entrada", "entradas", "vacaciones", "escapada", "hotel", "teatro", "boliche"] },
  { name: "Tecnología", emoji: "💻", kind: "gasto", keywords: ["notebook", "celu", "auriculares", "monitor", "teclado", "mouse", "tele", "tv", "cargador", "hosting", "dominio", "vercel", "supabase"] },
  { name: "Mascotas", emoji: "🐾", kind: "gasto", keywords: ["veterinaria", "veterinario", "alimento perro", "alimento gato", "mascota", "piedritas"] },
  { name: "Impuestos y comisiones", emoji: "🧾", kind: "gasto", keywords: ["impuesto", "impuestos", "iva", "ganancias", "monotributo", "sellado", "comision", "comisión", "arba", "rentas", "patente", "multa"] },
  { name: "Otros gastos", emoji: "📦", kind: "gasto", keywords: [] },
  { name: "Sueldo", emoji: "💼", kind: "ingreso", keywords: ["sueldo", "salario", "aguinaldo", "haberes", "recibo"] },
  { name: "Freelance", emoji: "🧑‍💻", kind: "ingreso", keywords: ["freelance", "cliente", "proyecto", "factura", "web", "desarrollo"] },
  { name: "Comisiones de venta", emoji: "📈", kind: "ingreso", keywords: ["comisiones", "comision", "comisión", "bono", "premio"] },
  { name: "Reintegros", emoji: "↩️", kind: "ingreso", keywords: ["reintegro", "devolucion", "devolución", "cashback", "reembolso"] },
  { name: "Rendimientos", emoji: "🌱", kind: "ingreso", keywords: ["rendimiento", "rendimientos", "intereses", "plazo fijo", "fci", "dividendos"] },
  { name: "Regalos recibidos", emoji: "🎀", kind: "ingreso", keywords: ["regalo", "me regalaron"] },
  { name: "Otros ingresos", emoji: "💰", kind: "ingreso", keywords: [] },
];

export const DEFAULT_ACCOUNTS = [
  { name: "Mercado Pago", kind: "billetera" as const, aliases: "mp,mercado pago,mercadopago,billetera", isMercadoPago: true },
  { name: "Efectivo", kind: "efectivo" as const, aliases: "efectivo,cash,billete,billetes", isMercadoPago: false },
];

/** Crea categorías y cuentas por defecto si la base está vacía. Es idempotente. */
export async function ensureDefaults(db: Db): Promise<void> {
  const [{ count }] = (await db.select({ count: sql<number>`count(*)::int` }).from(categories)) as [{ count: number }];
  if (count === 0) {
    await db.insert(categories).values(
      DEFAULT_CATEGORIES.map((c) => ({ name: c.name, emoji: c.emoji, kind: c.kind, keywords: c.keywords.join(",") })),
    ).onConflictDoNothing();
  }
  const [{ count: accCount }] = (await db.select({ count: sql<number>`count(*)::int` }).from(accounts)) as [{ count: number }];
  if (accCount === 0) {
    await db.insert(accounts).values(DEFAULT_ACCOUNTS.map((a) => ({ ...a, currency: "ARS" as const }))).onConflictDoNothing();
  }
}
