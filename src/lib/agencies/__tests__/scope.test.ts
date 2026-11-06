/**
 * @jest-environment node
 */
jest.mock("next/headers", () => ({ cookies: jest.fn() }));
jest.mock("@/lib/auth", () => ({ auth: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    user: { findUnique: jest.fn() },
    agency: { findUnique: jest.fn() },
    clientAccount: { findMany: jest.fn() },
  },
}));

import { cookies } from "next/headers";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { HOUSE_AGENCY_ID } from "../constants";
import {
  clientScopeWhere,
  getAgencyScope,
  projectScopeWhere,
  scopedMagnetClientIds,
} from "../scope";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;

function cookie(value: string | undefined) {
  (cookies as jest.Mock).mockResolvedValue({
    get: () => (value === undefined ? undefined : { value }),
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  (auth as jest.Mock).mockResolvedValue({ user: { id: "u1" } });
  db.user.findUnique.mockResolvedValue({ role: "ADMIN" });
  db.agency.findUnique.mockResolvedValue({ id: "a1" });
});

describe("filters", () => {
  it("returns null for all agencies and an empty filter", () => {
    expect(clientScopeWhere(null)).toEqual({});
    expect(projectScopeWhere(null)).toEqual({});
  });

  it("filters clients by agency", () => {
    expect(clientScopeWhere("a1")).toEqual({ agencyId: "a1" });
  });

  it("filters projects by the client's agency", () => {
    expect(projectScopeWhere("a1")).toEqual({ clientAccount: { agencyId: "a1" } });
  });

  it("includes internal projects under the house agency", () => {
    expect(projectScopeWhere(HOUSE_AGENCY_ID)).toEqual({
      OR: [{ clientAccount: { agencyId: HOUSE_AGENCY_ID } }, { clientAccountId: null }],
    });
  });
});

describe("getAgencyScope", () => {
  it("is all agencies with no cookie, without touching the database", async () => {
    cookie(undefined);
    expect(await getAgencyScope()).toBeNull();
    expect(db.agency.findUnique).not.toHaveBeenCalled();
  });

  it("reads the chosen agency", async () => {
    cookie("a1");
    expect(await getAgencyScope()).toBe("a1");
  });

  it("ignores a cookie naming a deleted agency", async () => {
    cookie("gone");
    db.agency.findUnique.mockResolvedValue(null);
    expect(await getAgencyScope()).toBeNull();
  });

  it("ignores the cookie for CLIENT users", async () => {
    cookie("a1");
    db.user.findUnique.mockResolvedValue({ role: "CLIENT" });
    expect(await getAgencyScope()).toBeNull();
  });

  it("is all agencies outside a request, as in a scheduler", async () => {
    (cookies as jest.Mock).mockRejectedValue(new Error("cookies was called outside a request scope"));
    expect(await getAgencyScope()).toBeNull();
  });

  it("doesn't swallow Next's dynamic rendering signal", async () => {
    (cookies as jest.Mock).mockRejectedValue(
      Object.assign(new Error("dynamic"), { digest: "DYNAMIC_SERVER_USAGE" }),
    );
    await expect(getAgencyScope()).rejects.toThrow("dynamic");
  });
});

describe("scopedMagnetClientIds", () => {
  it("is null for all agencies, meaning no filter", async () => {
    expect(await scopedMagnetClientIds(null)).toBeNull();
    expect(db.clientAccount.findMany).not.toHaveBeenCalled();
  });

  it("lists the agency's linked analytics clients", async () => {
    db.clientAccount.findMany.mockResolvedValue([{ magnetClientId: 5 }, { magnetClientId: null }]);
    expect([...(await scopedMagnetClientIds("a1"))!]).toEqual([5]);
  });
});
