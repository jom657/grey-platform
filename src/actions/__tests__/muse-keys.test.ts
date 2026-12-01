/**
 * @jest-environment node
 */
jest.mock("@/lib/auth", () => ({ auth: jest.fn().mockResolvedValue({ user: { id: "u1" } }) }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    user: { findUnique: jest.fn().mockResolvedValue({ role: "ADMIN" }) },
    project: { findUnique: jest.fn() },
    museKey: { count: jest.fn().mockResolvedValue(0), create: jest.fn(), findFirst: jest.fn(), update: jest.fn() },
    $transaction: jest.fn().mockResolvedValue([]),
  },
}));

import prisma from "@/lib/prisma";
import { createMuseKey, rotateMuseKey } from "../muse-keys";

const db = prisma as unknown as {
  project: { findUnique: jest.Mock };
  museKey: { create: jest.Mock; findFirst: jest.Mock };
  $transaction: jest.Mock;
};

const project = (kind: string | null) => ({
  id: "p1",
  // The project's own agency; null = a client-less house project.
  agency: { kind: kind ?? "HOUSE" },
});

beforeEach(() => jest.clearAllMocks());

describe("Muse keys and white-label clients", () => {
  it("refuses a new key for a white-label client's project", async () => {
    db.project.findUnique.mockResolvedValue(project("WHITE_LABEL"));
    const r = await createMuseKey("p1", "Client Muse");
    expect(r).toEqual({ ok: false, error: "White label clients can't use the Muse connector" });
    expect(db.museKey.create).not.toHaveBeenCalled();
  });

  it("refuses to rotate a key on a white-label client's project", async () => {
    db.project.findUnique.mockResolvedValue(project("WHITE_LABEL"));
    const r = await rotateMuseKey("p1", "k1");
    expect(r.ok).toBe(false);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("still creates keys for house clients and projects without a client", async () => {
    db.project.findUnique.mockResolvedValue(project("HOUSE"));
    expect((await createMuseKey("p1", "Client Muse")).ok).toBe(true);
    db.project.findUnique.mockResolvedValue(project(null));
    expect((await createMuseKey("p1", "Client Muse")).ok).toBe(true);
    expect(db.museKey.create).toHaveBeenCalledTimes(2);
  });
});
