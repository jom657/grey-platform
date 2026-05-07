# Phase 1 — Agentic Foundation

**Goal:** Turn the Client Assistant from a passive Q&A bot into a transparent agent that can take actions inside the app (save memories, search KB, search web), with full visibility into what it did and what it cost.

**Out of scope (later phases):**
- Phase 2: self-management tools (`createAgent`, `createSkill`, `attachSkill`)
- Phase 3: project integration (`searchProjectFiles`, `createTask`, `updateTask`, etc.)

---

## Architecture decisions

### Model routing
- **Default:** Kimi K2.6 (`moonshotai/kimi-k2.6` via OpenRouter) — cheap, strong tool use (MCPMark 55.9%)
- **Auto-escalate to Sonnet 4.6** when:
  - A *mutating* tool is about to run (`saveMemory`, future `createAgent`/`createTask`)
  - Kimi's tool call fails JSON-schema validation 2× in a row (resilience fallback)
- **Stamp `modelUsed` per AgentMessage** (already done) so billing reports can group by model

### Permission tiers
| Tier | Tools | UX |
|---|---|---|
| Auto-execute | `searchKnowledgeBase`, `getProject` (Phase 3), other read-only | Run silently, show "✓ used X" chip |
| Confirm-first | `saveMemory`, `webSearch`, anything mutating | Render approval card in chat → user clicks Approve/Cancel |

### Web search strategy
- Built-in assistant **always tries KB first**
- If KB returns nothing relevant, model proposes `webSearch` tool call → user approves in UI
- Web search itself: prefer **Anthropic native `web_search_20250305`** when escalated to Sonnet/Haiku (free, no key needed). Fall back to Tavily/Brave for non-Anthropic providers.

### Streaming protocol additions
New SSE event types layered on existing `delta`/`done`/`error`:
- `tool_call_proposed` — `{ id, name, args, requiresConfirm }`
- `tool_call_running` — `{ id }`
- `tool_call_result` — `{ id, result, error?, sourceLinks? }`
- `model_escalated` — `{ from, to, reason }`

---

## File-level plan

### Task 1 — Tool registry + types
**New files:**
- `src/lib/agents/tools/registry.ts` — central tool definitions with JSON schema, handler, and `requiresConfirm` flag
- `src/lib/agents/tools/types.ts` — `ToolDefinition`, `ToolCall`, `ToolResult` interfaces

**Tools to register:**
1. `searchKnowledgeBase(query, limit?)` — wraps existing `retrieveContext`
2. `saveMemory(content, type, confidence?)` — writes to `AgentMemory`
3. `webSearch(query)` — uses Anthropic native if model is Anthropic, else Tavily/Brave

### Task 2 — Provider tool-use support
**Modify:**
- `src/lib/agents/providers/index.ts` — add `tools?: ToolDefinition[]` to `ChatParams`, add `tool_use` block type to `StreamChunk`
- `src/lib/agents/providers/anthropic.ts` — pass tools to API, parse `tool_use` content blocks, yield `tool_use` chunks during stream
- `src/lib/agents/providers/openrouter.ts` — same for OpenRouter (uses OpenAI-style `tool_calls`)

### Task 3 — Multi-turn agent loop
**Refactor:** `src/lib/agents/agent-loop.ts` — `streamAgentTurn` becomes a loop:
1. Call provider with tools
2. If response has `tool_use`, decide auto-execute vs propose
3. For auto-execute: run handler, append `tool_result`, recurse
4. For confirm: yield `tool_call_proposed`, persist pending state, return; client re-calls with approval

**New table:** `AgentToolCall` (id, conversationId, messageId, toolName, args, status, result, errorMessage, requiresConfirm, approvedAt, createdAt)

### Task 4 — Approval API endpoint
**New:** `src/app/api/agents/tool-approval/route.ts` — POST `{ toolCallId, approve }` → executes the persisted tool call, then resumes streaming from where it stopped

### Task 5 — UI: tool call cards
**Modify:** `src/components/agents/AgentChat.tsx` and `ClientAssistantPanel.tsx`
- Handle new SSE event types
- Render expandable card per tool call: name, args (JSON), result, source links
- For `requiresConfirm`: show Approve/Cancel buttons until acted on
- For `model_escalated`: small inline badge "↑ Escalated to Sonnet — heavy mutation"

### Task 6 — Update assistant system prompt
**Modify:** `src/lib/agents/assistant-prompt.ts`
- Document available tools and when to use each
- "ALWAYS try `searchKnowledgeBase` first. Only propose `webSearch` if KB returns nothing relevant."
- "When you learn a non-trivial fact about the client, propose `saveMemory`."
- Each tool result must be transparently summarized to the user.

---

## Verification per task
- T1: unit test the registry returns valid JSON Schema
- T2: integration test — Anthropic returns a `tool_use` block, OpenRouter returns one too
- T3: end-to-end — assistant calls `searchKnowledgeBase`, gets results, answers
- T4: e2e — confirm-tier tool waits, approval triggers execution
- T5: visual — tool cards render correctly in both panel and full chat
- T6: behavioral — assistant prefers KB over web; saves memory when warranted

---

## Estimated scope
~6–8 hours of focused work. Each task is committable on its own. After each task I'll show you what changed and let you smoke-test before moving on.

## Open questions for you
1. **Auto-execute `saveMemory`?** Right now I have it as confirm-first to be safe, but you might want it auto-executed (with an undo) since memories are easy to delete. Which do you prefer?
2. **Where should the approval card live for the floating panel?** Inline in the messages, or as a sticky card at the top of the panel?
3. **Should escalation to Sonnet ever happen silently, or always with a visible badge?** I'm assuming visible (you want billing transparency) — confirm?
