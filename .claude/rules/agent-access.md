---
paths:
  - "src/lib/agency-agents/**"
  - "src/components/agency-agents/**"
  - "src/actions/agency-agent-*.ts"
  - "src/lib/portal/write-guard.ts"
  - "src/lib/ai-usage/**"
  - "scripts/dev-agent-runner.ts"
---

# AI agent: one agent, two access levels

Design: `docs/superpowers/specs/2026-12-17-one-agent-two-access-levels-design.md` §4-5. Plans: `docs/superpowers/plans/2026-12-17-one-agent-*.md`. Where this file and the design differ, this file (the code) is right. Run tokens, tools, actions and the chat in general: `agency-agents.md`.

There is one agent, key `assistant` (label "AI agent"), for every agency. The old keys `sonic`, `seo`, `content` and `ads` stay in `AGENT_KEYS` only because old chats and work carry them. New chats are always `assistant`. An old `seo`, `content` or `ads` chat runs as `assistant`; an old `sonic` chat never runs and isn't listed.

## The two levels

`AgentChat.access` (`AGENCY` or `TEAM`, required, no default) is set on the server when the chat is created, from the viewer (`accessFor`), never from input, and never changes. `AgentDeliverable` and `AgentProposal` copy it from their chat. Same for every agency, Magnet included.

| | AGENCY chat | TEAM chat |
|---|---|---|
| Started by | An agency user | Our ADMIN / MANAGER / MEMBER in the portal as a team viewer |
| Who sees it | The agency and our team | Our team only. An agency gets "Not found." |
| Who writes | Agency users with write rights, our ADMIN / MANAGER | Our ADMIN, MANAGER and MEMBER |
| Who approves (approve, edit, dismiss, save to Drive, WordPress, Brain) | Agency staff, our ADMIN / MANAGER | Our ADMIN / MANAGER only; a MEMBER sees "An admin or manager needs to approve this." |
| Skills channel | `stable` (reviewed skills only) | `edge` (drafts too) |
| Needs `tool:agents` | Yes (`agentAccessBlock`); the house agency passes without it | No |
| Monthly run, image and data caps | The agency's | None, and it uses none of the agency's allowance |
| Run place | One per agency | `teamRunMax()` over all agencies |
| Switches for a kind's own tool (Business Profile, Content, SEO Fixes) | Apply | Apply (`actionFeatureBlock`) |

If our ADMIN writes in an AGENCY chat, the run is still AGENCY. The chat's level decides, never the viewer's.

## `visibility.ts` is the only door

`src/lib/agency-agents/visibility.ts` decides who sees and writes which work (fails closed: anything not a team viewer is an agency viewer): `accessFor`, `visibleWork` (AgentChat, AgentDeliverable, AgentProposal), `visibleInChat` (AgentChatMessage, AgentFile), `runSees(access)` (a run's own tools; `list_past_work` and the "already has a change waiting" checks use it), `liveTeamWork`, `canWriteInChat`.

**Every new read or write of chats, messages, files, deliverables or proposals goes through it.** `src/lib/agency-agents/__tests__/agent-visibility-guard.test.ts` enforces it: a helper must be called (not just imported), loaders take the viewer, and only listed files may import the engine files. A new place that skips it fails the test. Add a file to the guard's list only with a reason. Route handlers and actions answer a TEAM row to an agency with the same "Not found." as a foreign id.

## What an agency sees of our team's live work

The one exception: an action of ours that went live shows on the client page as a read-only card, chip "Done by your account team".
- `AgentProposal.wentLiveAt` is set when the change really goes out (GBP post PUBLISHED; platform social post PUBLISHED or PARTIAL, or PUBLISHING with a channel already PUBLISHED; HighLevel post SCHEDULED or PUBLISHED). For a scheduled post it holds the scheduled time, which can be in the future, so every read filters on `wentLiveAt` <= now: nothing shows before then. What shows follows `wentLiveAt`, not the status, so a partly sent post that failed afterwards still shows. Dismissing a partly sent social post leaves it PARTIAL and linked.
- Read through `liveTeamWork`, only for `kind ACTION`, with `holds` re-checking the post is out. The view is `byAccountTeam: true`, status DONE, `payload: {}`, no error, no `access`, no Edit, Dismiss, Publish, Undo or chat link (refused on the server too). A profile update lists only the fields ticked on approval. The preview is built from the published post row.
- Shown even when the agency's agents switch is off: the client page then reads "Changes by your account team" and holds only these cards.
- Not shown: drafts, WordPress drafts, Drive saves, deliverables, chats.

## Members

`requireTeamChatWrite()` (`write-guard.ts`) lets any signed-in portal viewer through without a role check; the caller must then check `canWriteInChat(me, chat.access)`. Only three actions use it: `createAgentChat`, `sendAgentMessage`, `stopAgentRun`. Everything else keeps `requirePortalWrite()`, so a MEMBER cannot approve or change anything. `portal-write-guard.test.ts` lists the three by name.

## Runs

- The run token carries `access`. **A token without it is refused** (null), so a run in flight at the deploy loses its token. The design said it counts as AGENCY; the code refuses.
- Sidecar body (`sidecar-run.ts`): `{ runId, agencyId, chatId, agentKey: "assistant", access, channel, prompt, resume?, model?, mcp }`. `agentChannelFor`: TEAM `edge`, AGENCY `stable` (the house agency too). The sidecar refuses AGENCY on `edge`.
- Sidecar folders (claude-sidecar repo): a TEAM run uses `<agencyId>-team` for its OS user, config folder and run folder, so an agency's agent can't read our sessions. `AGENT.md` is followed by `access/agency.md` or `access/team.md`.
- Run places (`run-registry.ts`): `acquireRunSlot({ agencyId, access })` gives one AGENCY run per agency and `teamRunMax()` (`AGENT_MAX_CONCURRENT` minus 1, at least 1) TEAM runs over all agencies; neither takes the other's place. A refused job is delayed 5 s. `AGENT_MAX_CONCURRENT` defaults to 2 and must not be above the sidecar's `SIDECAR_AGENT_MAX` (default 2). With the default of 2, **only one TEAM run at a time**, and one place stays for agencies. (The design said 3 and 2; the code keeps 2 until the sidecar server has memory for 3.) With 1, a team run can hold the only place.
- A reply waiting its turn (QUEUED) fails only after 2 hours (`STALE_QUEUED_MS`), with its own text; a RUNNING one after 30 minutes. The panel shows "Waiting its turn…".

## Usage and limits

- Source `agent-chat-team` (`TEAM_CHAT_SOURCE`) for a TEAM run's tokens. The agency's usage report leaves out every source in `TEAM_SOURCES` (`ai-usage/report.ts`); the platform AI usage page shows them.
- Brain fills ("Fill from website") follow the viewer's level too: our team's need no `tool:agents`, have no cap, count no run and use source `brain-fill-team` (`TEAM_FILL_SOURCE`), from `portal-brain.ts` and from the team's own actions in `clients.ts` (which the portal's client page and Clients table use for our ADMIN / MANAGER). A MEMBER can't fill.
- A run the sidecar refuses before it starts (any HTTP error answer, or busy, no free slot, already running, not available, not configured) is given back to the agency's count (`releaseAgentRun`, in the month it was counted). A run that started and then failed stays counted. Only the sidecar's 400 "agent not available" shows "This agent isn't available yet."; any other 400 is a bug in our request and keeps the generic text.
- A TEAM run adds no row to `AgentUsage` for runs or seconds and has no cap. Its images and keyword spend go to `teamImages` and `teamDataSpendUsd`; `agentUsageSummary` (what agencies read) leaves them out and `teamAgentUsage` returns them to team viewers only (`AgentUsageCard`). Usage recorded for team chats before the deploy stays in the agency's numbers until the month ends.
- The monthly run cap check in `sendAgentMessage` and `chat-run` follows the stored level (AGENCY only). The keyword and search cache stays shared per agency.

## Client side

- `access` is sent to the browser only for team viewers (`accessForTeam` in `chat-read.ts` leaves the key out for agency users).
- One check on the client: `isTeamOnly(access)` in `chat-state.ts`. Team viewers also get the tag ("Team only" / "Agency", `chatTag`), the line above the composer ("Only your team can see this chat." / "The agency can see this chat.") and, on Drive saves in a TEAM chat, "The agency can open this file." (saving shares it with the agency).
- No agent tabs: one chat list and one "New chat" per client or agency.

## Deploy notes

1. The sidecar with `assistant`, `access` and the `-team` folders must be live first.
2. Deploy when nobody is chatting: messages sent between the migration (`20261228000000_agent_access`) and the new version starting can fail.
3. Rolling the code back after the migration breaks creating chats: `access` is required and the old code doesn't send it. Roll forward instead.
4. Until skills are reviewed and an `agents-stable` version exists, an agency can't run the agent.
