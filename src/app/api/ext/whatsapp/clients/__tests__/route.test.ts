/**
 * @jest-environment node
 */
jest.mock("@/lib/api-auth", () => ({
  validateApiKeyDetails: jest.fn(),
  unauthorizedResponse: () => new Response(null, { status: 401 }),
}));

jest.mock("@/lib/whatsapp/agent-send", () => ({
  listClientsWithWhatsapp: jest.fn(),
}));

import { GET } from "../route";
import { validateApiKeyDetails } from "@/lib/api-auth";
import { listClientsWithWhatsapp } from "@/lib/whatsapp/agent-send";

const authMock = validateApiKeyDetails as jest.Mock;
const listMock = listClientsWithWhatsapp as jest.Mock;

function req(headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/api/ext/whatsapp/clients", {
    method: "GET",
    headers,
  });
}

beforeEach(() => {
  authMock.mockReset();
  listMock.mockReset();
});

describe("GET /api/ext/whatsapp/clients", () => {
  it("returns 401 without valid bearer", async () => {
    authMock.mockResolvedValue(null);
    const res = await GET(req());
    expect(res.status).toBe(401);
    expect(listMock).not.toHaveBeenCalled();
  });

  it("returns the client list on happy path", async () => {
    authMock.mockResolvedValue({
      id: "k1",
      createdBy: { id: "u1", name: "A", email: "a@x.com" },
    });
    listMock.mockResolvedValue([
      {
        clientId: "cln1",
        clientName: "Acme",
        projectId: "prj1",
        projectName: "Acme SEO",
        groupName: "Acme Support",
        groupJid: "A@g.us",
        provider: "whapi",
      },
    ]);
    const res = await GET(req());
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toEqual({
      ok: true,
      clients: [
        {
          clientId: "cln1",
          clientName: "Acme",
          projectId: "prj1",
          projectName: "Acme SEO",
          groupName: "Acme Support",
          groupJid: "A@g.us",
          provider: "whapi",
        },
      ],
    });
  });

  it("returns empty array when nothing linked", async () => {
    authMock.mockResolvedValue({
      id: "k1",
      createdBy: { id: "u1", name: "A", email: "a@x.com" },
    });
    listMock.mockResolvedValue([]);
    const res = await GET(req());
    const json = await res.json();
    expect(json).toEqual({ ok: true, clients: [] });
  });
});
