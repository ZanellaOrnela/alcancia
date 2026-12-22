import { redirect } from "next/navigation";
import { ActionForm, Submit } from "@/components/forms";
import { hasSession } from "@/lib/auth/guard";
import { login } from "./actions";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  if (await hasSession()) redirect("/");
  return (
    <main className="flex min-h-dvh items-center justify-center p-6">
      <div className="card w-full max-w-sm">
        <p className="text-4xl">🐷</p>
        <h1 className="mt-2 text-3xl font-bold">Alcancía</h1>
        <p className="mt-1 text-gris">Tus finanzas, en un solo lugar.</p>
        <ActionForm action={login} className="mt-6 space-y-3" resetOnSuccess={false}>
          <label className="label" htmlFor="password">Contraseña</label>
          <input id="password" name="password" type="password" className="input" autoComplete="current-password" required autoFocus />
          <Submit className="btn w-full">Entrar</Submit>
        </ActionForm>
      </div>
    </main>
  );
}
