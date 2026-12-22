import Link from "next/link";
import { NavLinks } from "@/components/nav";
import { Wordmark } from "@/components/wordmark";
import { requireSession } from "@/lib/auth/guard";
import { logout } from "../login/actions";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  await requireSession();
  return (
    <div className="mx-auto min-h-dvh max-w-[1180px] px-5 md:px-10">
      <a href="#contenido" className="sr-only focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:rounded focus:bg-tinta focus:px-3 focus:py-2 focus:text-crema">
        Ir al contenido
      </a>
      <header className="flex flex-col gap-4 pb-2 pt-6 md:flex-row md:items-center md:justify-between md:gap-10 md:pt-8">
        <div className="flex items-center justify-between">
          <Link href="/" aria-label="Alcancía, inicio">
            <Wordmark />
          </Link>
          <form action={logout} className="md:hidden">
            <button className="borrar">Salir</button>
          </form>
        </div>
        <nav aria-label="Secciones" className="-mx-5 border-b border-linea px-5 md:mx-0 md:flex-1 md:border-0 md:px-0">
          <NavLinks />
        </nav>
        <form action={logout} className="hidden md:block">
          <button className="borrar">Salir</button>
        </form>
      </header>
      <main id="contenido" className="pb-24 pt-10 md:pt-14">
        {children}
      </main>
    </div>
  );
}
