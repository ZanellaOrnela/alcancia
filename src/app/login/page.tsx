import { redirect } from "next/navigation";
import { ActionForm, Submit } from "@/components/forms";
import { Wordmark } from "@/components/wordmark";
import { hasSession } from "@/lib/auth/guard";
import { login } from "./actions";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  if (await hasSession()) redirect("/");
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-5 py-12">
      <div className="entrar">
        <Wordmark size="text-xl" />
        <h1 className="display mt-10 text-4xl leading-[1.05]">Tu plata, al día.</h1>
        <p className="mt-3 leading-relaxed text-gris">Gastos, cuotas y fijos en un solo lugar. Mercado Pago entra solo y lo demás lo anotás por WhatsApp.</p>
        <ActionForm action={login} className="mt-8 grid gap-3" resetOnSuccess={false}>
          <label className="etiqueta" htmlFor="password">Contraseña</label>
          <input id="password" name="password" type="password" className="campo" autoComplete="current-password" required autoFocus />
          <Submit className="boton mt-2 w-full">Entrar</Submit>
        </ActionForm>
      </div>
    </main>
  );
}
