import { describe, expect, it } from "vitest";
import { DEFAULT_THEME, parseTheme, THEME_FONTS, THEMES } from "@/lib/theme";

describe("temas", () => {
  it("acepta solo temas conocidos", () => {
    expect(parseTheme("nube")).toBe("nube");
    expect(parseTheme("bosque")).toBe("bosque");
    expect(parseTheme("<script>")).toBe(DEFAULT_THEME);
    expect(parseTheme(undefined)).toBe("grafito");
  });
  it("cada tema tiene su fuente", () => {
    for (const t of THEMES) expect(THEME_FONTS[t.id]).toMatch(/^family=/);
  });
});
