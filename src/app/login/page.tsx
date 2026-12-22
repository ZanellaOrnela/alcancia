import { redirect } from "next/navigation";
import { ActionForm, Submit } from "@/components/forms";
import { Wordmark } from "@/components/wordmark";
import { hasSession } from "@/lib/auth/guard";
import { login } from "./actions";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  if (await hasSession()) redirect("/");
  return (
    <main className="mx-auto grid min-h-dvh max-w-[1180px] items-center gap-12 px-6 py-12 md:grid-cols-[1.3fr_1fr] md:px-10">
      <div className="entrar">
        <Wordmark size="text-3xl" />
        <p className="serif mt-10 max-w-[14ch] text-5xl leading-[1.02] md:text-7xl">
          Cada peso, <em className="text-coral-hondo">anotado</em>.
        </p>
        <p className="mt-6 max-w-md leading-relaxed text-tinta-2">Gastos, cuotas y fijos en un mismo lugar. Lo que pagás con Mercado Pago entra solo, y lo demás se lo mandás por WhatsApp.</p>
      </div>
      <div className="hoja p-7 md:p-9">
        <h1 className="serif text-2xl">Entrar</h1>
        <ActionForm action={login} className="mt-6 grid gap-4" resetOnSuccess={false}>
          <div>
            <label className="etiqueta" htmlFor="password">Contraseña</label>
            <input id="password" name="password" type="password" className="campo" autoComplete="current-password" required autoFocus />
          </div>
          <Submit className="boton w-full">Entrar</Submit>
        </ActionForm>
      </div>
    </main>
  );
}
