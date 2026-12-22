import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { configReport } from "@/lib/env";
import { parseTheme, THEME_COLOR, THEME_COOKIE, THEME_FONTS } from "@/lib/theme";
import "./globals.css";

export const metadata: Metadata = {
  title: "Alcancía",
  description: "Finanzas personales con Mercado Pago y WhatsApp",
  robots: { index: false, follow: false },
  appleWebApp: { capable: true, title: "Alcancía", statusBarStyle: "default" },
  icons: { apple: "/apple-touch-icon.png" },
};

export async function generateViewport(): Promise<Viewport> {
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);
  return { themeColor: THEME_COLOR[theme], width: "device-width", initialScale: 1, viewportFit: "cover" };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const report = configReport();
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);
  return (
    <html lang="es-AR" data-theme={theme}>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link rel="stylesheet" href={`https://fonts.googleapis.com/css2?${THEME_FONTS[theme]}&display=swap`} />
      </head>
      <body className="min-h-dvh">{report.core.ok ? children : <ConfigMissing problems={report.core.problems} />}</body>
    </html>
  );
}

/** Si falta configuración, la app no abre (no hay forma de entrar). Solo mostramos qué variables faltan. */
function ConfigMissing({ problems }: { problems: string[] }) {
  return (
    <main className="mx-auto max-w-lg px-6 py-16">
      <h1 className="display text-4xl">Falta configuración</h1>
      <p className="mt-3 leading-relaxed text-gris">La app está cerrada hasta que cargues estas variables de entorno (mirá la guía de instalación):</p>
      <ul className="mt-4 list-disc space-y-1 pl-6 text-sm">
        {problems.map((p) => (
          <li key={p}>{p.split(":")[0]}</li>
        ))}
      </ul>
    </main>
  );
}
