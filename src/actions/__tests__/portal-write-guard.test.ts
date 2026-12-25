// Every portal write goes through requirePortalWrite(), which refuses a team
// MEMBER working in an agency's portal ("Only admins and managers can change
// this"). The one exception is an agent chat (requireTeamChatWrite), where a
// MEMBER may write in our team's own chats. This test enumerates
// the portal's server actions and route handlers, so a new write can't skip it.
import fs from "fs";
import path from "path";

const portalAuth = jest.fn();
jest.mock("@/lib/auth", () => ({ portalAuth }));
const savePortalOnboarding = jest.fn();
jest.mock("@/lib/portal/onboarding", () => ({ savePortalOnboarding, PortalNotFoundError: class extends Error {} }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/onboarding/forms", () => ({ FormWriteError: class FormWriteError extends Error {} }));

import * as portalActions from "../portal";
import { TEAM_READ_ONLY, requirePortalWrite } from "@/lib/portal/write-guard";

const ROOT = path.resolve(__dirname, "../../..");
const SRC = path.join(ROOT, "src");

function walk(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name !== "__tests__") walk(p, out);
    } else if (/\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

/**
 * Server-action files that act for a portal user: named portal*, or reading
 * the portal session (portalAuth / agencyAuth / the guard), or the portal libs.
 */
function portalActionFiles(): string[] {
  return walk(path.join(SRC, "actions")).filter((f) => {
    const src = fs.readFileSync(f, "utf8");
    if (!/^["']use server["']/m.test(src)) return false;
    return (
      /^portal/i.test(path.basename(f)) ||
      /\b(portalAuth|agencyAuth|requirePortalWrite)\b/.test(src) ||
      /from ["']@\/lib\/portal\//.test(src)
    );
  });
}

/**
 * Portal actions that only read: they use portalAuth() so a read-only team MEMBER can still see the
 * data. Each must not write (no requirePortalWrite needed) and must read the session itself.
 */
const PORTAL_READS = new Set([
  "listPortalIntake",
  "listPortalClientFiles",
  "listPortalClientAccounts",
  "getPortalDataSources",
  "getPortalDataSourceHistory",
  "listPortalVisibleProperties",
  "getPortalAccessPanel",
  "listPortalTasks",
  "getPortalTask",
  "listPortalProjects",
  "getPortalProject",
  "getPortalProjectOverview",
  "getPortalClientMapGrids",
  "getPortalClientBrain",
  "listPortalAgencyUsers",
  "getPortalGbpPage",
  "getPortalGbpSettings",
  "getPortalLsaPage",
  "getPortalLsaAccount",
  "getPortalLsaSettings",
  "listPortalLsaLeads",
  "getPortalLsaLeadThread",
  "getPortalLsaLead",
  "getPortalContentPage",
  "getPortalMapGridsPage",
  "getPortalMapGridsPanel",
  "getPortalBlogPost",
  "getPortalChooser",
  "listPortalKeywordResearch",
  "getPortalBlogSettings",
  "getPortalSeoFixesPage",
  "getPortalSeoFix",
  // Agent chat reads (agency-agent-chat.ts). getAgentChat also fails a run stuck for 30 minutes
  // (failStaleRuns): run bookkeeping a read-only viewer may trigger, not a staff edit.
  "listAgentChats",
  "getAgentChat",
  "listClientDeliverables",
  "getAgentUsage",
  // Agent action reads (W3). Both also fail an action RUNNING for 15 minutes (failStaleActions), the
  // same bookkeeping as getAgentChat.
  "listClientActions",
  "getAgentAction",
]);

/**
 * Agent chat writes a team MEMBER may make in a TEAM chat. They use requireTeamChatWrite(), which
 * doesn't check the role, so each must also ask canWriteInChat() about the chat's access level.
 */
const TEAM_CHAT_WRITES = new Set(["createAgentChat", "sendAgentMessage", "stopAgentRun"]);

/** Team actions that live in a file shared with a portal action: they use auth(), never the portal session. */
const TEAM_ACTIONS_IN_SHARED_FILES = new Set(["setTeamClientReportDay"]);

/**
 * Team entry points that share a file with portal actions. Each must authorize through the named
 * team helper (the team session, never the portal one) and must not read the portal session.
 */
const TEAM_ACTIONS: Record<string, { names: string[]; helper: string }> = {
  "actions/client-access.ts": {
    names: ["getTeamAccessPanel", "teamNewAccessLink", "teamEmailAccessLink", "teamSetAccessItemOff", "teamResetAccessItem"],
    helper: "teamClient(",
  },
};

/**
 * Read-only action files shared with the team that also serve the portal through requireAnalyticsAccess():
 * they have no writes at all (checked below), so there is no write guard to call.
 */
const READ_ONLY_SHARED: Record<string, string> = {
  "actions/analytics.ts": "analytics reads: portalAuth() gives an agency (or a team viewer) read access only",
};

const rel = (f: string) => path.relative(SRC, f).replace(/\\/g, "/");

/** Exported functions and the text of each one's body (up to the next export). */
function exportedFunctions(src: string): { name: string; body: string }[] {
  const re = /export\s+(?:async\s+)?function\s+(\w+)/g;
  const hits = [...src.matchAll(re)];
  return hits.map((m, i) => ({ name: m[1], body: src.slice(m.index!, hits[i + 1]?.index ?? src.length) }));
}

describe("every portal write calls the shared guard", () => {
  it("finds the portal action files (the enumeration works)", () => {
    const files = portalActionFiles().map((f) => path.relative(SRC, f).replace(/\\/g, "/"));
    expect(files).toContain("actions/portal.ts");
  });

  it.each(Object.keys(READ_ONLY_SHARED))("%s (read-only, shared with the team) never writes", (file) => {
    const src = fs.readFileSync(path.join(SRC, file), "utf8");
    expect(src).not.toMatch(/\.(create|createMany|update|updateMany|delete|deleteMany|upsert)\(/);
    expect(src).not.toMatch(/agencyAuth\(/);
  });

  it.each(portalActionFiles().filter((f) => !(rel(f) in READ_ONLY_SHARED)).map((f) => [rel(f), f]))(
    "%s: each exported action calls requirePortalWrite() and nothing reads agencyAuth() directly",
    (_rel, file) => {
      const src = fs.readFileSync(file as string, "utf8");
      const fns = exportedFunctions(src);
      expect(fns.length).toBeGreaterThan(0);
      const team = TEAM_ACTIONS[_rel as string];
      for (const fn of fns) {
        if (TEAM_ACTIONS_IN_SHARED_FILES.has(fn.name)) {
          expect(fn.body).not.toMatch(/(portalAuth|agencyAuth|tenantDb)\(/);
        } else if (team?.names.includes(fn.name)) {
          expect([fn.name, fn.body.includes(team.helper)]).toEqual([fn.name, true]);
          expect(fn.body).not.toMatch(/\b(portalAuth|requirePortalWrite|agencyAuth)\(/);
        } else if (PORTAL_READS.has(fn.name)) {
          expect([fn.name, fn.body.includes("portalAuth(") || fn.body.includes("readerAgencyId(")]).toEqual([fn.name, true]);
          expect(fn.body).not.toMatch(/\.(create|update|delete|upsert)\w*\(/);
        } else if (TEAM_CHAT_WRITES.has(fn.name)) {
          expect([fn.name, fn.body.includes("requireTeamChatWrite("), fn.body.includes("canWriteInChat(")]).toEqual([fn.name, true, true]);
        } else {
          expect([fn.name, fn.body.includes("requirePortalWrite(") || fn.body.includes("writerAgencyId(")]).toEqual([fn.name, true]);
        }
      }
      expect(src).not.toMatch(/\bagencyAuth\(/);
    },
  );

  it("only the three agent chat writes use requireTeamChatWrite()", () => {
    const users = walk(SRC)
      .filter((f) => rel(f) !== "lib/portal/write-guard.ts")
      .flatMap((f) => {
        const src = fs.readFileSync(f, "utf8");
        if (!src.includes("requireTeamChatWrite(")) return [];
        // One call per listed function, so a call outside an exported function shows too.
        expect([rel(f), src.split("requireTeamChatWrite(").length - 1]).toEqual(["actions/agency-agent-chat.ts", TEAM_CHAT_WRITES.size]);
        return exportedFunctions(src).filter((fn) => fn.body.includes("requireTeamChatWrite(")).map((fn) => fn.name);
      });
    expect(users.sort()).toEqual([...TEAM_CHAT_WRITES].sort());
  });

  it("portal route handlers that write call requirePortalWrite() (none today; any new one must)", () => {
    const dirs = [path.join(SRC, "app", "(portal)"), path.join(SRC, "app", "api", "portal")];
    const routes = dirs.flatMap((d) => walk(d)).filter((f) => /[\\/]route\.ts$/.test(f));
    for (const f of routes) {
      const src = fs.readFileSync(f, "utf8");
      if (/export\s+(?:async\s+)?(?:function|const)\s+(POST|PUT|PATCH|DELETE)\b/.test(src)) {
        expect([f, src.includes("requirePortalWrite(")]).toEqual([f, true]);
      }
    }
  });
});

describe("the agency settings actions are enumerated", () => {
  it("all three are exported from portal-agency-settings.ts and each calls requirePortalWrite()", () => {
    const file = path.join(SRC, "actions", "portal-agency-settings.ts");
    expect(portalActionFiles()).toContain(file);
    const fns = exportedFunctions(fs.readFileSync(file, "utf8"));
    expect(fns.map((f) => f.name).sort()).toEqual(
      ["rotatePortalIntakeLink", "updatePortalAgencyPlaybook", "updatePortalAgencySettings"].sort(),
    );
    for (const fn of fns) expect([fn.name, fn.body.includes("requirePortalWrite(")]).toEqual([fn.name, true]);
  });
});

describe("the agency user actions are enumerated", () => {
  it("each write calls requirePortalWrite() and only the list reads", () => {
    const file = path.join(SRC, "actions", "portal-agency-users.ts");
    expect(portalActionFiles()).toContain(file);
    const fns = exportedFunctions(fs.readFileSync(file, "utf8"));
    expect(fns.map((f) => f.name).sort()).toEqual(
      [
        "cancelPortalAgencyInvite",
        "emailPortalAgencyInvite",
        "invitePortalAgencyUser",
        "listPortalAgencyUsers",
        "makePortalAgencyOwner",
        "removePortalAgencyUser",
        "resendPortalAgencyInvite",
      ].sort(),
    );
    for (const fn of fns) {
      if (fn.name === "listPortalAgencyUsers") continue;
      expect([fn.name, fn.body.includes("requirePortalWrite(")]).toEqual([fn.name, true]);
    }
  });
});

describe("the agency connected-account actions are enumerated", () => {
  it("all three are exported from portal-agency-accounts.ts and each calls requirePortalWrite()", () => {
    const file = path.join(SRC, "actions", "portal-agency-accounts.ts");
    expect(portalActionFiles()).toContain(file);
    const fns = exportedFunctions(fs.readFileSync(file, "utf8"));
    expect(fns.map((f) => f.name).sort()).toEqual(["disconnectPortalService", "savePortalCallrail", "savePortalWhatsapp"]);
    for (const fn of fns) expect([fn.name, fn.body.includes("requirePortalWrite(")]).toEqual([fn.name, true]);
  });
});

describe("the Business Profile tool page actions are enumerated", () => {
  it("each write calls requirePortalWrite() and only the two reads use portalAuth()", () => {
    const file = path.join(SRC, "actions", "portal-tools", "gbp.ts");
    expect(portalActionFiles()).toContain(file);
    const fns = exportedFunctions(fs.readFileSync(file, "utf8"));
    expect(fns.map((f) => f.name).sort()).toEqual(
      [
        "addPortalGbpClients",
        "approvePortalGbpPost",
        "discardPortalGbpPost",
        "discardPortalGbpReply",
        "editPortalGbpPost",
        "getPortalGbpPage",
        "getPortalGbpSettings",
        "learnPortalGbpVoice",
        "postPortalGbpReply",
        "regeneratePortalGbpPost",
        "runPortalGbpNow",
        "savePortalGbpSettings",
      ].sort(),
    );
    for (const fn of fns) {
      if (fn.name.startsWith("get")) continue;
      expect([fn.name, fn.body.includes("requirePortalWrite(")]).toEqual([fn.name, true]);
    }
  });
});

describe("the agent chat actions are enumerated", () => {
  it("the three writes call requireTeamChatWrite() and only the six reads use portalAuth()", () => {
    const file = path.join(SRC, "actions", "agency-agent-chat.ts");
    expect(portalActionFiles()).toContain(file);
    const fns = exportedFunctions(fs.readFileSync(file, "utf8"));
    expect(fns.map((f) => f.name).sort()).toEqual(
      [
        "createAgentChat",
        "getAgentAction",
        "getAgentChat",
        "getAgentUsage",
        "listAgentChats",
        "listClientActions",
        "listClientDeliverables",
        "sendAgentMessage",
        "stopAgentRun",
      ].sort(),
    );
    for (const fn of fns) {
      expect([fn.name, PORTAL_READS.has(fn.name) || TEAM_CHAT_WRITES.has(fn.name)]).toEqual([fn.name, true]);
    }
  });
});

describe("the Local Services Ads tool page actions are enumerated", () => {
  const READS = [
    "getPortalLsaAccount",
    "getPortalLsaLead",
    "getPortalLsaLeadThread",
    "getPortalLsaPage",
    "getPortalLsaSettings",
    "listPortalLsaLeads",
  ];
  const WRITES = [
    "addPortalLsaClients",
    "dismissPortalLsaProposal",
    "markPortalLsaRead",
    "runPortalLsaNow",
    "savePortalLsaSettings",
    "sendPortalLsaReply",
    "setPortalLsaLeadStatus",
    "submitPortalLsaFeedback",
    "submitPortalLsaProposal",
  ];

  it("each write calls requirePortalWrite() and each read portalAuth()", () => {
    const file = path.join(SRC, "actions", "portal-tools", "lsa.ts");
    expect(portalActionFiles()).toContain(file);
    const fns = exportedFunctions(fs.readFileSync(file, "utf8"));
    expect(fns.map((f) => f.name).sort()).toEqual([...READS, ...WRITES].sort());
    for (const fn of fns) {
      const guard = READS.includes(fn.name) ? "portalAuth(" : "requirePortalWrite(";
      expect([fn.name, fn.body.includes(guard)]).toEqual([fn.name, true]);
    }
    for (const r of READS) expect(PORTAL_READS.has(r)).toBe(true);
  });
});

describe("the agent work actions are enumerated", () => {
  it("all nine are exported from agency-agent-work.ts and each calls requirePortalWrite()", () => {
    const file = path.join(SRC, "actions", "agency-agent-work.ts");
    expect(portalActionFiles()).toContain(file);
    const fns = exportedFunctions(fs.readFileSync(file, "utf8"));
    expect(fns.map((f) => f.name).sort()).toEqual(
      [
        "acceptAgentProposal",
        "approveAgentAction",
        "cancelAgentActionSchedule",
        "dismissAgentAction",
        "dismissAgentProposal",
        "editAgentAction",
        "saveAgentDeliverableToDrive",
        "saveAgentLargeFileToDrive",
        "sendAgentDeliverableToWordPress",
      ].sort(),
    );
    for (const fn of fns) expect([fn.name, fn.body.includes("requirePortalWrite(")]).toEqual([fn.name, true]);
  });
});

describe("a read-only team MEMBER is refused every portal write", () => {
  const member = { viewer: "team", userId: "member1", agencyId: "agA", teamRole: "MEMBER", canWrite: false };
  const manager = { viewer: "team", userId: "mgr1", agencyId: "agA", teamRole: "MANAGER", canWrite: true };
  const owner = { viewer: "agency", userId: "o1", agencyId: "agA", agencyRole: "OWNER", canWrite: true };

  beforeEach(() => jest.clearAllMocks());

  it("the guard refuses a MEMBER, lets a MANAGER and the agency's own user through, and asks a signed-out user to sign in", async () => {
    expect(TEAM_READ_ONLY).toBe("Only admins and managers can change this");
    portalAuth.mockResolvedValue(member);
    await expect(requirePortalWrite()).resolves.toEqual({ ok: false, error: TEAM_READ_ONLY });
    portalAuth.mockResolvedValue(manager);
    await expect(requirePortalWrite()).resolves.toEqual({ ok: true, me: manager });
    portalAuth.mockResolvedValue(owner);
    await expect(requirePortalWrite()).resolves.toEqual({ ok: true, me: owner });
    portalAuth.mockResolvedValue(null);
    await expect(requirePortalWrite()).resolves.toEqual({ ok: false, error: "Please sign in again." });
  });

  it.each(Object.entries(portalActions).filter(([, v]) => typeof v === "function"))(
    "%s refuses a MEMBER and writes nothing",
    async (_name, fn) => {
      portalAuth.mockResolvedValue(member);
      const r = await (fn as (...a: unknown[]) => Promise<unknown>)("client1", { name: "x" });
      expect(r).toEqual({ ok: false, error: TEAM_READ_ONLY });
      expect(savePortalOnboarding).not.toHaveBeenCalled();
    },
  );
});
