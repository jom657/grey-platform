import { canTick, channelState, dialogPlan, planRemembered, type ChannelBlock, type VideoChannel } from "@/lib/blog/video-post-plan";

describe("dialogPlan", () => {
  const versions = [
    { id: "v3", number: 3, kind: "DRAFT" as const },
    { id: "v2", number: 2, kind: "FINAL" as const },
    { id: "v1", number: 1, kind: "DRAFT" as const },
  ];
  const base = {
    versions,
    usedVersionId: null,
    hasVideo: false,
    makingFinal: false,
    onWordPress: false,
    selectedId: "v3",
    ticked: ["YOUTUBE"] as VideoChannel[],
    channels: [
      { channel: "YOUTUBE" as const, state: "ready" as const },
      { channel: "FACEBOOK" as const, state: "connect" as const },
    ],
  };

  it("a new draft is made final first, then posts on its own", () => {
    expect(dialogPlan(base)).toEqual({
      label: "Use version 3 and post",
      note: "Version 3 is a draft. The final version is made first (about 10 minutes), then it posts to YouTube on its own.",
      canSubmit: true,
      versionId: "v3",
    });
  });
  it("an older final is used directly", () => {
    expect(dialogPlan({ ...base, selectedId: "v2" })).toMatchObject({
      label: "Use version 2 and post",
      note: "Version 2 becomes the post's video and posts to YouTube now.",
      versionId: "v2",
    });
  });
  it("an older draft can't be used", () => {
    expect(dialogPlan({ ...base, selectedId: "v1" })).toMatchObject({ canSubmit: false, note: "Only the latest draft can be made final. Ask for changes in the video editor." });
  });
  it("ignores ticks on channels that can't take it", () => {
    expect(dialogPlan({ ...base, ticked: ["FACEBOOK"] }).label).toBe("Use version 3");
  });
  it("the post's own video just posts, and says when it waits for the live post", () => {
    const used = { ...base, usedVersionId: "v2", hasVideo: true, selectedId: "v2" };
    expect(dialogPlan(used)).toEqual({ label: "Post to YouTube", note: null, canSubmit: true, versionId: "v2" });
    expect(dialogPlan({ ...used, channels: [{ channel: "YOUTUBE", state: "after_post" }] }).note).toBe("It posts once the post is live on the website.");
    expect(dialogPlan({ ...used, ticked: [] })).toMatchObject({ canSubmit: false, note: "Tick where to post it." });
  });
  it("while the final is made, the button only saves where it goes", () => {
    expect(dialogPlan({ ...base, makingFinal: true })).toEqual({
      label: "Save",
      note: "Making the final version. It posts to YouTube when it's done.",
      canSubmit: true,
      versionId: null,
    });
  });
  it("a live post can't take a new version", () => {
    expect(dialogPlan({ ...base, onWordPress: true })).toMatchObject({ canSubmit: false });
  });
  it("nothing to post without a version or a video", () => {
    expect(dialogPlan({ ...base, versions: [], selectedId: null })).toMatchObject({ canSubmit: false, note: "No version yet." });
  });
});

describe("channelState", () => {
  it("can be ticked when open, or when it only waits for the video or the live post", () => {
    expect(channelState(null)).toBe("ready");
    expect(channelState("NO_VIDEO")).toBe("ready");
    expect(channelState("WAIT_WORDPRESS")).toBe("after_post");
    expect(canTick("ready")).toBe(true);
    expect(canTick("after_post")).toBe(true);
  });
  it("asks to connect, or to fix a broken connection, and can't be ticked then", () => {
    expect(channelState("NOT_CONNECTED")).toBe("connect");
    expect(channelState("PICK_PAGE")).toBe("connect");
    expect(channelState("BROKEN")).toBe("fix");
    expect(channelState("NO_INSTAGRAM")).toBe("fix");
    expect(channelState("NOT_SET_UP")).toBe("fix");
    expect(canTick("connect")).toBe(false);
    expect(canTick("fix")).toBe(false);
  });
  it("shows posted and posting", () => {
    expect(channelState("DONE")).toBe("posted");
    expect(channelState("GOING")).toBe("posting");
    expect(canTick("posted")).toBe(false);
  });
});

describe("planRemembered", () => {
  const blocks = (m: Partial<Record<VideoChannel, ChannelBlock | null>>) => (c: VideoChannel) => (c in m ? m[c]! : null);

  it("posts the open channels now", () => {
    expect(planRemembered(["YOUTUBE", "FACEBOOK"], blocks({}))).toEqual({ post: ["YOUTUBE", "FACEBOOK"], keep: [] });
  });
  it("keeps channels waiting on the final render or the live post", () => {
    expect(planRemembered(["YOUTUBE", "INSTAGRAM"], blocks({ YOUTUBE: "NO_VIDEO", INSTAGRAM: "WAIT_WORDPRESS" }))).toEqual({
      post: [],
      keep: ["YOUTUBE", "INSTAGRAM"],
    });
  });
  it("drops channels that can't go (broken, disconnected, already posted)", () => {
    expect(planRemembered(["YOUTUBE", "FACEBOOK", "INSTAGRAM"], blocks({ YOUTUBE: "DONE", FACEBOOK: "BROKEN", INSTAGRAM: "NOT_CONNECTED" }))).toEqual({
      post: [],
      keep: [],
    });
  });
  it("ignores unknown names and duplicates", () => {
    expect(planRemembered(["YOUTUBE", "YOUTUBE", "TIKTOK"], blocks({}))).toEqual({ post: ["YOUTUBE"], keep: [] });
  });
});
