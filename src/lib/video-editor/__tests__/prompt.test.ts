import { buildEditorPrompt, digestThread, type EditorPromptInput } from "@/lib/video-editor/prompt";

const base: EditorPromptInput = {
  projectId: "p1",
  runId: "r1",
  kind: "EDIT",
  appUrl: "https://app.magnetos.io/",
  token: "tok123",
  title: "Roof promo",
  preset: { name: "Match a reference video", workflow: "showreel_match", instructions: "Copy the pacing." },
  settings: { aspectRatio: "9:16", targetSeconds: 30, style: "glass-popout", captionStyle: null, music: true },
  projectInstructions: "Use the drone shot first.",
  referenceUrl: "https://youtu.be/abc",
  allowPaid: false,
  clientContext: null,
  nextVersion: 3,
  latestBackupUrl: null,
  clientDrive: false,
  referencePage: null,
  brand: null,
  sources: [
    { driveFileId: "f1", name: "a.jpg", mimeType: "image/jpeg", sizeBytes: 10, kind: "IMAGE", folder: "" },
    { driveFileId: "f2", name: "b.mp4", mimeType: "video/mp4", sizeBytes: 10, kind: "VIDEO", folder: "Roof" },
  ],
  thread: [{ role: "USER", content: "Start the video." }],
  message: "Make the intro shorter.",
};

it("lays out the sections in priority order", () => {
  const p = buildEditorPrompt(base);
  const heads = ["MagnetOS video editor job p1, run r1", "PROCESS", "PRESET", "SETTINGS", "PROJECT INSTRUCTIONS", "REFERENCE", "SOURCES", "THREAD", "THIS TURN", "DELIVER"];
  const idx = heads.map((h) => p.indexOf(h));
  expect(idx.every((i) => i >= 0)).toBe(true);
  expect([...idx].sort((a, b) => a - b)).toEqual(idx);
  expect(p).toContain("Work only in video-projects/p1/");
  expect(p.trim().split("\n").pop()).toContain("OK <one-line summary>");
});

it("states whether paid services are allowed", () => {
  expect(buildEditorPrompt(base)).toContain("Paid services: NOT allowed");
  expect(buildEditorPrompt({ ...base, allowPaid: true })).toContain("Paid services: allowed");
});

it("names the kit skill for the preset's workflow", () => {
  expect(buildEditorPrompt(base)).toContain("Start from the motion-showreel skill");
});

it("gives every source a token-scoped URL", () => {
  const p = buildEditorPrompt(base);
  expect(p).toContain("01. [IMAGE] a.jpg");
  expect(p).toContain("02. [VIDEO · Roof] b.mp4");
  expect(p).toContain("https://app.magnetos.io/api/video/runs/r1/sources/f1?t=tok123");
  expect(p).toContain("https://app.magnetos.io/api/video/runs/r1/upload-url?t=tok123");
  expect(p).toContain("https://app.magnetos.io/api/video/runs/r1/version?t=tok123");
  expect(p).toContain("version number 3");
});

it("final runs make no creative changes", () => {
  const p = buildEditorPrompt({ ...base, kind: "FINAL", message: "Render final." });
  expect(p).toContain("no creative changes");
  expect(p).toContain("kind: final");
});

it("omits client and restore sections when empty, adds them when set", () => {
  const p = buildEditorPrompt(base);
  expect(p).not.toContain("CLIENT\n");
  expect(p).not.toContain("RESTORE");
  const q = buildEditorPrompt({ ...base, clientContext: "Brand: blue", latestBackupUrl: "https://x/backup?t=tok123" });
  expect(q).toContain("CLIENT\nBrand: blue");
  expect(q).toContain("RESTORE");
});

it("adds token-scoped client Drive URLs only when the project has a client Drive", () => {
  expect(buildEditorPrompt(base)).not.toContain("CLIENT DRIVE");
  const p = buildEditorPrompt({ ...base, clientDrive: true, sources: [] });
  const b = "https://app.magnetos.io/api/video/runs/r1/drive";
  expect(p).toContain("CLIENT DRIVE (MAGNETOS.md: Client Drive)");
  expect(p).toContain(`- list: ${b}/list?t=tok123`);
  expect(p).toContain(`- search: ${b}/search?t=tok123&q=<words>`);
  expect(p).toContain(`- preview: ${b}/preview/<fileId>?t=tok123`);
  expect(p).toContain(`- pick: POST ${b}/pick?t=tok123`);
  expect(p).toContain("SOURCES (0)");
  expect(p).toContain("None picked yet: find them in CLIENT DRIVE.");
  expect(p.indexOf("CLIENT DRIVE")).toBeLessThan(p.indexOf("SOURCES"));
});

it("puts the reference page's text in the prompt so the agent never has to fetch it", () => {
  const p = buildEditorPrompt({
    ...base,
    referencePage: { url: "https://youtu.be/abc", title: "Sensor guide", text: "## Why\n\nDirt.", images: ["https://x/a.jpg"], via: "wordpress" },
  });
  expect(p).toContain("REFERENCE\n- https://youtu.be/abc");
  expect(p).toContain("Read by MagnetOS");
  expect(p).toContain("Title: Sensor guide\n## Why\n\nDirt.");
  expect(p).toContain("- https://x/a.jpg");
});

it("says when MagnetOS couldn't read the reference page", () => {
  expect(buildEditorPrompt(base)).toContain("MagnetOS couldn't read this page");
});

it("keeps the last 10 messages verbatim and summarizes older ones", () => {
  const msgs = Array.from({ length: 14 }, (_, i) => ({ role: i % 2 ? "ASSISTANT" : "USER", content: i === 0 ? "x".repeat(500) : `m${i}` }));
  const d = digestThread(msgs);
  expect(d).toContain("Earlier (summarized):");
  expect(d).toContain(`USER: ${"x".repeat(200)}…`);
  expect(d).not.toContain("x".repeat(201));
  for (let i = 4; i < 14; i++) expect(d).toContain(`: m${i}\n`.trim());
  const verbatim = d.split("Recent:")[1];
  expect(verbatim).not.toContain("m3");
});

describe("blog post reference", () => {
  const pg = { url: "", title: "Toilet keeps running", text: "## Check the flapper", images: [], via: "blog-post" as const };
  it("adds REFERENCE from a linked post with no URL", () => {
    const out = buildEditorPrompt({ ...base, referenceUrl: null, blogPostTitle: "Toilet keeps running", referencePage: pg });
    expect(out).toContain("REFERENCE");
    expect(out).toContain("- Blog post (not on WordPress yet): Toilet keeps running");
    expect(out).toContain("## Check the flapper");
  });
  it("has no REFERENCE without a URL or a post", () => {
    expect(buildEditorPrompt({ ...base, referenceUrl: null, blogPostTitle: null, referencePage: null })).not.toContain("REFERENCE");
  });
});

const brand = {
  colors: ["#0A2342", "#C9A227"],
  logoUrl: "https://acme.com/l.png",
  businessName: "Acme Roofing",
  website: "https://acme.com",
  phone: "(813) 315-9500",
  roles: { bg: "#0A2342", bg2: "#1B3A5E", accent: "#C9A227", text: "#FFFFFF", muted: "#B5BDC8", onAccent: "#111111" },
  source: { colors: "client-details", logo: "detected" },
  detectFailed: false,
} as const;

it("BRAND section lists roles, logo route, name and sources", () => {
  const q = buildEditorPrompt({ ...base, brand: { ...brand, colors: [...brand.colors], roles: { ...brand.roles }, source: { ...brand.source } } });
  expect(q).toContain("\nBRAND\n");
  expect(q).toContain("- bg #0A2342, bg2 #1B3A5E, accent #C9A227, text #FFFFFF, muted #B5BDC8, onAccent #111111");
  expect(q).toContain("- Logo: https://app.magnetos.io/api/video/runs/r1/brand/logo?t=tok123 (404 = use the business name wordmark)");
  expect(q).toContain("- Business name: Acme Roofing");
  expect(q).toContain("- Website: https://acme.com");
  expect(q).toContain("- Phone: (813) 315-9500 (the call to action: the end card's button)");
  expect(q).toContain("- From: colours client-details, logo detected");
  expect(q.indexOf("BRAND")).toBeLessThan(q.indexOf("SETTINGS"));
});

it("no logo → wordmark line; no brand → no BRAND section", () => {
  const q = buildEditorPrompt({ ...base, brand: { ...brand, colors: [], roles: { ...brand.roles }, logoUrl: null, source: { colors: "none", logo: "none" } } });
  expect(q).toContain("- Logo: none, use the business name wordmark");
  expect(buildEditorPrompt(base)).not.toContain("\nBRAND\n");
});
