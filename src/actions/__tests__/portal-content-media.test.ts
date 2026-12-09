/**
 * @jest-environment node
 */
import { fakeContentDb, type ContentTables } from "@/lib/tool-pages/__tests__/fake-content-db";

let db: ReturnType<typeof fakeContentDb>;
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  get default() {
    return db.root;
  },
}));
jest.mock("@/lib/tenant/db", () => ({ tenantDb: (id: string) => db.scoped(id) }));
const portalAuth = jest.fn();
jest.mock("@/lib/auth", () => ({ portalAuth: () => portalAuth() }));
const fetchPreview = jest.fn();
jest.mock("@/lib/photos/drive", () => ({ fetchPreview: (...a: unknown[]) => fetchPreview(...a) }));

import { GET } from "@/app/(portal)/portal/tools/content/media/[postId]/[n]/route";

const A = "agA";
const B = "agB";

let t: ContentTables;
function tables(): ContentTables {
  return {
    agency: [
      { id: A, name: "Agency Designs", kind: "WHITE_LABEL", features: ["tool:content"] },
      { id: B, name: "Glos Digital", kind: "WHITE_LABEL", features: ["tool:content"] },
    ],
    clientAccount: [
      { id: "cA", agencyId: A, businessName: "Alpha", status: "ACTIVE" },
      { id: "cAx", agencyId: A, businessName: "Gone", status: "CANCELLED" },
      { id: "cB", agencyId: B, businessName: "Bravo", status: "ACTIVE" },
    ],
    automation: [],
    automationClient: [],
    blogAutomationConfig: [],
    blogTopic: [],
    blogPost: [
      {
        id: "pA",
        clientAccountId: "cA",
        imageDriveFileId: "featured-file",
        media: [
          { n: 1, kind: "photo", driveFileId: "photo-file", alt: "a" },
          { n: 2, kind: "video", youtubeId: "yt", title: "v" },
        ],
      },
      { id: "pGone", clientAccountId: "cAx", imageDriveFileId: "x", media: [] },
    ],
    socialPost: [],
    blogKeywordResearch: [],
    blogContentRun: [],
    portalRunNow: [],
  };
}

const call = (postId: string, n: string) => GET(new Request(`http://x/portal/tools/content/media/${postId}/${n}`), { params: Promise.resolve({ postId, n }) });
const asAgency = (agencyId: string) =>
  portalAuth.mockResolvedValue({ viewer: "agency", userId: `u-${agencyId}`, agencyId, agencyRole: "OWNER", canWrite: true });

beforeEach(() => {
  jest.clearAllMocks();
  t = tables();
  db = fakeContentDb(t);
  asAgency(A);
  fetchPreview.mockResolvedValue(Buffer.from([0xff, 0xd8, 0xff]));
});

it("serves a body photo of the agency's own post, privately cached", async () => {
  const res = await call("pA", "1");
  expect(res.status).toBe(200);
  expect(res.headers.get("Content-Type")).toBe("image/jpeg");
  expect(res.headers.get("Cache-Control")).toMatch(/^private/);
  expect(fetchPreview).toHaveBeenCalledWith("photo-file", 1600, { clientAccountId: "cA" });
});

it("featured serves the post's featured image", async () => {
  expect((await call("pA", "featured")).status).toBe(200);
  expect(fetchPreview).toHaveBeenCalledWith("featured-file", 1600, { clientAccountId: "cA" });
});

it("no session: 401", async () => {
  portalAuth.mockResolvedValue(null);
  expect((await call("pA", "1")).status).toBe(401);
  expect(fetchPreview).not.toHaveBeenCalled();
});

it("another agency's post, a cancelled client's post, a video or a missing item: 404", async () => {
  asAgency(B);
  expect((await call("pA", "1")).status).toBe(404);
  asAgency(A);
  expect((await call("pGone", "featured")).status).toBe(404);
  expect((await call("pA", "2")).status).toBe(404);
  expect((await call("pA", "9")).status).toBe(404);
  expect(fetchPreview).not.toHaveBeenCalled();
});

it("tool:content off: refused", async () => {
  t.agency[0].features = [];
  expect((await call("pA", "1")).status).toBe(403);
  expect(fetchPreview).not.toHaveBeenCalled();
});

it("a Drive failure is a plain 502", async () => {
  fetchPreview.mockRejectedValue(new Error("403 for info@team.marketing"));
  const res = await call("pA", "1");
  expect(res.status).toBe(502);
  expect(await res.text()).not.toContain("info@team.marketing");
});
