import Link from "next/link";
import { formatMoney, type Currency } from "@/lib/money";
import { monthName, shiftMonth } from "@/lib/dates";

export function Money({ cents, currency = "ARS", sign = false, className = "" }: { cents: number; currency?: Currency | string; sign?: boolean; className?: string }) {
  const text = formatMoney(Math.abs(cents), currency as Currency);
  const prefix = sign ? (cents > 0 ? "+" : cents < 0 ? "−" : "") : cents < 0 ? "−" : "";
  return <span className={`tabular-nums ${className}`}>{prefix}{text}</span>;
}

export function PageHeader({ title, subtitle, children }: { title: string; subtitle?: string; children?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-3xl font-bold">{title}</h1>
        {subtitle && <p className="mt-1 text-gris">{subtitle}</p>}
      </div>
      {children}
    </div>
  );
}

export function MonthNav({ month, basePath, current }: { month: string; basePath: string; current: string }) {
  return (
    <div className="flex items-center gap-2">
      <Link className="btn btn-ghost px-3" href={`${basePath}?mes=${shiftMonth(month, -1)}`} aria-label="Mes anterior">←</Link>
      <span className="min-w-36 text-center font-display font-semibold capitalize">{monthName(month)}</span>
      <Link className="btn btn-ghost px-3" href={`${basePath}?mes=${shiftMonth(month, 1)}`} aria-label="Mes siguiente">→</Link>
      {month !== current && (
        <Link className="text-sm underline text-gris" href={basePath}>hoy</Link>
      )}
    </div>
  );
}

export function Bar({ ratio, color = "var(--color-mostaza)" }: { ratio: number; color?: string }) {
  const pct = Math.max(0, Math.min(1, ratio)) * 100;
  return (
    <div className="bar" role="presentation">
      <span style={{ width: `${pct}%`, background: color }} />
    </div>
  );
}

export function levelColor(level: string): string {
  return level === "excedido" ? "var(--color-terracota)" : level === "atencion" ? "var(--color-mostaza)" : "var(--color-oliva)";
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-xl border border-dashed border-borde p-4 text-center text-sm text-gris">{children}</p>;
}

export function Stat({ label, cents, tone }: { label: string; cents: number; tone?: "pos" | "neg" | "neutral" }) {
  const color = tone === "pos" ? "text-oliva" : tone === "neg" ? "text-terracota" : "";
  return (
    <div className="card">
      <p className="text-sm text-gris">{label}</p>
      <p className={`mt-1 font-display text-2xl font-bold ${color}`}><Money cents={cents} /></p>
    </div>
  );
}
