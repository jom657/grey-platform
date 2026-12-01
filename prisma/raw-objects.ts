// Raw-SQL database objects that Prisma's schema cannot express (triggers,
// partial/expression indexes, functions). `prisma/check-drift.ts` allows
// exactly these to differ between prisma/migrations and schema.prisma.
// Later tasks register their objects here in the same commit as the migration.

export type RawObject = {
  name: string;
  kind: "trigger" | "index" | "function";
  table: string;
};

export const RAW_OBJECTS: readonly RawObject[] = [];
