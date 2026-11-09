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
  default: { user: { findUnique: jest.fn(async () => ({ role: "ADMIN" })) } },
}));
jest.mock("@/lib/agencies/scope", () => ({ getAgencyScope: jest.fn(async () => "a1") }));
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

import AdminLayout from "@/app/(dashboard)/admin/layout";
import AgentsLayout from "@/app/(dashboard)/agents/layout";
import BillingPage from "@/app/(dashboard)/analytics/billing/page";
import { CompanyOnlyPage } from "@/components/shared/CompanyOnlyPage";
import { scopeIsWhiteLabel } from "@/lib/agencies/features";
import prisma from "@/lib/prisma";

const whiteLabel = scopeIsWhiteLabel as jest.Mock;
const findUser = prisma.user.findUnique as jest.Mock;
const child = "page";
const billingProps = { searchParams: Promise.resolve({}) };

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

  it("a non-admin still leaves Settings rather than seeing the screen", async () => {
    findUser.mockResolvedValue({ role: "MEMBER" });
    await expect(AdminLayout({ children: child })).rejects.toThrow("redirect:/dashboard");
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
});
