const agencies: Record<string, { kind: string; features: string[]; replyToEmail: string | null }> = {};
const logins: { id: string; agencyId: string; accountEmail: string; status: string; createdAt: Date }[] = [];
const adsRows: Record<string, { status: string; managerCustomerId?: string }> = {};
const platformConnection = { email: "info@team.marketing" };

jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    agency: { findUnique: jest.fn(async ({ where }: { where: { id: string } }) => agencies[where.id] ?? null) },
    agencyGoogleLogin: {
      findFirst: jest.fn(async ({ where }: { where: { agencyId: string; status?: string } }) =>
        logins
          .filter((l) => l.agencyId === where.agencyId && (!where.status || l.status === where.status))
          .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())[0] ?? null),
    },
    agencyConnection: {
      findUnique: jest.fn(async ({ where }: { where: { agencyId_service: { agencyId: string } } }) =>
        adsRows[where.agencyId_service.agencyId] ?? null),
    },
  },
}));
jest.mock("@/lib/agencies/connections", () => ({
  getConnectionSecrets: jest.fn(async (agencyId: string) => {
    const r = adsRows[agencyId];
    if (!r || r.status !== "CONNECTED") throw new Error("no connection");
    return { managerCustomerId: r.managerCustomerId ?? "" };
  }),
}));

import { accessTargets, offeredAccessItems } from "../targets";

beforeEach(() => {
  for (const k of Object.keys(agencies)) delete agencies[k];
  for (const k of Object.keys(adsRows)) delete adsRows[k];
  logins.length = 0;
  agencies.A = { kind: "WHITE_LABEL", features: ["tool:analytics", "tool:content"], replyToEmail: " hello@agency-a.com " };
  agencies.B = { kind: "WHITE_LABEL", features: ["tool:analytics"], replyToEmail: null };
  logins.push({ id: "L1", agencyId: "A", accountEmail: "reports@agency-a.com", status: "CONNECTED", createdAt: new Date(1) });
  logins.push({ id: "L2", agencyId: "A", accountEmail: "later@agency-a.com", status: "CONNECTED", createdAt: new Date(2) });
});

test("agency A with a reporting login: GBP/GSC/GA/ADS show its email; WORDPRESS shows replyToEmail", async () => {
  const { targets } = await accessTargets("A");
  for (const k of ["GBP", "GSC", "GA", "ADS"] as const) {
    expect(targets[k]).toMatchObject({ kind: "email", email: "reports@agency-a.com", agencyLoginId: "L1" });
  }
  expect(targets.WORDPRESS).toEqual({ item: "WORDPRESS", kind: "email", email: "hello@agency-a.com" });
});

test("agency B with an own Ads manager: ADS is manager mode with that id", async () => {
  adsRows.B = { status: "CONNECTED", managerCustomerId: "1234567890" };
  const { targets } = await accessTargets("B");
  expect(targets.ADS).toEqual({ item: "ADS", kind: "manager", managerCustomerId: "1234567890" });
  expect(targets.WORDPRESS).toMatchObject({ kind: "waiting", agencyReason: "Set a client reply-to email" });
});

test("no reporting login: GBP/GSC/GA are waiting with \"Connect your Google reporting login\"", async () => {
  const { targets } = await accessTargets("B");
  for (const k of ["GBP", "GSC", "GA"] as const) {
    expect(targets[k]).toEqual({ item: k, kind: "waiting", agencyReason: "Connect your Google reporting login" });
  }
});

test("only BROKEN logins: waiting with the reconnect reason", async () => {
  logins.push({ id: "LB", agencyId: "B", accountEmail: "x@b.com", status: "BROKEN", createdAt: new Date(1) });
  const { targets } = await accessTargets("B");
  expect(targets.GA).toMatchObject({ kind: "waiting", agencyReason: "Reconnect your Google reporting login" });
});

test("BROKEN Ads connection: ADS waits, never email mode", async () => {
  adsRows.A = { status: "BROKEN", managerCustomerId: "1234567890" };
  const { targets } = await accessTargets("A");
  expect(targets.ADS).toEqual({ item: "ADS", kind: "waiting", agencyReason: "Reconnect your Google Ads manager" });
  expect(targets.GBP.kind).toBe("email");
});

test("Ads connection without a manager id waits", async () => {
  adsRows.A = { status: "CONNECTED", managerCustomerId: "" };
  expect((await accessTargets("A")).targets.ADS).toMatchObject({ kind: "waiting" });
});

test("the grey account is never a target", async () => {
  expect(platformConnection.email).toBeTruthy(); // grey account exists, agency B has no login
  const { targets } = await accessTargets("B");
  expect(JSON.stringify(targets)).not.toMatch(/team\.marketing/);
  expect(targets.GBP.kind).toBe("waiting");
});

test("offered follows features", async () => {
  expect((await accessTargets("B")).offered).toEqual(["GBP", "GSC", "GA", "ADS"]);
  expect((await accessTargets("A")).offered).toEqual(["GBP", "GSC", "GA", "ADS", "WORDPRESS"]);
  agencies.B.features = ["automation:blog-social"];
  expect((await accessTargets("B")).offered).toEqual(["WORDPRESS"]);
  agencies.B.kind = "HOUSE";
  agencies.B.features = ["tool:analytics"];
  // The house agency gets only what its features offer, like any agency.
  expect((await accessTargets("B")).offered).toEqual(["GBP", "GSC", "GA", "ADS"]);
});

test("offeredAccessItems matches accessTargets' offered list, with no secret read", async () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { getConnectionSecrets } = require("@/lib/agencies/connections");
  (getConnectionSecrets as jest.Mock).mockClear();
  expect(await offeredAccessItems("A")).toEqual((await accessTargets("A")).offered);
  expect(await offeredAccessItems("B")).toEqual(["GBP", "GSC", "GA", "ADS"]);
  expect(await offeredAccessItems("missing")).toEqual([]);
  expect(getConnectionSecrets).not.toHaveBeenCalled();
});
