// The agency portal shows a client's Drive folder link (read-only), only for the
// agency's own clients: agency B never sees agency A's link, by id or in its list.
const ROWS = [
  {
    id: "cA",
    agencyId: "A",
    businessName: "Acme",
    status: "ACTIVE",
    clientDrive: "https://drive.google.com/drive/folders/folderA-client",
    project: { id: "pA", googleDriveFolderId: "folderA", onboarding: null },
  },
  {
    id: "cB",
    agencyId: "B",
    businessName: "Bravo",
    status: "ACTIVE",
    clientDrive: null,
    project: { id: "pB", googleDriveFolderId: null, onboarding: null },
  },
  {
    id: "cB2",
    agencyId: "B",
    businessName: "Bravo Two",
    status: "ACTIVE",
    clientDrive: "javascript:alert(1)",
    project: null,
  },
];

const tenantDb = jest.fn((agencyId: string) => {
  const own = ROWS.filter((r) => r.agencyId === agencyId);
  return {
    clientAccount: {
      findFirst: jest.fn(async ({ where }: { where: { id: string } }) => own.find((r) => r.id === where.id) ?? null),
      findMany: jest.fn(async () => own),
    },
  };
});
jest.mock("@/lib/tenant/db", () => ({ tenantDb: (id: string) => tenantDb(id) }));

import { getPortalClient, listPortalClients } from "@/lib/portal/clients";

beforeEach(() => jest.clearAllMocks());

it("shows the client's platform folder link to its own agency", async () => {
  const c = await getPortalClient("A", "cA");
  expect(c?.driveUrl).toBe("https://drive.google.com/drive/folders/folderA");
  expect(tenantDb).toHaveBeenCalledWith("A");
});

it("agency B can't read agency A's client or Drive link by id", async () => {
  await expect(getPortalClient("B", "cA")).resolves.toBeNull();
  const list = await listPortalClients("B");
  expect(JSON.stringify(list)).not.toContain("folderA");
  expect(tenantDb).toHaveBeenCalledWith("B");
  expect(tenantDb).not.toHaveBeenCalledWith("A");
});

it("no link when the client has none, and never a non-Drive link", async () => {
  expect((await getPortalClient("B", "cB"))?.driveUrl).toBeNull();
  expect((await getPortalClient("B", "cB2"))?.driveUrl).toBeNull();
});
