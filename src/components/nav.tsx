"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const NAV = [
  { href: "/", label: "Inicio" },
  { href: "/movimientos", label: "Movimientos" },
  { href: "/cuotas", label: "Cuotas" },
  { href: "/fijos", label: "Fijos" },
  { href: "/presupuestos", label: "Presupuestos" },
  { href: "/ahorro", label: "Ahorro" },
  { href: "/compartidos", label: "Compartidos" },
  { href: "/chat", label: "Chat" },
  { href: "/cuentas", label: "Cuentas" },
  { href: "/importar", label: "Conexiones" },
];

function isActive(path: string, href: string) {
  if (href === "/ahorro" && path.startsWith("/metas")) return true;
  return href === "/" ? path === "/" : path.startsWith(href);
}

export function NavLinks() {
  const path = usePathname();
  return (
    <ul className="flex gap-1">
      {NAV.map((n) => (
        <li key={n.href}>
          <Link href={n.href} className="tab text-sm" aria-current={isActive(path, n.href) ? "page" : undefined}>
            {n.label}
          </Link>
        </li>
      ))}
    </ul>
  );
}

// Íconos propios, trazo 1.75, para la barra del celular
const ICONS: Record<string, React.ReactNode> = {
  "/": <path d="M4 11.5 12 5l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5h-5v5H5a1 1 0 0 1-1-1z" />,
  "/movimientos": <path d="M5 7h14M5 12h14M5 17h9" />,
  "/cuotas": <><rect x="3.5" y="6" width="17" height="12" rx="2.5" /><path d="M3.5 10h17M7 14.5h4" /></>,
  "/chat": <path d="M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v7a2.5 2.5 0 0 1-2.5 2.5H10l-4 3.5V16h0A2.5 2.5 0 0 1 5 13.5z" />,
  mas: <><circle cx="6" cy="12" r="1.3" /><circle cx="12" cy="12" r="1.3" /><circle cx="18" cy="12" r="1.3" /></>,
};

function Icon({ k }: { k: string }) {
  return (
    <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {ICONS[k]}
    </svg>
  );
}

/** Barra de abajo en el celular: lo que más se usa, y "Más" para el resto. */
export function TabBar() {
  const path = usePathname();
  const main = [
    { href: "/", label: "Inicio" },
    { href: "/movimientos", label: "Movimientos" },
    { href: "/cuotas", label: "Cuotas" },
    { href: "/chat", label: "Chat" },
  ];
  const rest = NAV.filter((n) => !main.some((m) => m.href === n.href));
  const restActive = rest.some((n) => isActive(path, n.href));
  return (
    <nav aria-label="Secciones" className="tabbar fixed inset-x-0 bottom-0 z-20 border-t border-linea bg-crema/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl md:hidden">
      <ul className="mx-auto grid max-w-md grid-cols-5">
        {main.map((n) => (
          <li key={n.href}>
            <Link href={n.href} aria-current={isActive(path, n.href) ? "page" : undefined} className="flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium">
              <Icon k={n.href} />
              {n.label}
              <span className="tabdot mt-0.5 size-1 rounded-full" />
            </Link>
          </li>
        ))}
        <li className="relative">
          <details className="group h-full">
            <summary
              className={`flex min-h-14 cursor-pointer list-none flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${restActive ? "text-tinta" : "text-gris"}`}
            >
              <Icon k="mas" />
              Más
              <span className={`mt-0.5 size-1 rounded-full ${restActive ? "bg-acento" : ""}`} />
            </summary>
            <ul className="hoja absolute bottom-16 right-2 w-48 overflow-hidden py-1 shadow-xl">
              {rest.map((n) => (
                <li key={n.href}>
                  <Link href={n.href} className={`block px-4 py-3 text-sm ${isActive(path, n.href) ? "font-semibold text-tinta" : "text-tinta-2"}`}>
                    {n.label}
                  </Link>
                </li>
              ))}
            </ul>
          </details>
        </li>
      </ul>
    </nav>
  );
}
