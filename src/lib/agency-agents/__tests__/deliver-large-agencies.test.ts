/**
 * @jest-environment node
 */
// Grey-label rule 8 for Save to Drive of a large run file: a HOUSE agency on its own Drive login and a
// WHITE_LABEL canary on the grey account, each through the REAL deliver.ts → drive.ts → client-drive.ts
// chain and the real outbound guard (OUTBOUND_MODE=off, AGENTS=on). Only the login lookup, the Google
// client, the sidecar and the tenant store are faked. Neither agency reaches the other's file.
import crypto from "node:crypto";

type Row = Record<string, unknown>;

const HOUSE = "agency_house";
const CANARY = "agency_canary";
const clients: Record<string, { agencyId: string; clientDrive: string | null; project: { googleDriveFolderId: string | null } | null }> = {
  client_h: { agencyId: HOUSE, clientDrive: null, project: { googleDriveFolderId: "root_h" } },
  client_w: { agencyId: CANARY, clientDrive: "https://drive.google.com/drive/folders/root_w", project: null },
};
const BYTES = "the bytes of a large report";
const SHA = crypto.createHash("sha256").update(BYTES).digest("hex");
const FINISHED = new Date(Date.now() - 2 * 24 * 3600_000);
const messages: Row[] = [];

jest.mock("@/lib/tenant/db", () => ({
  tenantDb: (agencyId: string) => {
    const mine = (m: Row) => clients[m.clientAccountId as string]?.agencyId === agencyId;
    const match = (m: Row, where: Row) => Object.entries(where).every(([k, v]) => m[k] === v);
    return {
      agentFile: { findFirst: async () => null },
      agentChatMessage: {
        findFirst: async (a: { where: Row }) => {
          const m = messages.find((r) => mine(r) && match(r, a.where));
          return m ? { ...m, chat: { clientAccountId: m.clientAccountId, agentKey: m.agentKey } } : null;
        },
        updateMany: async (a: { where: Row; data: Row }) => {
          const hits = messages.filter((r) => mine(r) && match(r, a.where));
          hits.forEach((r) => Object.assign(r, a.data));
          return { count: hits.length };
        },
      },
    };
  },
}));

jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientAccount: { findUnique: async (a: { where: { id: string } }) => clients[a.where.id] ?? null },
    project: { findUnique: async () => null },
    agency: { findUnique: async (a: { where: { id: string } }) => ({ kind: a.where.id === HOUSE ? "HOUSE" : "WHITE_LABEL" }) },
  },
}));

// The house agency has its own Drive login; the canary has none, so it resolves to the grey account.
const resolveAgencyGoogle = jest.fn(async (agencyId: string) =>
  agencyId === HOUSE
    ? { kind: "AGENCY", accessToken: "own-house-token", accountEmail: "drive@house.test" }
    : { kind: "GREY", accessToken: "grey-token", accountEmail: "grey@platform.test" },
);
jest.mock("@/lib/agencies/google", () => ({ resolveAgencyGoogle: (...a: [string]) => resolveAgencyGoogle(...a) }));
jest.mock("@/lib/platform/google", () => ({ getPlatformGoogleToken: jest.fn(async () => "grey-token") }));
jest.mock("@/lib/platform/connections", () => {
  class PlatformConnectionError extends Error {}
  return { PlatformConnectionError, getPlatformConnection: jest.fn(async () => null) };
});
jest.mock("@/lib/agencies/google-oauth", () => ({ googleClientFor: () => ({ id: "plat-id", secret: "plat-secret" }) }));
jest.mock("@/lib/agencies/sign-in-links", () => ({ hasWorkingGoogle: jest.fn() }));

// Every Drive call is recorded with the access token it ran on; uploads read the whole stream.
const driveCalls: { op: string; token: string; name?: string; parents?: string[] }[] = [];
jest.mock("googleapis", () => {
  class OAuth2 {
    creds: { access_token?: string } = {};
    setCredentials(c: { access_token?: string }) {
      this.creds = c;
    }
  }
  return {
    google: {
      auth: { OAuth2 },
      drive: (opts: { auth: OAuth2 }) => {
        const token = opts.auth.creds.access_token ?? "";
        return {
          files: {
            list: async () => {
              driveCalls.push({ op: "list", token });
              return { data: { files: [] } };
            },
            create: async (a: { requestBody: { name: string; parents: string[] }; media?: { body: AsyncIterable<Buffer> } }) => {
              if (a.media) for await (const chunk of a.media.body) void chunk;
              driveCalls.push({ op: a.media ? "upload" : "folder", token, name: a.requestBody.name, parents: a.requestBody.parents });
              return { data: { id: `${a.requestBody.parents[0]}/${a.requestBody.name}` } };
            },
            update: async () => ({ data: { id: "x" } }),
          },
        };
      },
    },
  };
});

const sidecarGet = jest.fn(async () => new Response(BYTES, { status: 200, headers: { "Content-Length": String(BYTES.length), "X-Sha256": SHA } }));
jest.mock("@/lib/agents/skills/sidecar-request", () => ({
  sidecarGet: () => sidecarGet(),
  sidecarRefusal: (res: Response) => `Sidecar responded ${res.status}`,
}));
jest.mock("@/lib/auth", () => ({ agencyUserName: jest.fn() }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/agency-tasks/feature", () => ({ agencyHasTasks: jest.fn() }));
jest.mock("@/lib/agency-tasks/tasks", () => ({ AgencyTaskInputError: class extends Error {}, createAgencyTask: jest.fn(), updateAgencyTask: jest.fn() }));
jest.mock("@/lib/agency-tasks/board", () => ({ AgencyTaskNotFound: class extends Error {} }));

import { saveLargeFileToDrive } from "../deliver";

const ENV = { ...process.env };

beforeEach(() => {
  jest.clearAllMocks();
  driveCalls.length = 0;
  process.env = { ...ENV, OUTBOUND_MODE: "off", AGENTS: "on" };
  messages.length = 0;
  messages.push(
    { id: "msg_h", chatId: "chat_h", clientAccountId: "client_h", agentKey: "seo", finishedAt: FINISHED, createdAt: FINISHED, largeFiles: [{ name: "report.pdf", size: BYTES.length, sha256: SHA }] },
    { id: "msg_w", chatId: "chat_w", clientAccountId: "client_w", agentKey: "content", finishedAt: FINISHED, createdAt: FINISHED, largeFiles: [{ name: "report.pdf", size: BYTES.length, sha256: SHA }] },
  );
});
afterAll(() => {
  process.env = ENV;
});

const day = FINISHED.toISOString().slice(0, 10);

describe("Save to Drive of a large file, two agencies", () => {
  it("the HOUSE agency's file goes to its client's folder on the agency's own Drive login", async () => {
    const r = await saveLargeFileToDrive(HOUSE, "msg_h", "report.pdf");
    expect(r).toEqual({ ok: true, url: `https://drive.google.com/file/d/root_h/AI agents/SEO/${day} Files/report.pdf/view` });
    expect(driveCalls.length).toBeGreaterThan(0);
    expect(driveCalls.every((c) => c.token === "own-house-token")).toBe(true);
    expect(driveCalls.find((c) => c.op === "upload")).toMatchObject({ name: "report.pdf", parents: [`root_h/AI agents/SEO/${day} Files`] });
    expect(resolveAgencyGoogle.mock.calls.every((c) => c[0] === HOUSE)).toBe(true);
  });

  it("the WHITE_LABEL canary's file goes to its client's folder on the grey account", async () => {
    const r = await saveLargeFileToDrive(CANARY, "msg_w", "report.pdf");
    expect(r.ok).toBe(true);
    expect(driveCalls.every((c) => c.token === "grey-token")).toBe(true);
    expect(driveCalls.find((c) => c.op === "upload")).toMatchObject({ parents: [`root_w/AI agents/Content/${day} Files`] });
    expect((messages[1].largeFiles as Row[])[0].driveUrl).toBe(r.ok ? r.url : null);
    expect((messages[0].largeFiles as Row[])[0].driveUrl).toBeUndefined();
  });

  it("neither agency can save the other's file by id", async () => {
    expect(await saveLargeFileToDrive(CANARY, "msg_h", "report.pdf")).toEqual({ ok: false, error: "Not found." });
    expect(await saveLargeFileToDrive(HOUSE, "msg_w", "report.pdf")).toEqual({ ok: false, error: "Not found." });
    expect(sidecarGet).not.toHaveBeenCalled();
    expect(driveCalls).toEqual([]);
  });

  it("without AGENTS=on neither agency's save reaches Drive or the sidecar", async () => {
    delete process.env.AGENTS;
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    expect(await saveLargeFileToDrive(HOUSE, "msg_h", "report.pdf")).toEqual({ ok: false, error: "Saving to Drive is off right now." });
    expect(await saveLargeFileToDrive(CANARY, "msg_w", "report.pdf")).toEqual({ ok: false, error: "Saving to Drive is off right now." });
    expect(sidecarGet).not.toHaveBeenCalled();
    expect(driveCalls).toEqual([]);
    warn.mockRestore();
  });
});
