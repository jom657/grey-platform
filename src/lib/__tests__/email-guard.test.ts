/**
 * @jest-environment node
 *
 * Task E2 (parity §6.7): the client silence is lifted. Every automatic client
 * email goes out in its agency's name once that agency's client email is on:
 * a sender (pickSender not NONE) AND Agency.replyToEmail AND now >=
 * Agency.clientEmailStartsAt. Each send path below runs for real against an
 * in-memory database with two agencies: Magnet and a white-label agency
 * (Bravo). Email replies have their own file (email-replies/agency-replies).
 * There is no "report" email in the app today (portal reports are a page).
 *
 * E2 follow-up: "requested" mail (sign-in codes, password resets, invites a
 * team member clicked) isn't held by the notice; it still needs a sender and
 * still obeys OUTBOUND_MODE. Automatic mail (task email, digests) is held.
 */
const sent: Array<{ to: string | string[]; cc?: string[]; subject: string; react: React.ReactElement; sender: { fromName: string } }> = [];
jest.mock("@/lib/gmail", () => ({
  sendEmailViaGmail: jest.fn(async (opts: (typeof sent)[number]) => {
    const { assertOutboundAllowed } = jest.requireActual("@/lib/platform/outbound");
    for (const r of [opts.to].flat()) assertOutboundAllowed("email", r);
    sent.push(opts);
    return { success: true, messageId: `m${sent.length}` };
  }),
}));
// The sender resolver has its own tests (platform/__tests__/sender-agency): here
// every agency sends from the grey account in its own name.
jest.mock("@/lib/platform/sender", () => {
  const actual = jest.requireActual("@/lib/platform/sender");
  return {
    ...actual,
    pickSender: jest.fn(async (ctx: { projectId?: string; clientAccountId?: string; agencyId?: string }) => {
      const agencyId = await actual.agencyIdForContext(ctx);
      const db = jest.requireMock("@/lib/prisma").default.__state;
      const agency = agencyId ? db.agencies[agencyId] : null;
      if (!agency || !agency.senderConnected) return { kind: "NONE", reason: "Agency sender not connected" };
      return {
        kind: "GREY_AS_AGENCY",
        agencyId,
        sender: { auth: {}, fromEmail: "info@team.marketing", fromName: agency.brandName },
        fromName: agency.brandName,
        replyTo: agency.replyToEmail ?? undefined,
      };
    }),
    platformSender: jest.fn(async () => ({ auth: {}, fromEmail: "info@team.marketing", fromName: "Grey Portal" })),
  };
});
jest.mock("@/lib/agents/auth", () => ({ requireProjectMembership: jest.fn() }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/auth", () => ({ auth: jest.fn(), signIn: jest.fn() }));
jest.mock("next-auth", () => ({ AuthError: class AuthError extends Error {} }));
// react-email's render loads its formatter with a dynamic import jest can't run;
// a plain static render is enough to read the brand off the HTML.
jest.mock("@react-email/components", () => {
  const actual = jest.requireActual("@react-email/components");
  const { renderToStaticMarkup } = jest.requireActual("react-dom/server");
  return { ...actual, render: jest.fn(async (el: React.ReactElement) => renderToStaticMarkup(el)) };
});

type AgencyRow = {
  name: string;
  brandName: string;
  logoUrl: string | null;
  replyToEmail: string | null;
  clientEmailStartsAt: Date | null;
  senderConnected: boolean;
};
const state = {
  agencies: {} as Record<string, AgencyRow>,
  projects: {} as Record<string, { agencyId: string; name: string }>,
  clients: {} as Record<string, { agencyId: string; contactEmail: string }>,
};
jest.mock("@/lib/prisma", () => {
  const db = {
    __state: null as unknown,
    agency: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => state.agencies[where.id] ?? null),
      updateMany: jest.fn(async ({ where, data }: { where: { id: string; clientEmailStartsAt: null }; data: { clientEmailStartsAt: Date } }) => {
        const a = state.agencies[where.id];
        if (a && a.clientEmailStartsAt === null) {
          a.clientEmailStartsAt = data.clientEmailStartsAt;
          return { count: 1 };
        }
        return { count: 0 };
      }),
    },
    project: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) =>
        state.projects[where.id] ? { id: where.id, ...state.projects[where.id] } : null,
      ),
      findMany: jest.fn(async () => []),
      count: jest.fn(async () => 1),
    },
    clientAccount: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => state.clients[where.id] ?? null),
      // Only the asked-about addresses (findBlockedRecipients).
      findMany: jest.fn(async ({ where }: { where: { OR: Array<{ contactEmail?: { equals: string } }> } }) => {
        const wanted = where.OR.map((o) => o.contactEmail?.equals).filter(Boolean);
        return Object.values(state.clients)
          .filter((c) => wanted.includes(c.contactEmail))
          .map((c) => ({ agencyId: c.agencyId, contactEmail: c.contactEmail, ccEmails: [] }));
      }),
    },
    client: { findMany: jest.fn(async () => []) },
    user: { findMany: jest.fn(async () => []), findUnique: jest.fn() },
    emailQueue: { findMany: jest.fn(async () => []), updateMany: jest.fn(async () => ({ count: 0 })) },
    passwordResetToken: {
      count: jest.fn(async () => 0),
      deleteMany: jest.fn(async () => ({})),
      updateMany: jest.fn(async () => ({ count: 0 })),
      create: jest.fn(async () => ({ token: "E2_reset_token" })),
    },
    task: { findUnique: jest.fn(), findMany: jest.fn(async () => []) },
    emailTemplate: { findUnique: jest.fn(async () => ({ id: "E2_tpl", enabled: true })) },
    clientUpdate: { findFirst: jest.fn(async () => null), create: jest.fn(async () => ({ id: "E2_cu" })) },
    attachment: { findMany: jest.fn(async () => []) },
    activityLog: { create: jest.fn(async () => ({})) },
    emailVerificationCode: { count: jest.fn(async () => 0), create: jest.fn(async () => ({})) },
  };
  db.__state = state;
  return { __esModule: true, default: db };
});

import prisma from "@/lib/prisma";
import { render } from "@react-email/components";
import { requireProjectMembership } from "@/lib/agents/auth";
import { sendEmail, TEAM_EMAIL } from "@/lib/email";
import { OutboundBlockedError } from "@/lib/platform/outbound";
import { sendTaskEmail } from "@/actions/task-emails";
import { sendClientUpdate } from "@/actions/agents/project-invocation";
import { requestClientCode } from "@/actions/client-auth";
import { sendClientWelcomeEmail } from "@/lib/onboarding/client-invite-email";
import { requestPasswordReset } from "@/actions/auth";
import { sendDailyDigests } from "@/lib/notifications/email-queue";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const membership = requireProjectMembership as jest.Mock;
const MAGNET = "agency_magnet";
const BRAVO = "E2_agency_bravo";
const PAST = new Date("2026-01-01T00:00:00Z");
const ENV = { ...process.env };

beforeEach(() => {
  jest.clearAllMocks();
  sent.length = 0;
  process.env = { ...ENV, OUTBOUND_MODE: "live", PLATFORM_NAME: "Grey Portal" };
  state.agencies = {
    [MAGNET]: { name: "Magnet", brandName: "Magnet House", logoUrl: null, replyToEmail: "hello@magnet.test", clientEmailStartsAt: PAST, senderConnected: true },
    [BRAVO]: {
      name: "Bravo Agency LLC",
      brandName: "Bravo Digital",
      logoUrl: "https://cdn.bravo.test/logo.png",
      replyToEmail: "team@bravo.test",
      clientEmailStartsAt: PAST,
      senderConnected: true,
    },
  };
  state.projects = {
    E2_project_bravo: { agencyId: BRAVO, name: "Bravo Client Co" },
    E2_project_magnet: { agencyId: MAGNET, name: "Magnet Client Co" },
  };
  state.clients = {
    E2_client_bravo: { agencyId: BRAVO, contactEmail: "owner@bravo-client.test" },
    E2_client_magnet: { agencyId: MAGNET, contactEmail: "owner@magnet-client.test" },
  };
  const project = (id: string) => ({ id, client: { id: `ai_${id}`, name: "Client Co", contactEmail: id.endsWith("bravo") ? "owner@bravo-client.test" : "owner@magnet-client.test" }, userId: "E2_user" });
  membership.mockImplementation(async (projectId: string) => project(projectId));
  db.task.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => {
    const projectId = where.id === "E2_task_bravo" ? "E2_project_bravo" : "E2_project_magnet";
    return { id: where.id, title: "Hero image", column: { name: "Done", project: { id: projectId } }, attachments: [], projectId };
  });
  db.user.findUnique.mockImplementation(async ({ where }: { where: { id?: string; email?: string } }) => {
    if (where.email === "owner@bravo-client.test" || where.id === "E2_client_user")
      return { id: "E2_client_user", role: "CLIENT", isActive: true, agencyId: null, email: "owner@bravo-client.test", clientOf: [{ id: "E2_project_bravo", agencyId: BRAVO }] };
    return { email: "staff@team.test" };
  });
});
afterAll(() => {
  process.env = ENV;
});

async function html(i = 0): Promise<string> {
  return render(sent[i].react);
}

const taskEmail = (taskId: string) =>
  sendTaskEmail({ taskId, templateId: "E2_tpl", subject: "Your hero image is live", bodyMarkdown: "Done!", ccEmails: [], sendCopyToSender: false, attachmentRefs: [] });
const clientUpdate = (projectId: string) =>
  sendClientUpdate({
    projectId,
    subject: "This week",
    bodyMarkdown: "Progress.",
    links: [],
    attachmentRefs: [],
    ccEmails: [],
    taskBreakdown: [{ taskId: null, taskTitle: "Hero", category: "completed", columnName: "Done", subtasksDone: 0, subtasksTotal: 0, completedSubtaskTitles: [] }],
    scopeSince: null,
    skillsUsed: [],
  });
const welcome = (projectId: string, email: string) => sendClientWelcomeEmail({ email, projectNames: ["Bravo Client Co"], context: { projectId } });

describe("a white-label agency's client receives every client email, in that agency's name", () => {
  it("task email", async () => {
    await expect(taskEmail("E2_task_bravo")).resolves.toMatchObject({ idempotent: false });
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe("owner@bravo-client.test");
    expect(sent[0].sender.fromName).toBe("Bravo Digital");
    const h = await html();
    expect(h).toContain("https://cdn.bravo.test/logo.png");
    expect(h).not.toMatch(/magnet/i);
  });

  it("client update", async () => {
    await expect(clientUpdate("E2_project_bravo")).resolves.toMatchObject({ idempotent: false });
    expect(sent[0].sender.fromName).toBe("Bravo Digital");
    const h = await html();
    expect(h).toContain("Bravo Digital"); // header logo alt and the footer: the agency signs
    expect(h).not.toMatch(/magnet/i);
  });

  it("portal invite", async () => {
    const r = await welcome("E2_project_bravo", "owner@bravo-client.test");
    expect(r.success).toBe(true);
    expect(sent[0].subject).toBe("Welcome to Bravo Digital — your client portal");
    const h = await html();
    expect(h).toContain("Bravo Digital");
    expect(h).not.toMatch(/magnet/i);
  });

  it("sign-in code", async () => {
    await expect(requestClientCode("owner@bravo-client.test")).resolves.toMatchObject({ success: true });
    expect(sent).toHaveLength(1);
    expect(sent[0].sender.fromName).toBe("Bravo Digital");
    const h = await html();
    expect(h).toContain("Bravo Digital");
    expect(h).not.toMatch(/magnet/i);
  });

  it("Magnet's own clients get Magnet's brand the same way", async () => {
    await taskEmail("E2_task_magnet");
    expect(sent[0].sender.fromName).toBe("Magnet House");
    expect(await html()).toContain("Magnet House");
  });
});

describe("nothing before clientEmailStartsAt", () => {
  it("a date in the future holds every automatic send path", async () => {
    state.agencies[BRAVO].clientEmailStartsAt = new Date(Date.now() + 2 * 24 * 3600_000);
    await expect(taskEmail("E2_task_bravo")).rejects.toThrow(/starts on/);
    await expect(clientUpdate("E2_project_bravo")).rejects.toThrow(/starts on/);
    expect((await welcome("E2_project_bravo", "owner@bravo-client.test")).success).toBe(false);
    expect(sent).toHaveLength(0);
  });

  it("the first time an agency could send, its date is set to now + 7 days and nothing goes out", async () => {
    state.agencies[BRAVO].clientEmailStartsAt = null;
    const before = Date.now();
    const r = await welcome("E2_project_bravo", "owner@bravo-client.test");
    expect(r.success).toBe(false);
    const startsAt = state.agencies[BRAVO].clientEmailStartsAt!;
    expect(startsAt.getTime()).toBeGreaterThanOrEqual(before + 7 * 24 * 3600_000 - 1000);
    expect(startsAt.getTime()).toBeLessThanOrEqual(Date.now() + 7 * 24 * 3600_000);
    expect(sent).toHaveLength(0);
  });

  it("no reply-to: never on, and no date is set", async () => {
    state.agencies[BRAVO].replyToEmail = null;
    state.agencies[BRAVO].clientEmailStartsAt = null;
    expect((await welcome("E2_project_bravo", "owner@bravo-client.test")).success).toBe(false);
    expect(state.agencies[BRAVO].clientEmailStartsAt).toBeNull();
    expect(sent).toHaveLength(0);
  });

  it("no sender (NONE): nothing sent, never another sender", async () => {
    state.agencies[BRAVO].senderConnected = false;
    const r = await welcome("E2_project_bravo", "owner@bravo-client.test");
    expect(r).toMatchObject({ success: false, error: expect.stringMatching(/not connected/) });
    expect(sent).toHaveLength(0);
  });

  it("Magnet waits for its own notice like any agency", async () => {
    state.agencies[MAGNET].clientEmailStartsAt = null;
    await expect(taskEmail("E2_task_magnet")).rejects.toThrow();
    expect(state.agencies[MAGNET].clientEmailStartsAt).not.toBeNull();
    expect(sent).toHaveLength(0);
  });
});

describe("context and agencies", () => {
  it("every client send passes a context; none is refused", async () => {
    // @ts-expect-error context is required
    const r = await sendEmail({ to: "owner@bravo-client.test", subject: "s", react: null });
    expect(r).toMatchObject({ success: false, error: expect.stringMatching(/context/) });
    expect(sent).toHaveLength(0);
  });

  it("agency B's client never gets mail in agency A's name (the recipient guard drops it)", async () => {
    const r = await sendEmail({ to: "owner@bravo-client.test", subject: "s", react: null as never, context: { projectId: "E2_project_magnet" } });
    expect(r).toMatchObject({ success: false, blocked: true });
    expect(sent).toHaveLength(0);
  });

  it("an agency's own client in a mixed send keeps it; the other agency's is dropped", async () => {
    await sendEmail({
      to: ["owner@bravo-client.test", "owner@magnet-client.test"],
      subject: "s",
      react: null as never,
      context: { clientAccountId: "E2_client_bravo" },
    });
    expect(sent[0].to).toEqual(["owner@bravo-client.test"]);
    expect(sent[0].sender.fromName).toBe("Bravo Digital");
  });

  it("doesn't promote a CC to the only recipient when every To is blocked", async () => {
    // findBlockedRecipients(…, MAGNET) drops Bravo's client; the team CC must not become the To.
    const r = await sendEmail({
      to: "owner@bravo-client.test",
      cc: ["staff@team.test"],
      subject: "s",
      react: null as never,
      context: { projectId: "E2_project_magnet" },
    });
    expect(r).toMatchObject({ success: false, blocked: true });
    expect(sent).toHaveLength(0);
  });

  it("sends nothing when the recipient lookup fails", async () => {
    db.clientAccount.findMany.mockRejectedValueOnce(new Error("db down"));
    const r = await sendEmail({ to: "owner@bravo-client.test", subject: "s", react: null as never, context: { projectId: "E2_project_bravo" } });
    expect(r).toMatchObject({ success: false, error: expect.stringMatching(/Could not check recipients/) });
    expect(sent).toHaveLength(0);
  });

  it("team mail never reaches a client", async () => {
    const r = await sendEmail({ to: "owner@magnet-client.test", subject: "s", react: null as never, context: TEAM_EMAIL });
    expect(r).toMatchObject({ success: false, blocked: true });
  });

  it("an unknown project sends nothing", async () => {
    const r = await sendEmail({ to: "x@y.test", subject: "s", react: null as never, context: { projectId: "nope" } });
    expect(r.success).toBe(false);
    expect(sent).toHaveLength(0);
  });
});

describe("OUTBOUND_MODE=off refuses each opened send path", () => {
  beforeEach(() => {
    process.env.OUTBOUND_MODE = "off";
  });
  const pick = () => (jest.requireMock("@/lib/platform/sender") as { pickSender: jest.Mock }).pickSender;

  it("task email", async () => {
    await expect(taskEmail("E2_task_bravo")).rejects.toThrow();
    expect(pick()).not.toHaveBeenCalled();
    expect(sent).toHaveLength(0);
  });
  it("client update", async () => {
    await expect(clientUpdate("E2_project_bravo")).rejects.toThrow();
    expect(pick()).not.toHaveBeenCalled();
    expect(sent).toHaveLength(0);
  });
  it("portal invite", async () => {
    await expect(welcome("E2_project_bravo", "owner@bravo-client.test")).rejects.toBeInstanceOf(OutboundBlockedError);
    expect(sent).toHaveLength(0);
  });
  it("sign-in code (refused inside, generic success to the caller)", async () => {
    await expect(requestClientCode("owner@bravo-client.test")).resolves.toMatchObject({ success: true });
    expect(pick()).not.toHaveBeenCalled();
    expect(sent).toHaveLength(0);
  });
  it("in test mode only the allowlist gets mail", async () => {
    process.env.OUTBOUND_MODE = "test";
    process.env.OUTBOUND_TEST_ALLOWLIST = "qa@platform.test";
    await expect(welcome("E2_project_bravo", "owner@bravo-client.test")).rejects.toBeInstanceOf(OutboundBlockedError);
    expect(sent).toHaveLength(0);
  });
});

const resetForm = (email: string) => {
  const f = new FormData();
  f.set("email", email);
  return f;
};
function inNotice() {
  state.agencies[BRAVO].clientEmailStartsAt = new Date(Date.now() + 3 * 24 * 3600_000);
}
function digestRecipients() {
  db.user.findMany.mockImplementation(async ({ where }: { where: { OR?: Array<Record<string, unknown>> } }) =>
    where.OR?.some((o) => "notificationPreference" in o)
      ? [{ id: "E2_client_user", email: "owner@bravo-client.test", name: "Owner", notificationPreference: { unsubscribeToken: "u" } }]
      : [],
  );
  db.task.findMany.mockResolvedValue([{ id: "E2_task_bravo", title: "Hero image", projectId: "E2_project_bravo", subprojectId: "s", project: { name: "Bravo Client Co" } }]);
}

describe("requested mail is not held by the 7-day notice (E2 follow-up)", () => {
  it("a client of an agency inside its notice gets a sign-in code", async () => {
    inNotice();
    await expect(requestClientCode("owner@bravo-client.test")).resolves.toMatchObject({ success: true });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: "owner@bravo-client.test", subject: "Your sign-in code" });
    expect(sent[0].sender.fromName).toBe("Bravo Digital");
    // The notice date is not started or moved by requested mail.
    expect(db.agency.updateMany).not.toHaveBeenCalled();
  });

  it("and can reset its password, in its agency's name", async () => {
    inNotice();
    await expect(requestPasswordReset({}, resetForm("owner@bravo-client.test"))).resolves.toEqual({ success: true });
    expect(sent).toHaveLength(1);
    expect(sent[0].subject).toBe("Reset your Bravo Digital password");
    expect(await html()).not.toMatch(/magnet/i);
  });

  it("and a welcome a team member sent by clicking invite", async () => {
    inNotice();
    const r = await sendClientWelcomeEmail({
      email: "owner@bravo-client.test",
      projectNames: ["Bravo Client Co"],
      context: { projectId: "E2_project_bravo", kind: "requested" },
    });
    expect(r.success).toBe(true);
    expect(sent).toHaveLength(1);
  });

  it("the same client gets no task email and no digest during the notice", async () => {
    inNotice();
    await expect(taskEmail("E2_task_bravo")).rejects.toThrow(/starts on/);
    digestRecipients();
    await expect(sendDailyDigests()).resolves.toEqual({ sent: 0, errors: 1 });
    expect(sent).toHaveLength(0);
  });

  it("after the notice the digest goes out, in the agency's name", async () => {
    digestRecipients();
    await expect(sendDailyDigests()).resolves.toEqual({ sent: 1, errors: 0 });
    expect(sent[0].sender.fromName).toBe("Bravo Digital");
    expect(await html()).not.toMatch(/magnet/i);
  });

  it("no sender: the code isn't sent; the answer stays generic without the address's signed link", async () => {
    inNotice();
    state.agencies[BRAVO].senderConnected = false;
    await expect(requestClientCode("owner@bravo-client.test")).resolves.toEqual({ success: true, expiresInSeconds: 600 });
    // A link signed for another address or agency doesn't unlock the message either.
    process.env.AUTH_SECRET = "E2_test_secret";
    const { signBrandToken } = await import("@/lib/platform/brand-link");
    await expect(requestClientCode("owner@bravo-client.test", signBrandToken(BRAVO, "someone@else.test"))).resolves.toMatchObject({ success: true });
    await expect(requestClientCode("owner@bravo-client.test", signBrandToken(MAGNET, "owner@bravo-client.test"))).resolves.toMatchObject({ success: true });
    expect(sent).toHaveLength(0);
  });

  it("no sender: from the address's own signed link, the sign-in page says so", async () => {
    process.env.AUTH_SECRET = "E2_test_secret";
    const { signBrandToken } = await import("@/lib/platform/brand-link");
    inNotice();
    state.agencies[BRAVO].senderConnected = false;
    await expect(requestClientCode("owner@bravo-client.test", signBrandToken(BRAVO, "owner@bravo-client.test"))).resolves.toEqual({
      error: "Your sign-in email isn't set up yet, contact your agency.",
    });
    expect(sent).toHaveLength(0);
  });

  it("no sender: a password reset isn't sent either (and still answers generically)", async () => {
    state.agencies[BRAVO].senderConnected = false;
    await expect(requestPasswordReset({}, resetForm("owner@bravo-client.test"))).resolves.toEqual({ success: true });
    expect(sent).toHaveLength(0);
  });

  it("a switched-off user gets no password reset, and the same answer", async () => {
    db.user.findUnique.mockResolvedValue({ id: "E2_client_user", role: "CLIENT", isActive: false, agencyId: null, email: "owner@bravo-client.test", clientOf: [{ id: "E2_project_bravo", agencyId: BRAVO }] });
    await expect(requestPasswordReset({}, resetForm("owner@bravo-client.test"))).resolves.toEqual({ success: true });
    expect(sent).toHaveLength(0);
  });

  it("OUTBOUND_MODE=off still refuses the code and the reset", async () => {
    inNotice();
    process.env.OUTBOUND_MODE = "off";
    const pick = (jest.requireMock("@/lib/platform/sender") as { pickSender: jest.Mock }).pickSender;
    await expect(requestClientCode("owner@bravo-client.test")).resolves.toEqual({ success: true, expiresInSeconds: 600 });
    await expect(requestPasswordReset({}, resetForm("owner@bravo-client.test"))).resolves.toMatchObject({ error: expect.any(String) });
    expect(pick).not.toHaveBeenCalled();
    expect(sent).toHaveLength(0);
  });

  it("OUTBOUND_MODE=test only sends a requested code to the allowlist", async () => {
    inNotice();
    process.env.OUTBOUND_MODE = "test";
    process.env.OUTBOUND_TEST_ALLOWLIST = "qa@platform.test";
    await requestClientCode("owner@bravo-client.test");
    expect(sent).toHaveLength(0);
  });
});

describe("password reset rate limit (E2 review)", () => {
  it("sends at most 3 links per address per 15 minutes, with the same answer either way", async () => {
    db.passwordResetToken.count.mockResolvedValueOnce(3);
    await expect(requestPasswordReset({}, resetForm("owner@bravo-client.test"))).resolves.toEqual({ success: true });
    expect(db.passwordResetToken.create).not.toHaveBeenCalled();
    expect(sent).toHaveLength(0);
    expect(db.passwordResetToken.count.mock.calls[0][0].where).toMatchObject({ email: "owner@bravo-client.test" });
  });

  it("under the limit, earlier links are expired (kept for the count) and a new one is sent", async () => {
    db.passwordResetToken.count.mockResolvedValueOnce(2);
    await expect(requestPasswordReset({}, resetForm("owner@bravo-client.test"))).resolves.toEqual({ success: true });
    expect(db.passwordResetToken.updateMany).toHaveBeenCalledWith({
      where: { email: "owner@bravo-client.test", expiresAt: { gt: expect.any(Date) } },
      data: { expiresAt: expect.any(Date) },
    });
    expect(sent).toHaveLength(1);
  });
});
