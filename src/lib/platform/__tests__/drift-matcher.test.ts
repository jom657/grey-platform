import { isAllowedRawDrop } from "../../../../prisma/drift-matcher";

const objects = [
  { name: "task_search_idx", kind: "index", table: "Task" },
  { name: "audit_guard", kind: "trigger", table: "AuditLog" },
  { name: "fn.weird+name", kind: "function", table: "Task" },
] as const;

describe("isAllowedRawDrop", () => {
  it("allows dropping a registered index, trigger and function", () => {
    expect(isAllowedRawDrop('DROP INDEX "task_search_idx"', objects)).toBe(true);
    expect(isAllowedRawDrop('DROP TRIGGER "audit_guard" ON "AuditLog"', objects)).toBe(true);
    expect(isAllowedRawDrop('DROP FUNCTION "fn.weird+name"()', objects)).toBe(true);
  });
  it("reports unregistered objects, other statements and wrong kinds", () => {
    expect(isAllowedRawDrop('DROP INDEX "other_idx"', objects)).toBe(false);
    expect(isAllowedRawDrop('DROP INDEX "task_search_idx_2"', objects)).toBe(false);
    expect(isAllowedRawDrop('DROP TRIGGER "task_search_idx" ON "Task"', objects)).toBe(false);
    expect(isAllowedRawDrop('ALTER TABLE "Task" DROP COLUMN "x"', objects)).toBe(false);
    expect(isAllowedRawDrop('DROP INDEX "task_search_idx"', [])).toBe(false);
  });
});
