import { reviewUpsertData } from "@/lib/gbp/sync";
import type { GbpReview } from "@/lib/gbp/types";

const base: GbpReview & { clientAccountId: string } = {
  reviewId: "r1",
  name: "accounts/1/locations/9",
  clientAccountId: "c1",
  reviewer: "Jo",
  starRating: 5,
  comment: "great",
  createTime: "2026-01-01T00:00:00Z",
  reply: null,
};

describe("reviewUpsertData", () => {
  it("marks POSTED when Google shows an owner reply", () => {
    const d = reviewUpsertData({ ...base, reply: { comment: "thanks", updateTime: "2026-01-02T00:00:00Z" } });
    expect(d.replyState).toBe("POSTED");
    expect(d.ownerReplyComment).toBe("thanks");
    expect(d.postedAt).toBeInstanceOf(Date);
  });

  it("leaves replyState undefined (preserve local draft) when no google reply", () => {
    const d = reviewUpsertData(base);
    expect("replyState" in d).toBe(false);
    expect(d.ownerReplyComment).toBeNull();
  });

  it("nulls comment when empty and carries clientAccountId", () => {
    const d = reviewUpsertData({ ...base, comment: "" });
    expect(d.comment).toBeNull();
    expect(d.clientAccountId).toBe("c1");
  });

  it("strips NUL bytes Postgres rejects (reviewer, comment, owner reply)", () => {
    const d = reviewUpsertData({
      ...base,
      reviewer: "Jo\u0000hn",
      comment: "wonder\u0000ful",
      reply: { comment: "tha\u0000nks", updateTime: "2026-01-02T00:00:00Z" },
    });
    expect(d.reviewer).toBe("John");
    expect(d.comment).toBe("wonderful");
    expect(d.ownerReplyComment).toBe("thanks");
  });
});
