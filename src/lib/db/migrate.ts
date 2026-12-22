import { sql } from "drizzle-orm";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Db } from "./client";
import { rows } from "./rows";

/** Aplica en orden los archivos .sql de /migrations que todavía no corrieron. */
export async function runMigrations(db: Db, dir = join(process.cwd(), "migrations")): Promise<string[]> {
  await db.execute(
    sql.raw(`CREATE TABLE IF NOT EXISTS _migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`),
  );
  const done = await db.execute<{ name: string }>(sql.raw(`SELECT name FROM _migrations`));
  const doneNames = new Set(rows<{ name: string }>(done).map((r) => r.name));
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  const applied: string[] = [];
  for (const file of files) {
    if (doneNames.has(file)) continue;
    const content = readFileSync(join(dir, file), "utf8");
    const statements = splitStatements(content);
    await db.transaction(async (tx) => {
      for (const statement of statements) await tx.execute(sql.raw(statement));
      await tx.execute(sql`INSERT INTO _migrations (name) VALUES (${file})`);
    });
    applied.push(file);
  }
  return applied;
}

export function splitStatements(content: string): string[] {
  return content
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
    .split(/;\s*(?:\n|$)/)
    .map((s) => s.trim())
    .filter(Boolean);
}
