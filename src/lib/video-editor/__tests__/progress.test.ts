import { condenseFrame } from "@/lib/video-editor/progress";

const bash = (command: string) => ({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command } }] } });

it("turns sidecar frames into one human line", () => {
  expect(condenseFrame({ type: "queued", ahead: 2 })).toBe("Queued, 2 ahead");
  expect(condenseFrame({ type: "dequeued" })).toBe("Started");
  expect(condenseFrame(bash("node scripts/transcribe-magnetos.mjs a.mp4 a.json"))).toBe("Transcribing…");
  expect(condenseFrame(bash("node .claude/skills/cut-silences/scripts/run.mjs"))).toBe("Cutting silences…");
  expect(condenseFrame(bash("npx hyperframes render proj -o out.mp4"))).toBe("Rendering…");
  expect(condenseFrame(bash("npx hyperframes snapshot proj --frames 8"))).toBe("Checking frames…");
  expect(condenseFrame(bash('curl -fsS -X PUT --data-binary @out.mp4 "https://upload"'))).toBe("Uploading…");
  expect(condenseFrame({ type: "assistant", message: { content: [{ type: "tool_use", name: "Read", input: {} }] } })).toBe("Working…");
  expect(condenseFrame({ type: "ping" })).toBeNull();
  expect(condenseFrame({ type: "assistant", message: { content: [{ type: "text", text: "hi" }] } })).toBeNull();
});
