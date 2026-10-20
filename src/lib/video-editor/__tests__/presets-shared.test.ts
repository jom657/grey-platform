import { describePreset, referenceFieldFor, WORKFLOW_GUIDE, WORKFLOWS } from "@/lib/video-editor/presets-shared";

const qa = {
  workflow: "website_to_video",
  aspectRatio: "9:16",
  targetSeconds: 45,
  music: true,
  captionStyle: "bold word-by-word captions",
  instructions: "Turn the reference blog post into a Q&A short.",
};

it("explains every workflow: what it makes and what to give it", () => {
  for (const w of WORKFLOWS) {
    expect(WORKFLOW_GUIDE[w].makes.length).toBeGreaterThan(10);
    expect(WORKFLOW_GUIDE[w].give.length).toBeGreaterThan(5);
  }
});

it("describes a preset from its own fields", () => {
  const d = describePreset(qa);
  expect(d.makes).toBe(WORKFLOW_GUIDE.website_to_video.makes);
  expect(d.give).toMatch(/blog post/i);
  expect(d.format).toEqual(["9:16", "about 45 s", "music", "bold word-by-word captions"]);
  expect(d.instructions).toBe(qa.instructions);
});

it("formats open length, no music and long lengths plainly", () => {
  expect(describePreset({ ...qa, targetSeconds: null, music: false, captionStyle: null }).format).toEqual(["9:16", "fits the content", "no music"]);
  expect(describePreset({ ...qa, targetSeconds: 150 }).format[1]).toBe("about 2.5 min");
});

it("an unknown workflow (renamed in the DB) still gets a description", () => {
  expect(describePreset({ ...qa, workflow: "gone" }).makes).toBe(WORKFLOW_GUIDE.custom.makes);
});

it("labels the reference field by what the preset needs", () => {
  expect(referenceFieldFor("website_to_video")).toMatchObject({ label: "Blog post or website URL", required: true, prominent: true });
  expect(referenceFieldFor("showreel_match")).toMatchObject({ label: "Reference video URL", required: false, prominent: true });
  expect(referenceFieldFor("make_a_video")).toMatchObject({ label: "Reference video or website (optional)", required: false, prominent: false });
});
