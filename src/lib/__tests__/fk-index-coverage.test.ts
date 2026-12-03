// Every foreign key must have a plain (non-partial, non-expression) index whose
// leading columns equal the FK's columns in order. Queries the real catalog, so it
// runs only when TENANT_TEST_DATABASE_URL is set (npm run test:fk-indexes).
import { Pool } from "pg";
import { assertPlatformDatabase } from "@/lib/platform/db-guard";

const URL_ = process.env.TENANT_TEST_DATABASE_URL;
const run = URL_ ? describe : describe.skip;

// Prisma's implicit many-to-many join tables ("A","B" columns) get a unique (A,B)
// index and an index on B, never on A alone; (A,B) covers A. Nothing to allow-list
// unless the query below reports them.
const ALLOW_LIST: string[] = [];

run("foreign key index coverage", () => {
  it("every foreign key has a plain index led by its columns", async () => {
    assertPlatformDatabase(URL_);
    const pool = new Pool({ connectionString: URL_ });
    try {
      const { rows } = await pool.query<{ table: string; constraint: string; cols: string[] }>(`
        SELECT c.conrelid::regclass::text AS "table", c.conname AS "constraint",
               (SELECT array_agg(a.attname::text ORDER BY k.ord)
                  FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord)
                  JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum) AS cols
          FROM pg_constraint c
          JOIN pg_class t ON t.oid = c.conrelid
          JOIN pg_namespace n ON n.oid = t.relnamespace
         WHERE c.contype = 'f' AND n.nspname = 'public' AND t.relname <> '_prisma_migrations'
           AND NOT EXISTS (
             SELECT 1 FROM pg_index i
              WHERE i.indrelid = c.conrelid AND i.indpred IS NULL AND i.indexprs IS NULL
                AND (SELECT array_agg(a.attname::text ORDER BY k.ord)
                       FROM unnest(i.indkey::int2[]) WITH ORDINALITY AS k(attnum, ord)
                       JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
                      WHERE k.ord <= cardinality(c.conkey)) = (
                     SELECT array_agg(a.attname::text ORDER BY k.ord)
                       FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord)
                       JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum))
         ORDER BY 1, 2`);
      const missing = rows
        .map((r) => `${r.table}(${r.cols.join(",")}) [${r.constraint}]`)
        .filter((s) => !ALLOW_LIST.some((a) => s.includes(a)));
      expect(missing).toEqual([]);
    } finally {
      await pool.end();
    }
  });
});
