// One human line per sidecar / CLI stream-json frame for the editor's live status.
// Pure; used client-side on the run's SSE stream.

type Block = { type?: string; name?: string; input?: { command?: unknown } };

export function condenseFrame(frame: object): string | null {
  const f = frame as { type?: string; ahead?: number; message?: { content?: Block[] } };
  if (f.type === "queued") return `Queued, ${f.ahead ?? 1} ahead`;
  if (f.type === "dequeued") return "Started";
  if (f.type !== "assistant") return null;
  const tool = f.message?.content?.find((b) => b.type === "tool_use");
  if (!tool) return null;
  const cmd = tool.name === "Bash" && typeof tool.input?.command === "string" ? tool.input.command : "";
  if (/transcribe/.test(cmd)) return "Transcribing…";
  if (/cut-silences|silence/.test(cmd)) return "Cutting silences…";
  if (/hyperframes\s+render/.test(cmd)) return "Rendering…";
  if (/hyperframes\s+snapshot/.test(cmd)) return "Checking frames…";
  if (/curl[^\n]*-X\s+PUT/.test(cmd)) return "Uploading…";
  return "Working…";
}
