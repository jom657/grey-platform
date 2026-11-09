/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { agency: { findMany: jest.fn() } },
}));
jest.mock("@/lib/projects/provision", () => {
  class ProvisionError extends Error {
    constructor(message: string, public statusCode: number) {
      super(message);
    }
  }
  return { ProvisionError, provisionProject: jest.fn() };
});

import prisma from "@/lib/prisma";
import { provisionProject, ProvisionError } from "@/lib/projects/provision";
import { registerAgencyTools } from "@/lib/agencies/mcp-tools";

type Result = { content: { text: string }[]; isError?: boolean };
type Handler = (args: Record<string, unknown>) => Promise<Result>;
const handlers: Record<string, Handler> = {};
registerAgencyTools(
  {
    tool: (name: string, _d: string, _s: unknown, h: Handler) => {
      handlers[name] = h;
    },
  } as never,
  { id: "key1", createdBy: { id: "u-key", name: "Sam", email: "sam@x.com" } },
);

const provision = provisionProject as jest.Mock;
const body = (r: Result) => JSON.parse(r.content[0].text);

beforeEach(() => jest.clearAllMocks());

describe("list_agencies", () => {
  it("lists agencies with id, name and kind only", async () => {
    (prisma.agency.findMany as jest.Mock).mockResolvedValue([
      { id: "agency_magnet", name: "Magnet Marketing", kind: "HOUSE" },
      { id: "kogan", name: "Kogan LLC", kind: "WHITE_LABEL" },
    ]);
    const r = body(await handlers.list_agencies({}));
    expect(r.agencies).toHaveLength(2);
    const select = (prisma.agency.findMany as jest.Mock).mock.calls[0][0].select;
    expect(Object.keys(select).sort()).toEqual(["id", "kind", "name"]);
  });
});

describe("create_client_project", () => {
  it("creates a client project under the named agency", async () => {
    provision.mockResolvedValue({
      status: 201,
      data: { projectId: "p1", created: true, clientAccountId: "c1", agency: { id: "kogan", name: "Kogan LLC", kind: "WHITE_LABEL" } },
    });
    const r = body(
      await handlers.create_client_project({ agencyId: "kogan", businessName: "Acme", contactEmail: "jane@acme.com" }),
    );
    expect(provision.mock.calls[0][0]).toMatchObject({
      name: "Acme",
      agencyId: "kogan",
      kind: "CLIENT",
      clientEmail: "jane@acme.com",
    });
    expect(r).toMatchObject({ projectId: "p1", clientAccountId: "c1" });
    expect(r.clientContacted).toBe(false);
  });

  it("defaults the owner to the API key's creator", async () => {
    provision.mockResolvedValue({ status: 201, data: { projectId: "p1" } });
    await handlers.create_client_project({ agencyId: "kogan", businessName: "Acme" });
    expect(provision.mock.calls[0][0].ownerId).toBe("u-key");
  });

  it("uses an owner when one is given", async () => {
    provision.mockResolvedValue({ status: 201, data: { projectId: "p1" } });
    await handlers.create_client_project({ agencyId: "kogan", businessName: "Acme", ownerId: "u2" });
    expect(provision.mock.calls[0][0].ownerId).toBe("u2");
  });

  it("returns the helper's refusal as a tool error", async () => {
    provision.mockRejectedValue(new ProvisionError("Name the agency for this client", 400));
    const r = await handlers.create_client_project({ agencyId: "", businessName: "Acme" });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("Name the agency");
  });
});
