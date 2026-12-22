import type { MetadataRoute } from "next";

/** Para instalarla en el celu: "Agregar a la pantalla de inicio" la abre como app, sin la barra del navegador. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Alcancía",
    short_name: "Alcancía",
    description: "Tus finanzas, con Mercado Pago y WhatsApp",
    lang: "es-AR",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#0c0d0f",
    theme_color: "#0c0d0f",
    icons: [
      { src: "/icono-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icono-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icono-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "Anotar gasto", url: "/movimientos#anotar" },
      { name: "Chat", url: "/chat" },
    ],
  };
}
