// tenantDb's include/select may only walk relations that stay inside the
// scoped client: a model's own parent link and its direct children. Platform
// models are never reachable; catalog models give scalars only.
import { assertSafeRelations } from "@/lib/tenant/relations";
import { TenantModelError } from "@/lib/tenant/model-paths";

describe("assertSafeRelations", () => {
  it.each([
    ["ClientAccount", { include: { agency: true } }],
    ["ClientAccount", { include: { websiteBuilds: true } }],
    ["ClientAccount", { include: { agency: { include: { connections: true } } } }],
    ["Task", { include: { creator: true } }],
    ["Task", { select: { id: true, creator: { select: { email: true } } } }],
    ["Automation", { include: { clients: true } }],
    ["AutomationClient", { select: { automation: { include: { clients: true } } } }],
    ["AutomationClient", { select: { automation: { select: { clients: true } } } }],
    ["Task", { select: { _count: true } }],
    ["ProjectMessage", { include: { replyTo: true } }],
  ])("refuses %s %j", (model, args) => {
    expect(() => assertSafeRelations(model, args)).toThrow(TenantModelError);
  });

  it.each([
    ["ClientAccount", { include: { project: { include: { tasks: true } } } }],
    ["ClientAccount", { select: { id: true, project: { select: { id: true, onboarding: { select: { progressPct: true } } } } } }],
    ["Task", { include: { project: { include: { clientAccount: true } } } }],
    ["AutomationClient", { select: { enabled: true, automation: { select: { key: true, name: true } } } }],
    ["Comment", { include: { task: true } }],
    ["Automation", { select: { key: true, name: true } }],
    ["Task", { where: { title: "x" } }],
  ])("allows %s %j", (model, args) => {
    expect(() => assertSafeRelations(model, args)).not.toThrow();
  });
});
