/**
 * @jest-environment node
 */
import { validateApiKeyDetails } from "../api-auth";

jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    agentAccessKey: {
      findUnique: jest.fn(),
      update: jest.fn(async () => ({})),
    },
  },
}));

import prisma from "@/lib/prisma";
const findMock = prisma.agentAccessKey.findUnique as jest.Mock;

function req(headers: Record<string, string> = {}, url = "http://localhost/x"): Request {
  return new Request(url, { headers });
}

beforeEach(() => findMock.mockReset());

describe("validateApiKeyDetails", () => {
  it("returns key details on valid bearer header", async () => {
    findMock.mockResolvedValue({
      id: "k1",
      createdBy: { id: "u1", name: "Alice", email: "alice@test.com" },
    });
    const result = await validateApiKeyDetails(
      req({ authorization: "Bearer secret-key" })
    );
    expect(result).toEqual({
      id: "k1",
      createdBy: { id: "u1", name: "Alice", email: "alice@test.com" },
    });
  });

  it("returns null when Authorization header is missing", async () => {
    const result = await validateApiKeyDetails(req());
    expect(result).toBeNull();
    expect(findMock).not.toHaveBeenCalled();
  });

  it("returns null when Authorization is not Bearer", async () => {
    const result = await validateApiKeyDetails(
      req({ authorization: "Basic abc" })
    );
    expect(result).toBeNull();
    expect(findMock).not.toHaveBeenCalled();
  });

  it("accepts key via ?api_key= query fallback", async () => {
    findMock.mockResolvedValue({
      id: "k1",
      createdBy: { id: "u1", name: null, email: "alice@test.com" },
    });
    const result = await validateApiKeyDetails(
      req({}, "http://localhost/x?api_key=fallback-key")
    );
    expect(result?.id).toBe("k1");
    expect(findMock).toHaveBeenCalledWith(
      expect.objectContaining({ where: { key: "fallback-key" } })
    );
  });

  it("returns null when key is not found", async () => {
    findMock.mockResolvedValue(null);
    const result = await validateApiKeyDetails(
      req({ authorization: "Bearer wrong-key" })
    );
    expect(result).toBeNull();
  });
});
