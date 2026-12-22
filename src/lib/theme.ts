export const THEMES = [
  { id: "grafito", name: "Grafito", description: "Oscuro con acento lima" },
  { id: "nube", name: "Nube", description: "Claro con acento azul" },
  { id: "bosque", name: "Bosque", description: "Claro con bloques verde profundo" },
] as const;

export type ThemeId = (typeof THEMES)[number]["id"];
export const DEFAULT_THEME: ThemeId = "grafito";
export const THEME_COOKIE = "alcancia_tema";

export function parseTheme(value: string | undefined): ThemeId {
  return THEMES.some((t) => t.id === value) ? (value as ThemeId) : DEFAULT_THEME;
}

export const THEME_FONTS: Record<ThemeId, string> = {
  grafito: "family=Geist:wght@400;500;600;700",
  nube: "family=Manrope:wght@400;500;600;700;800",
  bosque: "family=Plus+Jakarta+Sans:wght@400;500;600;700;800",
};

export const THEME_COLOR: Record<ThemeId, string> = { grafito: "#0c0d0f", nube: "#f3f4f6", bosque: "#eef0ea" };
