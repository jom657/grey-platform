jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    blogPost: { findUnique: jest.fn(), updateMany: jest.fn(), update: jest.fn().mockResolvedValue({}) },
    socialPost: { update: jest.fn().mockResolvedValue({}) },
    blogAutomationConfig: { findUnique: jest.fn() },
    clientAccount: { findUnique: jest.fn() },
  },
}));
jest.mock("@/lib/blog/config", () => ({ getOrCreateBlogConfig: jest.fn(), getBlogWpCreds: jest.fn() }));
jest.mock("@/lib/wordpress/client", () => ({ wpUploadMedia: jest.fn(), wpCreatePost: jest.fn(), wpDetectSeoPlugin: jest.fn() }));
jest.mock("@/lib/photos/drive", () => ({ fetchFullImage: jest.fn().mockResolvedValue(Buffer.from("jpg")) }));
jest.mock("@/lib/gbp/media", () => ({ driveDirectUrl: (id: string) => `https://drive/${id}` }));
jest.mock("sharp", () => ({
  __esModule: true,
  default: () => {
    const jpeg = () => ({ toBuffer: async () => Buffer.from("jpeg") });
    return { rotate: () => ({ jpeg, resize: () => ({ jpeg }) }) };
  },
}));
jest.mock("@/lib/blog/channels", () => ({ getConnector: jest.fn() }));
jest.mock("@/lib/meta/public-media", () => ({
  publicMediaUrl: jest.fn(() => {
    throw new Error("Videos need a public MagnetOS URL");
  }),
}));
jest.mock("@/lib/blog/template/map", () => ({ ...jest.requireActual("@/lib/blog/template/map"), localMapFor: jest.fn(async () => null) }));

jest.mock("@/lib/blog/drive-delivery", () => ({
  deliverPostToDrive: jest.fn(),
  driveDeliveryOn: (c: { deliverToDrive: boolean } | null | undefined, hasWp: boolean) => !hasWp || !!c?.deliverToDrive,
}));

import prisma from "@/lib/prisma";
import { deliverPostToDrive } from "@/lib/blog/drive-delivery";
import { getOrCreateBlogConfig, getBlogWpCreds } from "@/lib/blog/config";
import { wpUploadMedia, wpCreatePost, wpDetectSeoPlugin } from "@/lib/wordpress/client";
import { getConnector } from "@/lib/blog/channels";
import { publishBlogTargets, publishBlogPostEverywhere, rollupStatus } from "@/lib/blog/publish";
import { SULFUR_CTX, SULFUR_DOC } from "./fixtures/sulfur-doc";
import { localMapFor } from "@/lib/blog/template/map";
import { publicMediaUrl } from "@/lib/meta/public-media";

const db = prisma as unknown as {
  blogPost: { findUnique: jest.Mock; updateMany: jest.Mock; update: jest.Mock };
  socialPost: { update: jest.Mock };
  clientAccount: { findUnique: jest.Mock };
};
const gbp = { channel: "GBP", isConnected: jest.fn(), publish: jest.fn() };
const post = {
  id: "b1",
  clientAccountId: "cla",
  title: "T",
  slug: "t",
  html: "<p>x</p>",
  metaDescription: "Meta",
  keyword: "k",
  imageDriveFileId: "img1",
  wpPostId: null,
  wpUrl: null,
  error: null,
  warning: null,
  publishedAt: null,
  socialPosts: [
    { id: "s1", channel: "GBP", text: "g", status: "PENDING" },
    { id: "s2", channel: "FACEBOOK", text: "f", status: "MANUAL" },
  ],
};
const BOTH = { wordpress: true, channels: ["GBP"] as ("GBP" | "FACEBOOK")[] };

beforeEach(() => {
  jest.clearAllMocks();
  db.blogPost.findUnique.mockResolvedValue(post);
  db.blogPost.updateMany.mockResolvedValue({ count: 1 });
  (getOrCreateBlogConfig as jest.Mock).mockResolvedValue({ wpCategoryId: 3 });
  (getBlogWpCreds as jest.Mock).mockReturnValue({ siteUrl: "https://acme.com", username: "u", appPassword: "p" });
  (wpDetectSeoPlugin as jest.Mock).mockResolvedValue("yoast");
  (wpUploadMedia as jest.Mock).mockResolvedValue({ id: 9, url: "https://acme.com/i.jpg" });
  (wpCreatePost as jest.Mock).mockResolvedValue({ id: 42, url: "https://acme.com/t/", metaSet: true });
  (getConnector as jest.Mock).mockImplementation((c: string) => (c === "GBP" ? gbp : null));
  gbp.publish.mockResolvedValue({ externalId: "gbp/1" });
  gbp.isConnected.mockResolvedValue(true);
  (deliverPostToDrive as jest.Mock).mockResolvedValue({ ok: true, folderUrl: "https://drive/f" });
});

const finalData = () => db.blogPost.update.mock.calls.at(-1)[0].data;

it("uploads body images once, swaps the markers, and drops an image that fails", async () => {
  const media = [
    { n: 1, kind: "photo", driveFileId: "p1", alt: "Install in Mesa", caption: null },
    { n: 2, kind: "graphic", spec: { template: "steps", title: "T" }, alt: "Steps", caption: null, driveFileId: "g1" },
    { n: 3, kind: "photo", driveFileId: "p3", alt: "Already up", caption: null, wpMediaId: 5, wpUrl: "https://acme.com/old.jpg" },
  ];
  db.blogPost.findUnique.mockResolvedValue({
    ...post,
    imageDriveFileId: null,
    html: "<p>a</p><p>[media:1]</p><p>[media:2]</p><p>[media:3]</p>",
    media,
  });
  (wpUploadMedia as jest.Mock)
    .mockResolvedValueOnce({ id: 11, url: "https://acme.com/1.jpg" })
    .mockRejectedValueOnce(new Error("413 too large"));
  await publishBlogTargets("b1", { wordpress: true, channels: [] });
  expect(wpUploadMedia).toHaveBeenCalledTimes(2); // item 3 was uploaded on an earlier try
  const html = (wpCreatePost as jest.Mock).mock.calls[0][1].html as string;
  expect(html).toContain('<img src="https://acme.com/1.jpg" alt="Install in Mesa" class="wp-image-11" />');
  expect(html).toContain('src="https://acme.com/old.jpg"');
  expect(html).not.toContain("[media:");
  expect(db.blogPost.update.mock.calls[0][0].data.media[0]).toMatchObject({ wpMediaId: 11 });
  expect(finalData().warning).toMatch(/Body image "Steps" not uploaded \(413 too large\)/);
});

it("a template post goes to WordPress as ONE Custom HTML block with the designed body", async () => {
  const { validateDoc } = jest.requireActual("@/lib/blog/doc");
  const { doc } = validateDoc(SULFUR_DOC, SULFUR_CTX);
  db.blogPost.findUnique.mockResolvedValue({ ...post, imageDriveFileId: null, doc, media: [{ n: 1, kind: "photo", driveFileId: "p1", alt: "Heaters", caption: null }] });
  db.clientAccount.findUnique.mockResolvedValue({ website: "https://callbelieveplumbing.com", phone: "208-690-4948", serviceArea: "Sandpoint; Hayden", project: null });
  (getOrCreateBlogConfig as jest.Mock).mockResolvedValue({ wpCategoryId: 3, design: { accent: "#FFC30C", dark: "#231129" } });
  await publishBlogTargets("b1", { wordpress: true, channels: [] });
  const html = (wpCreatePost as jest.Mock).mock.calls[0][1].html as string;
  expect(html.startsWith('<!-- wp:html -->\n<div class="mm-post"')).toBe(true);
  expect(html.endsWith("</div>\n<!-- /wp:html -->")).toBe(true);
  expect(html).toContain('href="tel:+12086904948">Call (208) 690-4948</a>');
  expect(html).toContain('<img src="https://acme.com/i.jpg"'); // the uploaded body photo
  expect(html).toContain("Serving Sandpoint and Hayden");
});

it("rollupStatus ignores untried targets", () => {
  expect(rollupStatus("untried", [{ status: "PENDING" }, { status: "MANUAL" }])).toBe("PENDING_APPROVAL");
  expect(rollupStatus("published", [{ status: "PENDING" }])).toBe("PUBLISHED");
  expect(rollupStatus("published", [{ status: "FAILED" }])).toBe("PARTIAL");
  expect(rollupStatus("failed", [{ status: "PENDING" }])).toBe("FAILED");
  expect(rollupStatus("untried", [{ status: "PUBLISHED" }])).toBe("PUBLISHED");
});

it("publishes WordPress then GBP with the blog link; manual channels untouched", async () => {
  expect(await publishBlogTargets("b1", BOTH, { userId: "u1" })).toEqual({ ok: true, status: "PUBLISHED" });
  expect(wpCreatePost).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ slug: "t", categoryId: 3, featuredMediaId: 9, seo: "yoast" })
  );
  expect(db.blogPost.update.mock.calls[0][0].data).toEqual(expect.objectContaining({ wpPostId: 42, wpUrl: "https://acme.com/t/" }));
  expect(gbp.publish).toHaveBeenCalledWith({ clientAccountId: "cla", text: "g", link: "https://acme.com/t/", imageUrl: "https://drive/img1", title: "T" });
  expect(db.socialPost.update).toHaveBeenCalledTimes(1);
  expect(finalData()).toEqual(expect.objectContaining({ status: "PUBLISHED", approvedById: "u1" }));
});

it("uses the signed public image url for connectors", async () => {
  (publicMediaUrl as jest.Mock).mockReturnValueOnce("https://app.test/m/img");
  await publishBlogTargets("b1", BOTH, { userId: "u1" });
  expect(publicMediaUrl).toHaveBeenCalledWith("image", "b1");
  expect(gbp.publish).toHaveBeenCalledWith(expect.objectContaining({ imageUrl: "https://app.test/m/img" }));
});

it("falls back to the Drive url when the app url isn't public", async () => {
  await publishBlogTargets("b1", BOTH, { userId: "u1" });
  expect(gbp.publish).toHaveBeenCalledWith(expect.objectContaining({ imageUrl: "https://drive/img1" }));
});

it("GBP only: no WordPress call, no link", async () => {
  expect(await publishBlogTargets("b1", { wordpress: false, channels: ["GBP"] })).toEqual({ ok: true, status: "PUBLISHED" });
  expect(wpCreatePost).not.toHaveBeenCalled();
  expect(gbp.publish).toHaveBeenCalledWith(expect.objectContaining({ link: null }));
});

it("WordPress only leaves GBP pending (not a failure)", async () => {
  expect(await publishBlogTargets("b1", { wordpress: true, channels: [] })).toEqual({ ok: true, status: "PUBLISHED" });
  expect(gbp.publish).not.toHaveBeenCalled();
});

it("a later Post now on GBP uses the existing blog link without re-creating WordPress", async () => {
  db.blogPost.findUnique.mockResolvedValue({ ...post, wpPostId: 42, wpUrl: "https://acme.com/t/", status: "PUBLISHED" });
  await publishBlogTargets("b1", { wordpress: false, channels: ["GBP"] });
  expect(wpCreatePost).not.toHaveBeenCalled();
  expect(gbp.publish).toHaveBeenCalledWith(expect.objectContaining({ link: "https://acme.com/t/" }));
});

it("WordPress failure → FAILED and the chosen socials wait", async () => {
  (wpCreatePost as jest.Mock).mockRejectedValue(new Error("WordPress 401: bad creds"));
  expect(await publishBlogTargets("b1", BOTH)).toEqual({ ok: true, status: "FAILED" });
  expect(gbp.publish).not.toHaveBeenCalled();
  expect(finalData()).toEqual(expect.objectContaining({ status: "FAILED", error: "WordPress 401: bad creds" }));
});

it("a failing channel makes it PARTIAL", async () => {
  gbp.publish.mockRejectedValue(new Error("token expired"));
  expect(await publishBlogTargets("b1", BOTH)).toEqual({ ok: true, status: "PARTIAL" });
  expect(db.socialPost.update).toHaveBeenCalledWith({ where: { id: "s1" }, data: { status: "FAILED", error: "token expired" } });
});

it("warns when the SEO meta didn't stick, and publishes without an image if the upload fails", async () => {
  (wpCreatePost as jest.Mock).mockResolvedValue({ id: 42, url: "https://acme.com/t/", metaSet: false });
  (wpUploadMedia as jest.Mock).mockRejectedValue(new Error("too big"));
  await publishBlogTargets("b1", BOTH);
  expect(wpCreatePost).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ featuredMediaId: null }));
  expect(finalData().warning).toMatch(/meta description/i);
  expect(finalData().warning).toMatch(/image/i);
});

it("refuses a concurrent publish", async () => {
  db.blogPost.updateMany.mockResolvedValue({ count: 0 });
  expect(await publishBlogTargets("b1", BOTH)).toEqual({ ok: false, error: "Post is already being published or was rejected" });
});

it("publishBlogPostEverywhere picks WordPress (when set up) + connected channels", async () => {
  await publishBlogPostEverywhere("b1", { auto: true });
  expect(wpCreatePost).toHaveBeenCalled();
  expect(gbp.publish).toHaveBeenCalled();
  expect(finalData()).toEqual(expect.objectContaining({ autoPublished: true }));
  jest.clearAllMocks();
  db.blogPost.findUnique.mockResolvedValue(post);
  db.blogPost.updateMany.mockResolvedValue({ count: 1 });
  (getBlogWpCreds as jest.Mock).mockReturnValue(null);
  (getConnector as jest.Mock).mockImplementation((c: string) => (c === "GBP" ? gbp : null));
  gbp.publish.mockResolvedValue({ externalId: "gbp/1" });
  await publishBlogPostEverywhere("b1");
  expect(wpCreatePost).not.toHaveBeenCalled();
  expect(gbp.publish).toHaveBeenCalledWith(expect.objectContaining({ link: null }));
});

it("auto-publish skips a channel whose connector isn't connected for this client", async () => {
  const fb = { channel: "FACEBOOK", isConnected: jest.fn(async () => false), publish: jest.fn() };
  (getConnector as jest.Mock).mockImplementation((c: string) => (c === "GBP" ? gbp : c === "FACEBOOK" ? fb : null));
  db.blogPost.findUnique.mockResolvedValue({
    ...post,
    socialPosts: [
      { id: "s1", channel: "GBP", text: "g", status: "PENDING" },
      { id: "s2", channel: "FACEBOOK", text: "f", status: "PENDING" },
    ],
  });
  await publishBlogPostEverywhere("b1", { auto: true });
  expect(fb.isConnected).toHaveBeenCalledWith("cla");
  expect(fb.publish).not.toHaveBeenCalled();
  expect(gbp.publish).toHaveBeenCalled();
});

describe("LOCAL posts: map footer", () => {
  const { validateDoc } = jest.requireActual("@/lib/blog/doc");
  const localPost = () => ({
    ...post,
    imageDriveFileId: null,
    kind: "LOCAL",
    localArea: "Sandpoint",
    doc: validateDoc(SULFUR_DOC, SULFUR_CTX).doc,
    media: [],
  });
  beforeEach(() => {
    db.clientAccount.findUnique.mockResolvedValue({ website: "https://callbelieveplumbing.com", phone: "208-690-4948", serviceArea: "Sandpoint", project: null });
    (getOrCreateBlogConfig as jest.Mock).mockResolvedValue({ wpCategoryId: 3, design: { accent: "#FFC30C", dark: "#231129" } });
  });

  it("adds the map and the Google link before the CTA", async () => {
    db.blogPost.findUnique.mockResolvedValue(localPost());
    (localMapFor as jest.Mock).mockResolvedValue({ embedUrl: "https://www.google.com/maps/embed/v1/place?key=K&q=place_id:X", mapsUri: "https://maps.google.com/?cid=1" });
    (wpCreatePost as jest.Mock).mockResolvedValue({ id: 42, url: "https://acme.com/t/", metaSet: true, content: "<iframe src=\"https://www.google.com/maps/embed/v1/place?key=K\">" });
    await publishBlogTargets("b1", { wordpress: true, channels: [] });
    const html = (wpCreatePost as jest.Mock).mock.calls[0][1].html as string;
    expect(html).toContain("maps/embed/v1/place");
    expect(html).toContain("Find us on Google");
    expect(localMapFor).toHaveBeenCalledWith("cla", "Sandpoint");
    expect(finalData().warning ?? "").not.toMatch(/map/i);
  });

  it("warns when there's no Google Business Profile for the map", async () => {
    db.blogPost.findUnique.mockResolvedValue(localPost());
    (localMapFor as jest.Mock).mockResolvedValue(null);
    await publishBlogTargets("b1", { wordpress: true, channels: [] });
    expect(finalData().warning).toContain("No Google Business Profile linked: no map");
    expect(finalData().status).toBe("PUBLISHED");
  });

  it("warns when WordPress strips the map iframe, still published", async () => {
    db.blogPost.findUnique.mockResolvedValue(localPost());
    (localMapFor as jest.Mock).mockResolvedValue({ embedUrl: "https://www.google.com/maps/embed/v1/place?key=K&q=place_id:X", mapsUri: "https://maps.google.com/?cid=1" });
    (wpCreatePost as jest.Mock).mockResolvedValue({ id: 42, url: "https://acme.com/t/", metaSet: true, content: "<div>no frame</div>" });
    await publishBlogTargets("b1", { wordpress: true, channels: [] });
    expect(finalData().warning).toContain("WordPress removed the map");
    expect(finalData().status).toBe("PUBLISHED");
  });

  it("keyword posts never look up a map", async () => {
    db.blogPost.findUnique.mockResolvedValue({ ...localPost(), kind: "AUTHORITY", localArea: null });
    await publishBlogTargets("b1", { wordpress: true, channels: [] });
    expect(localMapFor).not.toHaveBeenCalled();
  });
});

describe("Drive as a publish destination", () => {
  it("rollupStatus counts Drive like WordPress", () => {
    expect(rollupStatus("untried", [], "delivered")).toBe("PUBLISHED");
    expect(rollupStatus("published", [], "failed")).toBe("PARTIAL");
    expect(rollupStatus("untried", [], "failed")).toBe("FAILED");
  });

  it("a Drive-only publish delivers once and is PUBLISHED with publishedAt", async () => {
    expect(await publishBlogTargets("b1", { wordpress: false, channels: [], drive: true })).toEqual({ ok: true, status: "PUBLISHED" });
    expect(deliverPostToDrive).toHaveBeenCalledTimes(1);
    expect(deliverPostToDrive).toHaveBeenCalledWith("b1");
    expect(finalData().publishedAt).toBeInstanceOf(Date);
  });

  it("a failed Drive delivery never throws and is FAILED when nothing else went out", async () => {
    (deliverPostToDrive as jest.Mock).mockResolvedValue({ ok: false, error: "no folder" });
    expect(await publishBlogTargets("b1", { wordpress: false, channels: [], drive: true })).toEqual({ ok: true, status: "FAILED" });
    (deliverPostToDrive as jest.Mock).mockRejectedValue(new Error("boom"));
    expect(await publishBlogTargets("b1", { wordpress: false, channels: [], drive: true })).toEqual({ ok: true, status: "FAILED" });
  });

  it("WordPress failing does not stop Drive; socials are skipped; PARTIAL", async () => {
    (wpCreatePost as jest.Mock).mockRejectedValue(new Error("403"));
    expect(await publishBlogTargets("b1", { wordpress: true, channels: ["GBP"], drive: true })).toEqual({ ok: true, status: "PARTIAL" });
    expect(deliverPostToDrive).toHaveBeenCalledTimes(1);
    expect(gbp.publish).not.toHaveBeenCalled();
  });

  it("a throwing delivery stores a plain driveError and clears driveDeliveredAt", async () => {
    (deliverPostToDrive as jest.Mock).mockRejectedValue(new Error("boom"));
    await publishBlogTargets("b1", { wordpress: false, channels: [], drive: true });
    expect(db.blogPost.update).toHaveBeenCalledWith({
      where: { id: "b1" },
      data: { driveError: "Drive delivery failed. Try again.", driveDeliveredAt: null },
    });
  });

  it('drive: "force" re-delivers an already delivered post', async () => {
    db.blogPost.findUnique.mockResolvedValue({ ...post, driveDeliveredAt: new Date() });
    await publishBlogTargets("b1", { wordpress: false, channels: [], drive: "force" });
    expect(deliverPostToDrive).toHaveBeenCalledTimes(1);
  });

  it("an already delivered post is not delivered again on a WordPress retry", async () => {
    db.blogPost.findUnique.mockResolvedValue({ ...post, driveDeliveredAt: new Date() });
    await publishBlogTargets("b1", { wordpress: true, channels: [], drive: true });
    expect(deliverPostToDrive).not.toHaveBeenCalled();
    expect(finalData().status).toBe("PUBLISHED");
  });

  it("publishBlogPostEverywhere turns Drive on without WordPress, or with the switch", async () => {
    db.blogPost.findUnique.mockResolvedValue({ ...post, socialPosts: [] });
    (getBlogWpCreds as jest.Mock).mockReturnValue(null);
    (getOrCreateBlogConfig as jest.Mock).mockResolvedValue({ deliverToDrive: false });
    await publishBlogPostEverywhere("b1");
    expect(deliverPostToDrive).toHaveBeenCalledTimes(1);

    jest.clearAllMocks();
    db.blogPost.findUnique.mockResolvedValue({ ...post, socialPosts: [] });
    db.blogPost.updateMany.mockResolvedValue({ count: 1 });
    (getBlogWpCreds as jest.Mock).mockReturnValue({ siteUrl: "https://acme.com", username: "u", appPassword: "p" });
    (getOrCreateBlogConfig as jest.Mock).mockResolvedValue({ deliverToDrive: false, wpCategoryId: 3 });
    (wpCreatePost as jest.Mock).mockResolvedValue({ id: 42, url: "https://acme.com/t/", metaSet: true });
    (wpDetectSeoPlugin as jest.Mock).mockResolvedValue(null);
    (deliverPostToDrive as jest.Mock).mockResolvedValue({ ok: true, folderUrl: "x" });
    await publishBlogPostEverywhere("b1");
    expect(deliverPostToDrive).not.toHaveBeenCalled();

    (getOrCreateBlogConfig as jest.Mock).mockResolvedValue({ deliverToDrive: true, wpCategoryId: 3 });
    db.blogPost.findUnique.mockResolvedValue({ ...post, socialPosts: [] });
    await publishBlogPostEverywhere("b1");
    expect(deliverPostToDrive).toHaveBeenCalledTimes(1);
  });
});
