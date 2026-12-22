"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const NAV = [
  { href: "/", label: "Resumen" },
  { href: "/movimientos", label: "Movimientos" },
  { href: "/cuotas", label: "Cuotas" },
  { href: "/fijos", label: "Fijos" },
  { href: "/presupuestos", label: "Presupuestos" },
  { href: "/chat", label: "Chat" },
  { href: "/cuentas", label: "Cuentas" },
  { href: "/importar", label: "Conexiones" },
];

export function NavLinks() {
  const path = usePathname();
  return (
    <ul className="flex gap-6 overflow-x-auto text-[0.92rem] [scrollbar-width:none]">
      {NAV.map((n) => {
        const active = n.href === "/" ? path === "/" : path.startsWith(n.href);
        return (
          <li key={n.href}>
            <Link href={n.href} className="tab" aria-current={active ? "page" : undefined}>
              {n.label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
