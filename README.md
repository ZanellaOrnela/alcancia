# 🐷 Alcancía

App de finanzas personales para una sola persona: cargás gastos e ingresos desde la web o por WhatsApp, se importan solos los pagos de Mercado Pago, y tenés cuotas, gastos fijos, presupuestos y reportes en pesos.

## Qué hace

- **Bot de WhatsApp (y chat en la web):** le escribís como a una amiga y entiende montos argentinos ("3.500", "850k", "20 lucas", "1,5 palos").
  - `gasté 3500 en el super` · `uber 2300 con mp` · `ayer pagué 12000 de luz`
  - `cobré 850k de sueldo` · `me transfirieron 30000 de mamá`
  - `zapatillas 120000 en 6 cuotas con gocuotas` · `notebook 12 cuotas de 85.000`
  - `netflix 9500 todos los meses`
  - `pasé 20000 de mp a efectivo`
  - `saldo` · `resumen` · `resumen de noviembre` · `cuánto gasté en comida` · `cuotas` · `fijos` · `últimos`
  - `presupuesto comida 80000` · `borrar el último` · `ayuda`
  - `super 30k compartido` · `pizza 12000 a medias con sofi` · `Sofi pagó 18k de la luz` · `Sofi me pagó 10k` · `cuánto me deben`
  - `meta viaje 2 palos para julio` · `aparté 50k para el viaje` · `metas`
  - `fin de mes` · `tarjeta` · `dólar` · `cómo ahorro`
  - `meta auto 15000 usd para diciembre 2027` (las metas pueden ser en dólares)
  - una **foto de un ticket** (con un comentario opcional como "con mp" o "compartido")
- **Cuotas:** cada compra en cuotas genera todas sus cuotas mes a mes. Ves cuánto pagás cada mes, cuánto te falta y cuándo termina cada una (GoCuotas, Mercado Pago, tarjeta).
- **Gastos e ingresos fijos:** alquiler, suscripciones, sueldo. Se cargan solos cuando vencen (semanal, mensual o anual).
- **Presupuestos por categoría** con aviso al 80% y al 100% en la misma respuesta del bot.
- **Mercado Pago:** los pagos llegan por webhook y además se revisan una vez por día. Las compras en cuotas de Mercado Pago se cargan como plan de cuotas. Si algo no aparece, podés subir el CSV del reporte de Mercado Pago o de tu banco.
- **Reportes:** ingresos, gastos y balance del mes, en qué se fue la plata, últimos 6 meses, cuotas de los próximos 12 meses y saldo por cuenta.
- **Movimientos:** buscador por texto (sin importar acentos), categoría, cuenta y fechas, y botón para corregir cualquier movimiento (las cuotas se corrigen de a una).
- **Fin de mes:** cuánto te queda libre después de los fijos y las cuotas que faltan, cuánto podés gastar por día y cómo cerrarías al ritmo de gasto de estos días.
- **Tarjeta de crédito:** cargás el día de cierre y de vencimiento en Cuentas y te muestra cuánto va el resumen abierto (cuotas incluidas), cuándo vence y lo que ya tiene el siguiente.
- **Dólares en pesos:** las cuentas en USD se suman al total con la cotización del dólar MEP del día (de [dolarapi.com](https://dolarapi.com)), o con un valor fijo que cargues vos.
- **Gastos compartidos:** sumás a las personas con las que dividís gastos. "Compartido" divide en partes iguales entre vos y los de siempre; si nombrás a alguien, solo con esa persona. Lleva quién te debe y a quién le debés.
- **Metas de ahorro:** con fecha objetivo te dice cuánto apartar por mes.
- **Fotos de tickets:** por WhatsApp o desde el chat web, Claude lee total, comercio y fecha, y lo anota (necesita la IA).
- **Avisos por WhatsApp (apagados por defecto):** un mensaje por día solo si hay algo: lo que vence mañana, topes al 80% o pasados, y los lunes cómo fue la semana.
- **Ahorro:** cuánto te sobra por mes en promedio, en qué categorías gastaste más que tu promedio (con botón para ponerle tope), lo que pagás todos los meses y, para cada meta (también en dólares, al dólar del día), cuánto apartar por mes y en cuánto tiempo llegás.
- **Comparar con el mes pasado:** en el inicio y en el resumen del chat, cuánto más o menos gastaste que a esta altura del mes anterior y qué categorías subieron. Con el IPC del INDEC (de [datos.gob.ar](https://datos.gob.ar)) también descontando la inflación, y el gráfico de seis meses se puede ver en pesos de hoy.
- **Suscripciones que se repiten:** detecta gastos que salen todos los meses y no están agendados, y te ofrece agendarlos como fijos.
- **Exportar:** botón "Bajar Excel" en Movimientos (con los filtros que tengas) y respaldo completo en Cuentas. Es un CSV con `;` y coma decimal, que Excel y Google Sheets abren bien en Argentina.
- **App en el celu:** se instala como app (ver abajo).
- **IA opcional (Claude):** solo para los mensajes que las reglas no entienden y para leer fotos de tickets, con tope de pedidos por día.

## Seguridad

- **Solo vos entrás.** Una contraseña (guardada como hash scrypt), sesión firmada de 30 días en cookie httpOnly, y bloqueo de 15 minutos después de 5 intentos fallidos. Si cambiás la contraseña, se cierran todas las sesiones.
- **Si falta configuración, la app no abre.** Sin `DATABASE_URL`, `SESSION_SECRET`, `APP_PASSWORD_HASH` o `CRON_SECRET`, todas las pantallas muestran "Falta configuración" y los webhooks responden 503.
- **WhatsApp:** se verifica la firma `X-Hub-Signature-256` de cada mensaje con el App Secret, y solo responde a tu número (`WHATSAPP_ALLOWED_NUMBER`). Los reintentos de Meta no duplican movimientos.
- **Mercado Pago:** se verifica la firma `x-signature` con la clave secreta del webhook y se rechazan avisos de hace más de 10 minutos. Después se consulta el pago directo a la API de Mercado Pago (no se confía en lo que dice la notificación).
- **IA:** tope diario (`AI_DAILY_LIMIT`, 30 por defecto) guardado en la base, y la respuesta de la IA se valida antes de guardar nada.
- **Cron:** `/api/cron/daily` pide `Authorization: Bearer CRON_SECRET` (Vercel lo manda solo).
- **Supabase:** la migración activa RLS en todas las tablas, así la API pública de Supabase no puede leer tus datos.
- Las claves van solo en variables de entorno. `.env*` está en `.gitignore`. El repo no tiene datos reales.

## Stack

Next.js 16 (App Router, server actions) · TypeScript · PostgreSQL con Drizzle ORM · Tailwind 4 · Vitest + PGlite para tests · Vercel (hosting y cron).

---

# Guía de instalación paso a paso

Vas a necesitar: una cuenta de GitHub (ya la tenés), [Vercel](https://vercel.com) y [Supabase](https://supabase.com) (los dos tienen plan gratis), y Node 22 en tu compu para generar la contraseña y correr la migración.

## 1. Base de datos (Supabase)

1. En Supabase, **New project**. Región: *South America (São Paulo)*. Guardá la contraseña de la base.
2. Arriba, **Connect** → pestaña de connection string → **Transaction pooler** (puerto 6543). Copiala y reemplazá `[YOUR-PASSWORD]` por tu contraseña. Esa es tu `DATABASE_URL`.
3. En tu compu, dentro del repo:

   ```bash
   npm install
   DATABASE_URL="postgresql://..." npm run db:migrate
   ```

   Crea las tablas, las categorías y las cuentas *Mercado Pago* y *Efectivo*.

> Si querés ver la app con datos inventados antes de usarla de verdad, podés correr `npm run db:seed-demo` en una base de prueba. No lo hagas en la base que vas a usar.

## 2. Contraseña y secretos

```bash
npm run hash-password          # te pide la contraseña (mínimo 10 caracteres) y te da APP_PASSWORD_HASH
openssl rand -hex 32           # SESSION_SECRET
openssl rand -hex 24           # CRON_SECRET
```

## 3. Deploy en Vercel

1. En Vercel, **Add New → Project** e importá este repo.
2. En **Environment Variables** cargá las cuatro obligatorias: `DATABASE_URL`, `SESSION_SECRET`, `APP_PASSWORD_HASH`, `CRON_SECRET` (mirá `.env.example`).
3. **Deploy.** Entrá a `https://tu-app.vercel.app`, poné tu contraseña y listo: la app ya funciona con el chat de la web.
4. El cron diario ya está en `vercel.json` (todos los días a las 7 de la mañana de Argentina): carga los fijos vencidos, sincroniza Mercado Pago, actualiza el dólar MEP y el IPC del INDEC, y manda los avisos si los prendiste.

Para probar en tu compu: copiá `.env.example` a `.env.local`, completalo y corré `npm run dev`.

## 4. WhatsApp (Meta WhatsApp Cloud API)

1. Entrá a [developers.facebook.com](https://developers.facebook.com) → **My Apps → Create app** → caso de uso *Connect with customers through WhatsApp* (tipo Business). Te pide una cuenta de Meta Business; si no tenés, la crea.
2. En **WhatsApp → API Setup** vas a ver un **número de prueba**, su **Phone number ID** y un token temporal. En *To*, agregá tu número de celular y confirmalo con el código que te llega.
3. **Token permanente:** en [business.facebook.com](https://business.facebook.com) → Configuración → **Usuarios del sistema** → creá uno con rol admin, asignale la app con control total y generá un token sin vencimiento con los permisos `whatsapp_business_messaging` y `whatsapp_business_management`. Ese es `WHATSAPP_ACCESS_TOKEN` (el temporal vence en 24 horas).
4. **App secret:** en la app → **App settings → Basic → App secret**. Ese es `WHATSAPP_APP_SECRET`.
5. Inventá un `WHATSAPP_VERIFY_TOKEN` (por ejemplo con `openssl rand -hex 16`).
6. Cargá en Vercel: `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN` y `WHATSAPP_ALLOWED_NUMBER` (tu número con código de país, sin `+`: `549351...`). Redeploy.
7. En Meta → **WhatsApp → Configuration → Webhook**: Callback URL `https://tu-app.vercel.app/api/whatsapp/webhook`, Verify token el mismo del paso 5 → **Verify and save**. Después, en *Webhook fields*, suscribite a **messages**.
8. Mandale "hola" al número de prueba desde tu WhatsApp. Te tiene que contestar con la ayuda.

Para tenerlo en un número propio (en vez del de prueba), agregás un número en *API Setup* y Meta te pide verificarlo y cargar un medio de pago.

**Costos:** desde el 1 de octubre de 2026 Meta cobra cada mensaje que manda el bot, aunque sea una respuesta, con la tarifa de Argentina que publica en su [página de precios](https://developers.facebook.com/docs/whatsapp/pricing). Por defecto el bot solo responde cuando le escribís; los avisos diarios vienen apagados.

**Fotos de tickets:** no hace falta configurar nada más en Meta. Mandás la foto al bot y la lee Claude (paso 6). Acepta JPG, PNG y WEBP de hasta 5 MB.

**Avisos diarios (opcional):** salen como mensaje común si le escribiste al bot en las últimas 24 horas. Para que lleguen siempre, Meta exige una plantilla aprobada:

1. En [business.facebook.com](https://business.facebook.com) → **WhatsApp Manager → Plantillas de mensajes → Crear plantilla**. Categoría **Utilidad**, nombre `aviso_alcancia`, idioma **Español (ARG)**.
2. Cuerpo: `Hola, estos son los avisos de hoy de tu alcancía: {{1}}. Respondé este mensaje si querés ver el detalle.` (una sola variable; la app pone ahí el texto del aviso; Meta suele rechazar plantillas que son solo una variable). Mandala a revisión y esperá que quede **Activa**.
3. Cargá en Vercel `WHATSAPP_TEMPLATE_NAME=aviso_alcancia` y, si elegiste otro idioma, `WHATSAPP_TEMPLATE_LANG` (por defecto `es_AR`). Redeploy.
4. En la app → **Cuentas → Avisos por WhatsApp → Prender avisos**. Se mandan con el cron diario, a tu número (`WHATSAPP_ALLOWED_NUMBER`). Si con el número de prueba de Meta no te llegan, probá cargar tu número sin el 9 después del 54 (`54351...`), que es como Meta lo tiene registrado a veces.

## 5. Mercado Pago

1. Entrá a [mercadopago.com.ar/developers](https://www.mercadopago.com.ar/developers) con tu cuenta → **Tus integraciones → Crear aplicación** (cualquier producto de pagos online sirve).
2. En la aplicación → **Credenciales de producción**: copiá el **Access Token** (empieza con `APP_USR-`). Es `MP_ACCESS_TOKEN`. Mercado Pago puede pedirte completar datos de la app para activar las credenciales de producción.
3. En la aplicación → **Webhooks → Configurar notificaciones**: URL de producción `https://tu-app.vercel.app/api/mercadopago/webhook`, evento **Pagos**. Guardá y copiá la **clave secreta** que aparece: es `MP_WEBHOOK_SECRET`.
4. Cargá las dos en Vercel y redeploy. En la pantalla **Importar** de la app, tocá **Sincronizar ahora** para traer los últimos 30 días.

Cosas a saber:

- El Access Token da acceso completo a tu cuenta de Mercado Pago (Mercado Pago no tiene tokens de solo lectura para cuentas propias). La app solo lee pagos, pero cuidalo como una contraseña y no lo pegues en ningún otro lado.
- Las notificaciones de Mercado Pago llegan sobre todo por la plata que **recibís**. Lo que **pagás** se trae con la sincronización diaria. La API de Mercado Pago está pensada para vendedores, así que algunos movimientos (por ejemplo transferencias entre cuentas o rendimientos) pueden no aparecer: para eso está la importación de CSV.
- **CSV:** desde la web de Mercado Pago, en la sección de reportes, bajá el reporte de *Dinero en cuenta* o de *Liquidaciones* en CSV y subilo en **Importar**. También sirve el extracto de un banco con columnas de fecha, descripción y monto. Lo que ya estaba no se duplica.

## 6. IA opcional (Claude)

Sin esto el bot funciona igual con reglas. Si querés que entienda mensajes más libres ("me corté el pelo, fueron siete lucas"):

1. En [platform.claude.com](https://platform.claude.com) creá una API key.
2. Cargá `ANTHROPIC_API_KEY` en Vercel. Opcional: `AI_DAILY_LIMIT` (por defecto 30 pedidos por día; cada foto de ticket cuenta como uno) y `ANTHROPIC_MODEL` (por defecto `claude-opus-5-6`).

Para correrlo en tu compu sin pegar la key: `ant auth login   # o seteá ANTHROPIC_API_KEY, CLI ant: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart`.

Notas: `claude-opus-5-6` necesita que tu organización de Claude tenga la retención de datos de 30 días (la normal); si usás retención cero, poné `ANTHROPIC_MODEL=claude-opus-5-5`. La app usa el modo de respaldo del servidor (`fallbacks: "default"`) por si el modelo rechaza un pedido. Solo se manda a Claude el texto del mensaje que no se entendió o la foto del ticket que mandaste, nunca tu historial.

## 7. Instalarla en el celu

Una vez publicada, entrá a `https://tu-app.vercel.app` desde el celu e iniciá sesión:

- **Android (Chrome):** menú ⋮ → **Instalar app** (o **Agregar a la pantalla principal**).
- **iPhone (Safari):** botón Compartir → **Agregar a inicio**.

Queda el ícono de Alcancía y se abre como app, sin la barra del navegador. Necesita internet: los datos viven en tu base, no en el teléfono.

## 8. Verificar que todo anda

`https://tu-app.vercel.app/api/health` te dice qué está prendido (sin mostrar ninguna clave):

```json
{ "ok": true, "core": "ok", "whatsapp": "on", "mercadopago": "on", "ia": "off" }
```

Si un módulo dice `error`, te falta alguna de sus variables o tiene un formato inválido.

---

# Desarrollo

```bash
npm install
npm test            # 90+ tests con una base Postgres en memoria (PGlite), sin servicios externos
npm run typecheck
npm run build
npm run check       # las tres cosas juntas (lo mismo que corre el CI)
```

Estructura:

```
migrations/            SQL de la base (se aplican con npm run db:migrate)
src/lib/parser/        intérprete de mensajes en español rioplatense
src/lib/bot/           respuestas del bot (WhatsApp y chat web)
src/lib/repo/          acceso a datos: movimientos, cuotas, fijos, presupuestos, compartidos, metas, dólar
src/lib/domain/        cálculos puros: cuotas, recurrencias, presupuestos, fin de mes, resumen de tarjeta, metas
src/lib/mercadopago/   firma del webhook, API, sincronización e importación CSV
src/lib/whatsapp/      firma de Meta, lectura del webhook y envío de mensajes
src/lib/ai/            Claude con tope diario (mensajes y fotos de tickets)
src/lib/alerts.ts      avisos diarios por WhatsApp
src/lib/http/          lógica de los endpoints públicos (testeable sin Next)
src/app/               pantallas y rutas
tests/                 tests
```
