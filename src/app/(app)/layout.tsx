import Link from "next/link";
import { NavLinks, TabBar } from "@/components/nav";
import { Wordmark } from "@/components/wordmark";
import { requireSession } from "@/lib/auth/guard";
import { logout } from "../login/actions";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  await requireSession();
  return (
    <div className="mx-auto min-h-dvh max-w-[1200px] px-4 md:px-8">
      <a href="#contenido" className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:rounded-lg focus:bg-acento focus:px-3 focus:py-2 focus:text-sobre-acento">
        Ir al contenido
      </a>
      <header className="flex items-center justify-between gap-6 py-4 md:py-6">
        <Link href="/" aria-label="Alcancía, inicio">
          <Wordmark />
        </Link>
        <nav aria-label="Secciones" className="hidden overflow-x-auto md:block">
          <NavLinks />
        </nav>
        <form action={logout}>
          <button className="borrar">Salir</button>
        </form>
      </header>
      <main id="contenido" className="pb-28 pt-2 md:pb-16 md:pt-6">
        {children}
      </main>
      <TabBar />
    </div>
  );
}
