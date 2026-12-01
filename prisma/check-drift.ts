// CI drift check: the migrations folder must produce exactly the schema in
// schema.prisma. Raw-SQL objects Prisma can't model are registered in
// prisma/raw-objects.ts; their DDL appears in migrations but not in the
// datamodel, so a diff line that drops one of them is allowed.
import "dotenv/config";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { assertPlatformDatabase } from "../src/lib/platform/db-guard";
import { RAW_OBJECTS } from "./raw-objects";

assertPlatformDatabase(process.env.DATABASE_URL);
assertPlatformDatabase(process.env.SHADOW_DATABASE_URL);

const prismaBin = path.join(process.cwd(), "node_modules", "prisma", "build", "index.js");
const res = spawnSync(
  process.execPath,
  [
    prismaBin, "migrate", "diff",
    "--from-migrations", "prisma/migrations",
    "--to-schema", "prisma/schema.prisma",
    "--script",
  ],
  { encoding: "utf8", env: process.env },
);
if (res.status !== 0) {
  console.error(res.stdout, res.stderr);
  process.exit(1);
}

// Keep only statements that are not just dropping a registered raw object.
const statements = res.stdout
  .split(/;\s*\n/)
  .map((s) => s.replace(/^\s*(--.*\n)+/gm, "").trim())
  .filter(Boolean)
  .filter((stmt) => {
    return !RAW_OBJECTS.some(
      (o) => new RegExp(`^DROP\s+(INDEX|TRIGGER|FUNCTION)\b[^\n]*"?${o.name}"?`, "i").test(stmt),
    );
  })
  .filter((s) => !/^-- This is an empty migration\.?$/i.test(s));

if (statements.length > 0) {
  console.error("Schema drift between prisma/migrations and prisma/schema.prisma:\n");
  console.error(statements.join(";\n\n") + ";");
  process.exit(1);
}
console.log(`No schema drift (${RAW_OBJECTS.length} registered raw objects allowed).`);
