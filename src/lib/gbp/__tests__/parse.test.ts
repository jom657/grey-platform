import { starToNumber, parseReview, parseLocation } from "@/lib/gbp/parse";

it("maps GBP star enum to a number", () => {
  expect(starToNumber("FIVE")).toBe(5);
  expect(starToNumber("ONE")).toBe(1);
  expect(starToNumber("STAR_RATING_UNSPECIFIED")).toBe(0);
});

it("parses a review with a reply", () => {
  const r = parseReview(
    {
      reviewId: "r1",
      reviewer: { displayName: "Jane D" },
      starRating: "FOUR",
      comment: "Great work",
      createTime: "2026-09-10T00:00:00Z",
      reviewReply: { comment: "Thanks!", updateTime: "2026-09-11T00:00:00Z" },
    },
    "accounts/1/locations/2"
  );
  expect(r).toMatchObject({
    reviewId: "r1",
    reviewer: "Jane D",
    starRating: 4,
    comment: "Great work",
    reply: { comment: "Thanks!" },
  });
  expect(r.name).toBe("accounts/1/locations/2");
});

it("parses a review without a reply", () => {
  const r = parseReview(
    { reviewId: "r2", reviewer: {}, starRating: "ONE", createTime: "t" },
    "accounts/1/locations/2"
  );
  expect(r.reply).toBeNull();
  expect(r.reviewer).toBe("Anonymous");
  expect(r.comment).toBe("");
});

it("parses a location", () => {
  const l = parseLocation({
    name: "accounts/1/locations/2",
    title: "Acme Roofing",
    storefrontAddress: { addressLines: ["1 Main St"], locality: "Austin" },
  });
  expect(l).toMatchObject({ name: "accounts/1/locations/2", title: "Acme Roofing" });
  expect(l.address).toContain("Austin");
});

it("reads placeId and mapsUri from location metadata", () => {
  const l = parseLocation({
    name: "accounts/1/locations/2",
    title: "Acme",
    metadata: { placeId: "ChIJ1", mapsUri: "https://maps.google.com/?cid=1" },
  } as never);
  expect(l.placeId).toBe("ChIJ1");
  expect(l.mapsUri).toBe("https://maps.google.com/?cid=1");
  expect(parseLocation({ name: "x", title: "y" })).toMatchObject({ placeId: null, mapsUri: null });
});
