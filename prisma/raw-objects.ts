// Raw-SQL database objects that Prisma's schema cannot express (triggers,
// partial/expression indexes, functions). `prisma/check-drift.ts` allows
// exactly these to differ between prisma/migrations and schema.prisma.
// Later tasks register their objects here in the same commit as the migration.

export type RawObject = {
  name: string;
  kind: "trigger" | "index" | "function";
  table: string;
};

export const RAW_OBJECTS: readonly RawObject[] = [
  { name: "Project_name_trgm_idx", kind: "index", table: "Project" },
  { name: "ProjectTemplate_name_trgm_idx", kind: "index", table: "ProjectTemplate" },
  { name: "EmailTemplate_name_trgm_idx", kind: "index", table: "EmailTemplate" },
  // A3: completion maintained by the database.
  { name: "Task_dueDate_id_open_idx", kind: "index", table: "Task" },
  { name: "trg_task_completed_at", kind: "trigger", table: "Task" },
  { name: "task_set_completed_at", kind: "function", table: "Task" },
  { name: "trg_column_is_done", kind: "trigger", table: "Column" },
  { name: "column_sync_task_completed_at", kind: "function", table: "Column" },
  // A4: one OVERDUE notice per (user, task, dueDate).
  { name: "Notification_overdue_once_idx", kind: "index", table: "Notification" },
];
