import { describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { makeTestDb } from "./helpers";
import { runMigrations, splitStatements } from "@/lib/db/migrate";
import { rows } from "@/lib/db/rows";

describe("migraciones", () => {
  it("son idempotentes y dejan RLS activado", async () => {
    const db = await makeTestDb();
    expect(await runMigrations(db)).toEqual([]);
    const r = rows<{ relname: string; relrowsecurity: boolean }>(
      await db.execute(sql`SELECT relname, relrowsecurity FROM pg_class WHERE relname IN ('transactions', 'settings', 'messages')`),
    );
    expect(r).toHaveLength(3);
    expect(r.every((x) => x.relrowsecurity)).toBe(true);
  });
  it("separa sentencias e ignora comentarios", () => {
    expect(splitStatements("-- hola\nSELECT 1;\nSELECT 2;\n")).toEqual(["SELECT 1", "SELECT 2"]);
  });
});
