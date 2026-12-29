---
paths:
  - "src/lib/websites/**"
  - "src/components/websites/**"
  - "src/actions/websites.ts"
  - "src/app/(dashboard)/websites/**"
  - "src/app/api/websites/**"
  - "scripts/dev-website-builder.ts"
---

# Websites (our team's website builds)

Our team builds client websites in a chat with the "website agent" (`/websites`). Phase 1a: the page, chat and queue exist; the real builder does not yet. Plan: `docs/superpowers/plans/2026-12-29-website-builder-1a-websites-page.md`; spec: `docs/superpowers/specs/2026-12-27-website-builder-design.md`.

## Who may enter

Only a signed-in, active ADMIN, MANAGER or MEMBER. AGENCY users (Magnet Marketing's own logins too), CLIENT users and signed-out visitors get "Not found.". `websiteUser()` (`src/lib/websites/access.ts`) decides, from the `User` row, never the session's role. **Every exported function of the actions, pages and routes begins with it** and refuses on `null`, before reading anything else. The worker asks `teamMember()` again when a queued message runs.

`src/lib/websites/__tests__/team-only-guard.test.ts` fails when an entry point doesn't begin that way (new files are found by folder), when other code names `WebsiteBuild` / `WebsiteMessage` / `WebsiteFile`, or when a file outside its short list (`MAY_IMPORT`: the Websites code, pages, routes, screens and the worker's start-up) imports values from `lib/websites` or `actions/websites`. Screens may import only `stages` and the actions, and server actions go only in `src/actions/websites.ts`. The three models are in `PLATFORM_ONLY_MODELS`. Nothing about builds goes into portal data, `/api/ext`, the MCP servers, the public guide or the API docs; the one trace in `/portal` is a link on the client page, shown to the team viewer only. No file goes to Drive and nothing is sent to a client.

## Switching it on

Off by default. `PLATFORM_ENABLED_MODULES=websites` shows the pages (off: pages and routes 404, actions answer "Not found."). Runs also need `agentWorkerExpected()`: `AGENTS=on`, or `OUTBOUND_MODE=live`. The worker starts from `src/instrumentation.ts`, where the agent worker does. **It stays off in production until 1b.**

## The builder's format (1b must follow it)

`src/lib/websites/builder-run.ts` is the source of truth: `BuilderRequest` (signed `POST /platform/website`; no run token, no MCP address), `BuilderDone` (the last frame) and the reader. Read the types there.

- The stream is `/platform/agent`'s: SSE `data:` frames; `queued`, `assistant` (text or tool use, with usage), `result` (usage), then `done`, or `error`.
- `access` is always `"TEAM"`; refuse a run without it. 404 reads as "The website builder isn't connected yet."
- `client.file` is the text of `_CLIENT.md` (`client-file.ts`): an allow list of Brain sections and the agency playbook. Never credentials, `legacy` or `sectionData`.
- `client.slug` is the client's folder, the same for all of that client's builds, so a later step sees the earlier site.
- `resume` carries the session id and the new message alone; `prompt` carries the transcript for a fresh session.
- `build.stage` and `build.stagingUrl` are optional; left out, the saved value stays. An unknown stage or a link that isn't plain https is ignored.
- Files: the AI agent's name rule, 5 MB each, 10 MB and 20 files a run.

**Stages** (`stages.ts`): intake, brief, direction, homepage, motion, template, plan, bulk, qa, launch, then `complete`.

## Queue, stale replies, usage

- Queue `website-builder`, concurrency 1: **one step at a time over all agencies**. Without Redis it runs inline, in development only; production marks the reply failed. A run times out after 25 minutes.
- One active reply per build. RUNNING over 30 minutes or QUEUED over 2 hours is marked FAILED on the next read or send (`failStaleReplies` in `read.ts`). Stop marks it STOPPED.
- The writer gets an in-app notice when the reply is ready or has failed.
- Tokens go to `AiUsageEvent` with source `website` (left out of agency reports). No agency limit, no `AgentUsage` row.
- A build with no update and no message for 2 years is deleted, with its messages and files.

## Trying it on this PC

`.env` must point at a `platform_*` database, with `OUTBOUND_MODE=off`. Set:

```
PLATFORM_ENABLED_MODULES=websites
AGENTS=on
CLAUDE_SIDECAR_URL=http://127.0.0.1:8791
CLAUDE_SIDECAR_TOKEN=<any made-up text: the platform needs one, the stand-in ignores it>
```

Run `npm run website:dev-builder` in one terminal and `npm run dev` in another. The stand-in (`scripts/dev-website-builder.ts`, frames in `dev-builder-frames.ts`) never starts Claude. While `CLAUDE_SIDECAR_URL` points at it, other sidecar features fail; put it back afterwards.

A message that is just one of these words picks a case; anything else is a normal step, which moves the build to the next stage (forgotten when the stand-in restarts): `pictures` (three pngs and a text file), `long`, `slow` (a minute; try Stop or a reload), `bad` (values the platform must ignore), `fail`.

## What 1b still has to do

- The builder container, the 66 skills, the jail, per-client workspaces and their backup.
- The sidecar's `/platform/website`, refusing a run without `access: "TEAM"`.
- The four skills that touch MagnetOS or passwords pointed at the platform (spec 4.5); image and search-data costs.
- Long background jobs, files over 5 MB, then switching it on.

Staging and live site changes are phases 2 and 3.
