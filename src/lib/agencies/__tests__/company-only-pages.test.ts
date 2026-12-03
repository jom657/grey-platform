/**
 * @jest-environment node
 */
import type { ReactElement } from "react";

jest.mock("next/navigation", () => ({
  redirect: jest.fn((to: string) => {
    throw new Error(`redirect:${to}`);
  }),
  useRouter: jest.fn(),
}));
jest.mock("@/lib/auth", () => ({ auth: jest.fn(async () => ({ user: { id: "u1" } })) }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    user: { findUnique: jest.fn(async () => ({ role: "ADMIN" })), findMany: jest.fn(async () => []) },
    department: { findMany: jest.fn(async () => []) },
    project: { findMany: jest.fn(async () => []), count: jest.fn(async () => 0) },
    task: { groupBy: jest.fn(async () => []) },
  },
}));
jest.mock("@/lib/agencies/scope", () => ({
  getAgencyScope: jest.fn(async () => "a1"),
  projectScopeWhere: jest.fn(() => ({})),
}));
jest.mock("@/actions/tasks", () => ({ getMyTasks: jest.fn(async () => ({ items: [], nextCursor: null, total: 0 })) }));
jest.mock("@/components/board/my-tasks-board", () => ({ MyTasksBoard: () => null }));
jest.mock("@/components/task/task-modal", () => ({ TaskModal: () => null }));
jest.mock("@/components/project/create-project-modal", () => ({ CreateProjectModal: () => null }));
jest.mock("@/components/project/projects-table", () => ({ ProjectsTable: () => null }));
jest.mock("@/lib/agencies/features", () => ({ scopeIsWhiteLabel: jest.fn() }));
jest.mock("@/actions/agencies", () => ({ setAgencyScope: jest.fn() }));
jest.mock("@/lib/agents/auth", () => ({ requireAdmin: jest.fn() }));
jest.mock("@/lib/stripe/client", () => ({ isStripeConfigured: () => false }));
jest.mock("@/actions/stripe", () => ({
  getBillingPortfolio: jest.fn(),
  getClientBillingDetail: jest.fn(),
  listStripeAccounts: jest.fn(),
}));
jest.mock("@/actions/clients", () => ({ listClientAccounts: jest.fn() }));
jest.mock("@/components/analytics/billing/BillingKpis", () => ({ BillingKpis: () => null }));
jest.mock("@/components/analytics/billing/BillingWorkspace", () => ({ BillingWorkspace: () => null }));
jest.mock("@/components/analytics/billing/ClientBillingDetail", () => ({ ClientBillingDetailPanel: () => null }));

import AdminLayout from "@/app/(dashboard)/admin/(admin-only)/layout";
import AgenciesLayout from "@/app/(dashboard)/admin/agencies/layout";
import AgentsLayout from "@/app/(dashboard)/agents/layout";
import BillingPage from "@/app/(dashboard)/analytics/billing/page";
import MyTasksPage from "@/app/(dashboard)/my-tasks/page";
import ProjectsPage from "@/app/(dashboard)/projects/page";
import TemplatesLayout from "@/app/(dashboard)/templates/layout";
import { CompanyOnlyPage } from "@/components/shared/CompanyOnlyPage";
import { scopeIsWhiteLabel } from "@/lib/agencies/features";
import prisma from "@/lib/prisma";

const whiteLabel = scopeIsWhiteLabel as jest.Mock;
const findUser = prisma.user.findUnique as jest.Mock;
const child = "page";
const billingProps = { searchParams: Promise.resolve({}) };
const taskProps = { searchParams: Promise.resolve({}) };

const ENV = process.env.AGENTS_MODULE_ENABLED;

beforeEach(() => {
  jest.clearAllMocks();
  findUser.mockResolvedValue({ role: "ADMIN" });
  process.env.AGENTS_MODULE_ENABLED = "true";
});
afterAll(() => {
  process.env.AGENTS_MODULE_ENABLED = ENV;
});

describe("viewing a white-label agency", () => {
  beforeEach(() => whiteLabel.mockResolvedValue(true));

  it("Settings pages show the switch screen", async () => {
    const el = (await AdminLayout({ children: child })) as ReactElement;
    expect(el.type).toBe(CompanyOnlyPage);
  });

  it("Agents pages show the switch screen", async () => {
    const el = (await AgentsLayout({ children: child })) as ReactElement;
    expect(el.type).toBe(CompanyOnlyPage);
  });

  it("Billing shows the switch screen", async () => {
    const el = (await BillingPage(billingProps)) as ReactElement;
    expect(el.type).toBe(CompanyOnlyPage);
  });

  it("My Tasks shows the switch screen", async () => {
    const el = (await MyTasksPage(taskProps)) as ReactElement;
    expect(el.type).toBe(CompanyOnlyPage);
  });

  it("the Projects list shows the switch screen", async () => {
    const el = (await ProjectsPage()) as ReactElement;
    expect(el.type).toBe(CompanyOnlyPage);
  });

  it("Templates show the switch screen", async () => {
    const el = (await TemplatesLayout({ children: child })) as ReactElement;
    expect(el.type).toBe(CompanyOnlyPage);
  });

  it("a non-admin still leaves Settings rather than seeing the screen", async () => {
    findUser.mockResolvedValue({ role: "MEMBER" });
    await expect(AdminLayout({ children: child })).rejects.toThrow("redirect:/dashboard");
  });
});

describe("Agencies settings", () => {
  beforeEach(() => whiteLabel.mockResolvedValue(false));

  it("open for every team role", async () => {
    for (const role of ["ADMIN", "MANAGER", "MEMBER"]) {
      findUser.mockResolvedValue({ role });
      const el = (await AgenciesLayout({ children: child })) as ReactElement;
      expect(el.type).not.toBe(CompanyOnlyPage);
    }
  });

  it("send a client away", async () => {
    findUser.mockResolvedValue({ role: "CLIENT" });
    await expect(AgenciesLayout({ children: child })).rejects.toThrow("redirect:/dashboard");
  });

  it("stay open while viewing a white-label agency (Agencies is a primary menu item)", async () => {
    whiteLabel.mockResolvedValue(true);
    findUser.mockResolvedValue({ role: "MEMBER" });
    const el = (await AgenciesLayout({ children: child })) as ReactElement;
    expect(el.type).not.toBe(CompanyOnlyPage);
  });
});

describe("viewing Magnet or all agencies", () => {
  beforeEach(() => whiteLabel.mockResolvedValue(false));

  it("Settings pages open", async () => {
    const el = (await AdminLayout({ children: child })) as ReactElement;
    expect(el.type).not.toBe(CompanyOnlyPage);
  });

  it("Agents pages open", async () => {
    const el = (await AgentsLayout({ children: child })) as ReactElement;
    expect(el.type).not.toBe(CompanyOnlyPage);
  });

  it("Billing opens", async () => {
    const el = (await BillingPage(billingProps)) as ReactElement;
    expect(el.type).not.toBe(CompanyOnlyPage);
  });

  it("My Tasks opens", async () => {
    const el = (await MyTasksPage(taskProps)) as ReactElement;
    expect(el.type).not.toBe(CompanyOnlyPage);
  });

  it("the Projects list opens", async () => {
    const el = (await ProjectsPage()) as ReactElement;
    expect(el.type).not.toBe(CompanyOnlyPage);
  });

  it("Templates open", async () => {
    const el = await TemplatesLayout({ children: child });
    expect(el).toBe(child);
  });
});
