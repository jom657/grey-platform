import { listReviews, replyToReview } from "@/lib/gbp/api";

jest.mock("@/lib/gbp/oauth", () => ({
  getGbpAccessToken: jest.fn().mockResolvedValue("AT"),
  isGbpConfigured: () => true,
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
