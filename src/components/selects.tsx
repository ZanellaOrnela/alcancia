import type { Account, Category } from "@/lib/db/schema";

export function AccountSelect({ accounts, name = "accountId", defaultValue, label = "Cuenta" }: { accounts: Account[]; name?: string; defaultValue?: number | null; label?: string }) {
  return (
    <div>
      <label className="label" htmlFor={name}>{label}</label>
      <select id={name} name={name} className="input" defaultValue={defaultValue ?? ""}>
        <option value="">—</option>
        {accounts.map((a) => (
          <option key={a.id} value={a.id}>{a.name}</option>
        ))}
      </select>
    </div>
  );
}

export function CategorySelect({ categories, kinds = ["gasto", "ingreso"], name = "categoryId" }: { categories: Category[]; kinds?: ("gasto" | "ingreso")[]; name?: string }) {
  return (
    <div>
      <label className="label" htmlFor={name}>Categoría</label>
      <select id={name} name={name} className="input" defaultValue="">
        <option value="">Adivinar por la descripción</option>
        {kinds.map((k) => (
          <optgroup key={k} label={k === "gasto" ? "Gastos" : "Ingresos"}>
            {categories.filter((c) => c.kind === k).map((c) => (
              <option key={c.id} value={c.id}>{c.emoji} {c.name}</option>
            ))}
          </optgroup>
        ))}
      </select>
    </div>
  );
}

export function CurrencySelect() {
  return (
    <div>
      <label className="label" htmlFor="currency">Moneda</label>
      <select id="currency" name="currency" className="input" defaultValue="ARS">
        <option value="ARS">Pesos</option>
        <option value="USD">Dólares</option>
      </select>
    </div>
  );
}
