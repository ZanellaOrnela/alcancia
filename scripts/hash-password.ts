import { createInterface } from "node:readline/promises";
import { hashPassword } from "../src/lib/auth/password";

// Uso: npm run hash-password   (te pide la contraseña sin mostrarla en el historial)
const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
const password = (await rl.question("Contraseña nueva (mínimo 10 caracteres): ")).trim();
rl.close();
try {
  const hash = hashPassword(password);
  console.log("\nCopiá esto como APP_PASSWORD_HASH:\n");
  console.log(hash);
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}
