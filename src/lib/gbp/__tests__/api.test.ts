import { listReviews, replyToReview, createLocalPost, uploadMedia } from "@/lib/gbp/api";

// A location on no client (ClientDataSourceId) is team work on the house agency's login.
jest.mock("@/lib/platform/data-source-ids", () => ({ ownerOfExternalId: async () => null }));
jest.mock("@/lib/agencies/google", () => ({
  getAgencyGoogleToken: jest.fn(async () => "AT"),
  dropAgencyGoogleToken: jest.fn(),
}));

beforeEach(() => {
  global.fetch = jest.fn();
});

it("lists reviews for a location with bearer auth", async () => {
  (global.fetch as jest.Mock).mockResolvedValue({
    ok: true,
    json: async () => ({
      reviews: [
        { reviewId: "r1", reviewer: { displayName: "J" }, starRating: "FIVE", comment: "ok", createTime: "t" },
      ],
    }),
  });
  const rows = await listReviews("accounts/1/locations/2");
  expect(rows[0].reviewId).toBe("r1");
  expect(rows[0].starRating).toBe(5);
  const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
  expect(url).toContain("/v4/accounts/1/locations/2/reviews");
  expect(init.headers.Authorization).toBe("Bearer AT");
});

it("posts a reply via PUT /reply", async () => {
  (global.fetch as jest.Mock).mockResolvedValue({ ok: true, json: async () => ({}) });
  await replyToReview("accounts/1/locations/2", "r1", "Thanks!");
  const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
  expect(url).toContain("/v4/accounts/1/locations/2/reviews/r1/reply");
  expect(init.method).toBe("PUT");
  expect(JSON.parse(init.body)).toEqual({ comment: "Thanks!" });
});

it("throws on a non-2xx", async () => {
  (global.fetch as jest.Mock).mockResolvedValue({ ok: false, status: 403, text: async () => "denied" });
  await expect(replyToReview("accounts/1/locations/2", "r1", "x")).rejects.toThrow(/403/);
});

it("creates a STANDARD local post with cta + media", async () => {
  (global.fetch as jest.Mock).mockResolvedValue({
    ok: true,
    json: async () => ({ name: "accounts/1/locations/2/localPosts/9" }),
  });
  const name = await createLocalPost("accounts/1/locations/2", {
    summary: "New gutter guards installed this week.",
    cta: { actionType: "LEARN_MORE", url: "https://x.com" },
    mediaSourceUrl: "https://drive/img.jpg",
  });
  expect(name).toBe("accounts/1/locations/2/localPosts/9");
  const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
  expect(url).toContain("/v4/accounts/1/locations/2/localPosts");
  expect(init.method).toBe("POST");
  const b = JSON.parse(init.body);
  expect(b.topicType).toBe("STANDARD");
  expect(b.summary).toContain("gutter guards");
  expect(b.callToAction).toEqual({ actionType: "LEARN_MORE", url: "https://x.com" });
  expect(b.media).toEqual([{ mediaFormat: "PHOTO", sourceUrl: "https://drive/img.jpg" }]);
});

it("creates a text-only post when no cta/media", async () => {
  (global.fetch as jest.Mock).mockResolvedValue({ ok: true, json: async () => ({ name: "n" }) });
  await createLocalPost("accounts/1/locations/2", { summary: "hi" });
  const b = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body);
  expect(b.callToAction).toBeUndefined();
  expect(b.media).toBeUndefined();
});

it("uploads media via POST /media", async () => {
  (global.fetch as jest.Mock).mockResolvedValue({ ok: true, json: async () => ({ name: "m1" }) });
  await uploadMedia("accounts/1/locations/2", "https://drive/img.jpg");
  const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
  expect(url).toContain("/v4/accounts/1/locations/2/media");
  expect(init.method).toBe("POST");
  const b = JSON.parse(init.body);
  expect(b.mediaFormat).toBe("PHOTO");
  expect(b.sourceUrl).toBe("https://drive/img.jpg");
});

it("lists location media across pages", async () => {
  (global.fetch as jest.Mock)
    .mockResolvedValueOnce({ ok: true, json: async () => ({ mediaItems: [{ name: "m1", googleUrl: "g1", thumbnailUrl: "t1" }], nextPageToken: "n" }) })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ mediaItems: [{ name: "m2", googleUrl: "g2" }] }) });
  const { listMedia } = await import("@/lib/gbp/api");
  const out = await listMedia("accounts/1/locations/2");
  expect(out).toEqual([
    { name: "m1", googleUrl: "g1", thumbnailUrl: "t1" },
    { name: "m2", googleUrl: "g2", thumbnailUrl: null },
  ]);
  expect((global.fetch as jest.Mock).mock.calls[1][0]).toContain("pageToken=n");
});
