import type { Account, Category } from "@/lib/db/schema";

export function AccountSelect({ accounts, name = "accountId", defaultValue, label = "Cuenta" }: { accounts: Account[]; name?: string; defaultValue?: number | null; label?: string }) {
  return (
    <div>
      <label className="etiqueta" htmlFor={name}>{label}</label>
      <select id={name} name={name} className="campo" defaultValue={defaultValue ?? ""}>
        <option value="">—</option>
        {accounts.map((a) => (
          <option key={a.id} value={a.id}>{a.name}</option>
        ))}
      </select>
    </div>
  );
}

export function CategorySelect({
  categories,
  kinds = ["gasto", "ingreso"],
  name = "categoryId",
  defaultValue,
}: {
  categories: Category[];
  kinds?: ("gasto" | "ingreso")[];
  name?: string;
  defaultValue?: number | null;
}) {
  return (
    <div>
      <label className="etiqueta" htmlFor={name}>Categoría</label>
      <select id={name} name={name} className="campo" defaultValue={defaultValue ?? ""}>
        <option value="">Que la adivine por el detalle</option>
        {kinds.map((k) => (
          <optgroup key={k} label={k === "gasto" ? "Gastos" : "Ingresos"}>
            {categories.filter((c) => c.kind === k).map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </optgroup>
        ))}
      </select>
    </div>
  );
}

export function CurrencySelect({ compact = false, defaultValue = "ARS" }: { compact?: boolean; defaultValue?: string }) {
  return (
    <div>
      <label className="etiqueta" htmlFor="currency">Moneda</label>
      <select id="currency" name="currency" className={`campo ${compact ? "w-24 text-lg" : ""}`} defaultValue={defaultValue}>
        <option value="ARS">{compact ? "ARS" : "Pesos"}</option>
        <option value="USD">{compact ? "USD" : "Dólares"}</option>
      </select>
    </div>
  );
}
