/**
 * @jest-environment node
 */
// The platform builds each client's Drive folder tree itself (drive.file):
// root → agency → client → layout, created once, shared view-only by link,
// on the agency's own Drive when it has one, else the grey account, else refused.
// Every Google call goes to an in-memory fake Drive.

type Folder = { name: string; parent: string };

function fakeDrive(label: string) {
  const folders = new Map<string, Folder>();
  let n = 0;
  const drive = {
    label,
    folders,
    files: {
      get: jest.fn(async ({ fileId }: { fileId: string }) => {
        if (fileId === "root" || folders.has(fileId)) return { data: { id: fileId } };
        throw Object.assign(new Error("File not found"), { code: 404 });
      }),
      list: jest.fn(async ({ q }: { q: string }) => {
        const parent = /'([^']+)' in parents/.exec(q)?.[1];
        const rawName = /name = '((?:[^'\\]|\\.)*)'/.exec(q)?.[1];
        const name = rawName?.replace(/\\(.)/g, "$1");
        const files = [...folders.entries()]
          .filter(([, f]) => f.parent === parent && (name === undefined || f.name === name))
          .map(([id, f]) => ({ id, name: f.name }));
        return { data: { files } };
      }),
      create: jest.fn(async ({ requestBody }: { requestBody: { name: string; parents: string[] } }) => {
        const id = `${label}-${++n}`;
        folders.set(id, { name: requestBody.name, parent: requestBody.parents[0] });
        return { data: { id } };
      }),
    },
    permissions: { create: jest.fn(async (_p: Record<string, unknown>) => ({ data: { id: "perm", for: _p.fileId } })) },
  };
  return drive;
}
type FakeDrive = ReturnType<typeof fakeDrive>;

/** Path of a folder from the Drive root, e.g. "Reporting CEO Clients/Agency A/Acme". */
function pathOf(d: FakeDrive, id: string): string {
  const parts: string[] = [];
  let cur: string | undefined = id;
  while (cur && d.folders.has(cur)) {
    const f: Folder = d.folders.get(cur)!;
    parts.unshift(f.name);
    cur = f.parent;
  }
  return parts.join("/");
}
const allPaths = (d: FakeDrive) => [...d.folders.keys()].map((id) => pathOf(d, id)).sort();

// ── Mocks ──────────────────────────────────────────────────────────────────
const db = {
  clients: new Map<string, Record<string, unknown>>(),
  projects: new Map<string, Record<string, unknown>>(),
  agencies: new Map<string, Record<string, unknown>>(),
  settings: null as null | { platformDriveRootId: string | null },
  owners: new Map<string, string>(),
};

jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientAccount: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
        const c = db.clients.get(where.id);
        if (!c) return null;
        const project = [...db.projects.values()].find((p) => p.clientAccountId === c.id) ?? null;
        return { ...c, project: project ? { id: project.id, googleDriveFolderId: project.googleDriveFolderId } : null };
      }),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        Object.assign(db.clients.get(where.id)!, data);
        return db.clients.get(where.id);
      }),
    },
    project: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => db.projects.get(where.id) ?? null),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        Object.assign(db.projects.get(where.id)!, data);
        return db.projects.get(where.id);
      }),
    },
    agency: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => db.agencies.get(where.id) ?? null),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        Object.assign(db.agencies.get(where.id)!, data);
        return db.agencies.get(where.id);
      }),
    },
    systemSettings: {
      findUnique: jest.fn(async () => db.settings),
      upsert: jest.fn(async ({ create, update }: { create: { platformDriveRootId: string }; update: { platformDriveRootId: string } }) => {
        db.settings = db.settings ? { ...db.settings, ...update } : { ...create };
        return db.settings;
      }),
    },
    user: {
      findFirst: jest.fn(async ({ where }: { where: { agencyId: string } }) => {
        const email = db.owners.get(where.agencyId);
        return email ? { email } : null;
      }),
    },
  },
}));

const agencyDrive = jest.fn();
jest.mock("@/lib/platform/client-drive", () => {
  class DriveAccountError extends Error {
    constructor(
      message: string,
      readonly account: string | null,
    ) {
      super(message);
      this.name = "DriveAccountError";
    }
  }
  return { agencyDrive: (...a: unknown[]) => agencyDrive(...a), DriveAccountError };
});

import prisma from "@/lib/prisma";
import { DriveAccountError } from "@/lib/platform/client-drive";
import { DRIVE_NOT_VISIBLE_MESSAGE } from "@/lib/google-drive";
import { ensureClientDriveTree, shareClientFolder, driveFolderUrl, projectDriveStatus } from "@/lib/provisioning/drive-tree";

const ENV = { ...process.env };
let grey: FakeDrive;
let own: FakeDrive;

function seed() {
  db.clients.clear();
  db.projects.clear();
  db.agencies.clear();
  db.owners.clear();
  db.settings = null;
  db.agencies.set("agA", { id: "agA", name: "Agency A", kind: "WHITE_LABEL", driveFolderId: null });
  db.agencies.set("agency_magnet", { id: "agency_magnet", name: "Magnet Marketing", kind: "HOUSE", driveFolderId: null });
  db.clients.set("cA", { id: "cA", businessName: "Acme / Roofing", agencyId: "agA", clientDrive: null, clientServices: [] });
  db.projects.set("pA", { id: "pA", agencyId: "agA", clientAccountId: "cA", googleDriveFolderId: null });
  db.clients.set("cM", { id: "cM", businessName: "Magnet Client", agencyId: "agency_magnet", clientDrive: null, clientServices: [{ code: "ADS", packageKey: null }] });
  db.projects.set("pM", { id: "pM", agencyId: "agency_magnet", clientAccountId: "cM", googleDriveFolderId: null });
  db.owners.set("agA", "owner@agency-a.test");
}

beforeEach(() => {
  jest.clearAllMocks();
  process.env = { ...ENV, OUTBOUND_MODE: "live", PLATFORM_NAME: "Reporting CEO" };
  delete process.env.PLATFORM_DRIVE_ROOT_ID;
  seed();
  grey = fakeDrive("grey");
  own = fakeDrive("own");
  // White label → grey Drive; the house agency has its own Drive connected.
  agencyDrive.mockImplementation(async (agencyId: string) =>
    agencyId === "agency_magnet"
      ? { account: "agency", drive: own, accountEmail: "drive@magnet.test" }
      : { account: "platform", drive: grey, accountEmail: "info@grey.test" },
  );
});
afterAll(() => {
  process.env = ENV;
});

describe("ensureClientDriveTree", () => {
  it("creates root → agency → client → layout once, and a re-run creates nothing", async () => {
    const r = await ensureClientDriveTree("pA");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(allPaths(grey)).toEqual(
      [
        "Reporting CEO Clients",
        "Reporting CEO Clients/Agency A",
        "Reporting CEO Clients/Agency A/Acme - Roofing",
        "Reporting CEO Clients/Agency A/Acme - Roofing/Blogs",
        "Reporting CEO Clients/Agency A/Acme - Roofing/Brand",
        "Reporting CEO Clients/Agency A/Acme - Roofing/Media",
        "Reporting CEO Clients/Agency A/Acme - Roofing/Media/Edited Videos",
        "Reporting CEO Clients/Agency A/Acme - Roofing/Media/Edited Videos/Thumbnails",
        "Reporting CEO Clients/Agency A/Acme - Roofing/Media/Photos",
        "Reporting CEO Clients/Agency A/Acme - Roofing/Reports",
      ].sort(),
    );
    expect(pathOf(grey, r.folderId)).toBe("Reporting CEO Clients/Agency A/Acme - Roofing");
    // Ids stored so nothing is made twice.
    expect(db.projects.get("pA")!.googleDriveFolderId).toBe(r.folderId);
    expect(db.clients.get("cA")!.clientDrive).toBe(driveFolderUrl(r.folderId));
    expect(pathOf(grey, db.agencies.get("agA")!.driveFolderId as string)).toBe("Reporting CEO Clients/Agency A");
    expect(pathOf(grey, db.settings!.platformDriveRootId!)).toBe("Reporting CEO Clients");

    const creates = grey.files.create.mock.calls.length;
    const again = await ensureClientDriveTree("pA");
    expect(again.ok && again.folderId).toBe(r.folderId);
    expect(grey.files.create.mock.calls.length).toBe(creates);
    expect(grey.folders.size).toBe(10);
  });

  it("concurrent runs for two clients of one agency make one root and one agency folder", async () => {
    db.clients.set("cA2", { id: "cA2", businessName: "Bolt Plumbing", agencyId: "agA", clientDrive: null, clientServices: [] });
    db.projects.set("pA2", { id: "pA2", agencyId: "agA", clientAccountId: "cA2", googleDriveFolderId: null });
    const [a, b] = await Promise.all([ensureClientDriveTree("pA"), ensureClientDriveTree("pA2")]);
    expect(a.ok && b.ok).toBe(true);
    const names = [...grey.folders.values()].map((f) => f.name);
    expect(names.filter((n) => n === "Reporting CEO Clients")).toHaveLength(1);
    expect(names.filter((n) => n === "Agency A")).toHaveLength(1);
  });

  it("uses the agency's own Drive when connected (root found under My Drive, grey setting untouched)", async () => {
    const r = await ensureClientDriveTree("pM");
    expect(r.ok).toBe(true);
    expect(agencyDrive).toHaveBeenCalledWith("agency_magnet");
    expect(grey.files.create).not.toHaveBeenCalled();
    expect(allPaths(own)).toContain("Reporting CEO Clients/Magnet Marketing/Magnet Client/Media/Photos");
    // Package extra: ADS adds an "Ads" folder.
    expect(allPaths(own)).toContain("Reporting CEO Clients/Magnet Marketing/Magnet Client/Ads");
    expect(prisma.systemSettings.upsert).not.toHaveBeenCalled();
    expect(r.ok && r.account).toBe("agency");
  });

  it("uses the grey account when the agency has no own Drive", async () => {
    const r = await ensureClientDriveTree("pA");
    expect(agencyDrive).toHaveBeenCalledWith("agA");
    expect(r.ok && r.account).toBe("platform");
    expect(own.files.create).not.toHaveBeenCalled();
  });

  it("refuses when neither the agency nor the grey account has a Drive login", async () => {
    agencyDrive.mockRejectedValue(new DriveAccountError("No Drive login", "platform"));
    const r = await ensureClientDriveTree("pA");
    expect(r).toEqual(expect.objectContaining({ ok: false, reason: "no_drive" }));
    expect(grey.files.create).not.toHaveBeenCalled();
    expect(prisma.project.update).not.toHaveBeenCalled();
  });

  it.each(["off", "test", "live"])("OUTBOUND_MODE=%s: folders are still created (not a send), sharing never notifies", async (mode) => {
    process.env.OUTBOUND_MODE = mode;
    const r = await ensureClientDriveTree("pA");
    expect(r).toEqual(expect.objectContaining({ ok: true }));
    expect(agencyDrive).toHaveBeenCalled();
    const grants = (grey.permissions?.create as jest.Mock | undefined)?.mock.calls ?? [];
    for (const [arg] of grants) {
      expect(arg.sendNotificationEmail).toBe(false);
      if (arg.requestBody.type === "anyone") expect(arg.requestBody.allowFileDiscovery).toBe(false);
    }
  });

  it("refuses a project with no client", async () => {
    db.projects.set("pX", { id: "pX", agencyId: "agency_magnet", clientAccountId: null, googleDriveFolderId: null });
    const r = await ensureClientDriveTree("pX");
    expect(r).toEqual(expect.objectContaining({ ok: false, reason: "no_client" }));
  });

  it("shares the new client folder view-only by link (not searchable) and with the agency owner, never notifying", async () => {
    const r = await ensureClientDriveTree("pA");
    if (!r.ok) throw new Error("expected ok");
    const calls = grey.permissions.create.mock.calls.map((c) => c[0]);
    expect(calls).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          fileId: r.folderId,
          sendNotificationEmail: false,
          requestBody: { role: "reader", type: "anyone", allowFileDiscovery: false },
        }),
        expect.objectContaining({
          fileId: r.folderId,
          sendNotificationEmail: false,
          requestBody: { role: "reader", type: "user", emailAddress: "owner@agency-a.test" },
        }),
      ]),
    );
    for (const c of calls) {
      expect(c.sendNotificationEmail).toBe(false);
      expect(c.fileId).toBe(r.folderId);
      expect((c.requestBody as { role: string }).role).toBe("reader");
    }
  });

  it("uses PLATFORM_DRIVE_ROOT_ID when it is visible", async () => {
    grey.folders.set("env-root", { name: "Made by the platform", parent: "root" });
    process.env.PLATFORM_DRIVE_ROOT_ID = "env-root";
    const r = await ensureClientDriveTree("pA");
    if (!r.ok) throw new Error("expected ok");
    expect(pathOf(grey, r.folderId)).toBe("Made by the platform/Agency A/Acme - Roofing");
    expect(prisma.systemSettings.upsert).not.toHaveBeenCalled();
  });

  it("creates its own root (and logs) when PLATFORM_DRIVE_ROOT_ID can't be seen", async () => {
    process.env.PLATFORM_DRIVE_ROOT_ID = "hand-made";
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const r = await ensureClientDriveTree("pA");
    if (!r.ok) throw new Error("expected ok");
    expect(pathOf(grey, r.folderId)).toBe("Reporting CEO Clients/Agency A/Acme - Roofing");
    expect(warn.mock.calls.some((c) => String(c[0]).includes("PLATFORM_DRIVE_ROOT_ID"))).toBe(true);
    warn.mockRestore();
  });

  describe("an existing folder the login can't see (made by hand)", () => {
    beforeEach(() => {
      db.projects.get("pA")!.googleDriveFolderId = "hand-made-folder";
      db.clients.get("cA")!.clientDrive = "https://drive.google.com/drive/folders/hand-made-folder";
    });

    it("keeps the link and reports not visible (the Create platform folder path)", async () => {
      const r = await ensureClientDriveTree("pA");
      expect(r).toEqual({ ok: false, reason: "not_visible", error: DRIVE_NOT_VISIBLE_MESSAGE, folderId: "hand-made-folder" });
      expect(grey.files.create).not.toHaveBeenCalled();
      expect(db.projects.get("pA")!.googleDriveFolderId).toBe("hand-made-folder");
    });

    it("relink: creates the platform folder and repoints the project and client", async () => {
      const r = await ensureClientDriveTree("pA", { relink: true });
      if (!r.ok) throw new Error("expected ok");
      expect(r.relinked).toBe(true);
      expect(pathOf(grey, r.folderId)).toBe("Reporting CEO Clients/Agency A/Acme - Roofing");
      expect(db.projects.get("pA")!.googleDriveFolderId).toBe(r.folderId);
      expect(db.clients.get("cA")!.clientDrive).toBe(driveFolderUrl(r.folderId));
    });
  });

  it("reuses a visible existing client folder and only fills in missing layout folders", async () => {
    grey.folders.set("mine", { name: "Acme", parent: "root" });
    grey.folders.set("mine-blogs", { name: "Blogs", parent: "mine" });
    db.projects.get("pA")!.googleDriveFolderId = "mine";
    const r = await ensureClientDriveTree("pA");
    if (!r.ok) throw new Error("expected ok");
    expect(r.folderId).toBe("mine");
    expect([...grey.folders.values()].filter((f) => f.name === "Blogs")).toHaveLength(1);
    expect(allPaths(grey)).toContain("Acme/Media/Edited Videos/Thumbnails");
    // No root or agency folder needed.
    expect(allPaths(grey).some((p) => p.startsWith("Reporting CEO Clients"))).toBe(false);
  });
});

describe("projectDriveStatus", () => {
  it("says the folder can't be seen, with the plain message, for a hand-made folder", async () => {
    db.projects.get("pA")!.googleDriveFolderId = "hand-made-folder";
    await expect(projectDriveStatus("pA")).resolves.toEqual({
      state: "not_visible",
      folderId: "hand-made-folder",
      url: driveFolderUrl("hand-made-folder"),
      message: DRIVE_NOT_VISIBLE_MESSAGE,
      canCreate: true,
    });
  });

  it("visible platform folder", async () => {
    grey.folders.set("mine", { name: "Acme", parent: "root" });
    db.projects.get("pA")!.googleDriveFolderId = "mine";
    await expect(projectDriveStatus("pA")).resolves.toEqual(expect.objectContaining({ state: "visible", folderId: "mine" }));
  });

  it("no folder yet: offers to create one for a client project", async () => {
    await expect(projectDriveStatus("pA")).resolves.toEqual(expect.objectContaining({ state: "none", canCreate: true }));
  });

  it("OUTBOUND_MODE=off: still checks visibility (a read, not a send)", async () => {
    db.projects.get("pA")!.googleDriveFolderId = "hand-made-folder";
    process.env.OUTBOUND_MODE = "off";
    await expect(projectDriveStatus("pA")).resolves.toEqual(expect.objectContaining({ state: "not_visible" }));
    expect(agencyDrive).toHaveBeenCalled();
  });
});

describe("shareClientFolder", () => {
  it("runs in every OUTBOUND_MODE (a permission change, not a message)", async () => {
    process.env.OUTBOUND_MODE = "off";
    const d = fakeDrive("x");
    const warnings = await shareClientFolder(d as never, "folder1", ["a@b.test"]);
    expect(warnings).toEqual([]);
    expect(d.permissions.create).toHaveBeenCalledTimes(2);
    for (const c of d.permissions.create.mock.calls as unknown as Record<string, unknown>[][]) {
      expect(c[0].sendNotificationEmail).toBe(false);
    }
  });
});
