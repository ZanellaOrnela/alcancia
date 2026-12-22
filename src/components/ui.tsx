import Link from "next/link";
import { formatMoney, type Currency } from "@/lib/money";
import { monthName, shiftMonth } from "@/lib/dates";

/** Monto con signo menos tipográfico (−) y números tabulares. */
export function Money({ cents, currency = "ARS", sign = false, className = "" }: { cents: number; currency?: Currency | string; sign?: boolean; className?: string }) {
  const text = formatMoney(Math.abs(cents), currency as Currency);
  const prefix = sign ? (cents > 0 ? "+" : cents < 0 ? "−" : "") : cents < 0 ? "−" : "";
  return <span className={`num whitespace-nowrap ${className}`}>{prefix}{text}</span>;
}

/** Monto grande: los centavos más chicos, como en las apps de banco. */
export function BigMoney({ cents, className = "" }: { cents: number; className?: string }) {
  const full = formatMoney(Math.abs(cents)).replace(/,00$/, "");
  const [int, dec] = full.split(",");
  return (
    <span className={`num whitespace-nowrap ${className}`}>
      {cents < 0 ? "−" : ""}
      {int}
      {dec && <span className="text-[0.5em] align-[0.6em] opacity-60">,{dec}</span>}
    </span>
  );
}

export function PageHeader({ title, kicker, children }: { title: string; kicker?: string; children?: React.ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-3 md:mb-8">
      <div>
        {kicker && <p className="rotulo mb-1">{kicker}</p>}
        <h1 className="display text-3xl leading-tight md:text-4xl">{title}</h1>
      </div>
      {children}
    </header>
  );
}

export function MonthNav({ month, basePath, current }: { month: string; basePath: string; current: string }) {
  const btn = "grid size-9 place-items-center rounded-full bg-hueso text-tinta-2 transition-colors hover:text-tinta";
  return (
    <nav aria-label="Cambiar de mes" className="flex items-center gap-2 text-sm">
      <Link className={btn} href={`${basePath}?mes=${shiftMonth(month, -1)}`} aria-label="Mes anterior">‹</Link>
      <span className="min-w-28 text-center font-medium first-letter:uppercase">{monthName(month)}</span>
      <Link className={btn} href={`${basePath}?mes=${shiftMonth(month, 1)}`} aria-label="Mes siguiente">›</Link>
      {month !== current && (
        <Link className="enlace ml-1 text-sm" href={basePath}>Hoy</Link>
      )}
    </nav>
  );
}

export function Bar({ ratio, color = "var(--text-2)" }: { ratio: number; color?: string }) {
  const pct = Math.max(0, Math.min(1, ratio)) * 100;
  return (
    <div className="barra" role="presentation">
      <span style={{ width: `${pct}%`, background: color }} />
    </div>
  );
}

export function levelColor(level: string): string {
  return level === "excedido" ? "var(--neg-fill)" : level === "atencion" ? "var(--warn)" : "var(--text-2)";
}

export function Section({ title, aside, children, className = "" }: { title: string; aside?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`hoja p-5 md:p-6 ${className}`}>
      <div className="mb-4 flex items-baseline justify-between gap-4">
        <h2 className="display text-lg">{title}</h2>
        {aside && <div className="text-sm">{aside}</div>}
      </div>
      {children}
    </section>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="max-w-prose py-4 text-sm leading-relaxed text-gris">{children}</p>;
}

/** Círculo con la inicial de la categoría, como en las apps de banco. */
export function Avatar({ name, tone = "neutral" }: { name: string | null; tone?: "neutral" | "pos" }) {
  const letter = (name ?? "·").trim().charAt(0).toUpperCase() || "·";
  return (
    <span aria-hidden className={`grid size-10 shrink-0 place-items-center rounded-full text-sm font-semibold ${tone === "pos" ? "bg-menta/20 text-menta-honda" : "bg-hueso text-tinta-2"}`}>
      {letter}
    </span>
  );
}
