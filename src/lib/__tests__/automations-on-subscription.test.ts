// Every automated AI text call runs on Claude through the sidecar (the agency's Max subscription),
// never the pay-per-token Claude API, OpenAI or OpenRouter. These files used to call a provider;
// this keeps them from drifting back. (Agent chat in agent-loop.ts and the multi-model LLM
// visibility check are the deliberate exceptions; embeddings, images and transcription have no
// Claude equivalent.)
import { readFileSync } from "node:fs";
import path from "node:path";

const FILES = [
  "src/lib/agents/skills/executor.ts",
  "src/lib/agents/skills/scheduler.ts",
  "src/lib/agents/memory/extractor.ts",
  "src/lib/agents/memory/summarizer.ts",
  "src/lib/agents/client-updates/column-categorizer.ts",
  "src/lib/agents/client-updates/pattern-selector.ts",
  "src/lib/agents/client-updates/final-assembly.ts",
  "src/lib/whatsapp/ai-task-agent.ts",
  "src/actions/agents/skills.ts",
  "src/actions/clients.ts",
  "src/lib/clients/service-list.ts",
];

const BANNED = [
  /@anthropic-ai\/sdk/,
  /from ["']openai["']/,
  /@\/lib\/agents\/providers["']/,
  /getProvider\(/,
  /ANTHROPIC_API_KEY|OPENAI_API_KEY|OPENROUTER_API_KEY/,
];

describe("automations run on the Claude subscription (sidecar)", () => {
  it.each(FILES)("%s calls no paid AI provider", (file) => {
    const src = readFileSync(path.join(process.cwd(), file), "utf8");
    for (const re of BANNED) expect({ file, match: src.match(re)?.[0] ?? null }).toEqual({ file, match: null });
  });
});
