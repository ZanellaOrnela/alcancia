import Link from "next/link";
import { requireSession } from "@/lib/auth/guard";
import { logout } from "../login/actions";

export const dynamic = "force-dynamic";

const NAV = [
  { href: "/", label: "Inicio", icon: "🏠" },
  { href: "/movimientos", label: "Movimientos", icon: "🧾" },
  { href: "/cuotas", label: "Cuotas", icon: "💳" },
  { href: "/fijos", label: "Fijos", icon: "🔁" },
  { href: "/presupuestos", label: "Presupuestos", icon: "🎯" },
  { href: "/chat", label: "Chat", icon: "💬" },
  { href: "/cuentas", label: "Cuentas", icon: "👛" },
  { href: "/importar", label: "Importar", icon: "⬇️" },
];

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  await requireSession();
  return (
    <div className="mx-auto flex min-h-dvh max-w-6xl">
      <aside className="sticky top-0 hidden h-dvh w-56 shrink-0 flex-col gap-1 p-5 md:flex">
        <Link href="/" className="mb-6 flex items-center gap-2">
          <span className="text-3xl">🐷</span>
          <span className="font-display text-2xl font-bold">Alcancía</span>
        </Link>
        {NAV.map((n) => (
          <Link key={n.href} href={n.href} className="rounded-xl px-3 py-2 hover:bg-papel">
            <span className="mr-2">{n.icon}</span>
            {n.label}
          </Link>
        ))}
        <form action={logout} className="mt-auto">
          <button className="px-3 py-2 text-sm text-gris hover:underline">Cerrar sesión</button>
        </form>
      </aside>
      <div className="min-w-0 flex-1 px-4 pb-28 pt-6 md:px-8 md:pb-10">{children}</div>
      <nav className="fixed inset-x-0 bottom-0 z-10 flex gap-1 overflow-x-auto border-t border-borde bg-papel/95 px-2 py-2 backdrop-blur md:hidden">
        {NAV.map((n) => (
          <Link key={n.href} href={n.href} className="flex min-w-16 flex-col items-center text-xs">
            <span className="text-lg">{n.icon}</span>
            {n.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}
