import Link from "next/link";
import { formatMoney, type Currency } from "@/lib/money";
import { monthName, shiftMonth } from "@/lib/dates";

/** Monto con signo menos tipográfico (−) y números tabulares. */
export function Money({ cents, currency = "ARS", sign = false, className = "" }: { cents: number; currency?: Currency | string; sign?: boolean; className?: string }) {
  const text = formatMoney(Math.abs(cents), currency as Currency);
  const prefix = sign ? (cents > 0 ? "+ " : cents < 0 ? "− " : "") : cents < 0 ? "− " : "";
  return <span className={`num whitespace-nowrap ${className}`}>{prefix}{text}</span>;
}

export function PageHeader({ title, kicker, children }: { title: string; kicker?: string; children?: React.ReactNode }) {
  return (
    <header className="mb-10 flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
      <div>
        {kicker && <p className="rotulo mb-1">{kicker}</p>}
        <h1 className="serif text-4xl leading-[1.05] md:text-5xl">{title}</h1>
      </div>
      {children}
    </header>
  );
}

export function MonthNav({ month, basePath, current }: { month: string; basePath: string; current: string }) {
  return (
    <nav aria-label="Cambiar de mes" className="flex items-center gap-1 text-sm">
      <Link className="rounded px-2 py-1 text-gris transition-colors hover:bg-hueso hover:text-tinta" href={`${basePath}?mes=${shiftMonth(month, -1)}`} aria-label="Mes anterior">
        ←
      </Link>
      <span className="min-w-32 text-center first-letter:uppercase">{monthName(month)}</span>
      <Link className="rounded px-2 py-1 text-gris transition-colors hover:bg-hueso hover:text-tinta" href={`${basePath}?mes=${shiftMonth(month, 1)}`} aria-label="Mes siguiente">
        →
      </Link>
      {month !== current && (
        <Link className="enlace ml-2 text-gris" href={basePath}>
          volver a hoy
        </Link>
      )}
    </nav>
  );
}

export function Bar({ ratio, color = "var(--color-tinta)" }: { ratio: number; color?: string }) {
  const pct = Math.max(0, Math.min(1, ratio)) * 100;
  return (
    <div className="barra" role="presentation">
      <span style={{ width: `${pct}%`, background: color }} />
    </div>
  );
}

export function levelColor(level: string): string {
  return level === "excedido" ? "var(--color-coral)" : level === "atencion" ? "var(--color-durazno)" : "var(--color-tinta-2)";
}

export function Section({ title, aside, children, className = "" }: { title: string; aside?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={className}>
      <div className="mb-4 flex items-baseline justify-between gap-4 border-b border-linea pb-2">
        <h2 className="serif text-xl">{title}</h2>
        {aside && <div className="text-sm">{aside}</div>}
      </div>
      {children}
    </section>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="max-w-prose py-6 text-sm leading-relaxed text-gris">{children}</p>;
}
