# Tools → Content: one list, one button per post

Status: approved direction (mockup), written 2026-11-05. Builds on the placements work (`2026-11-04-content-placements-design.md`).

## Why

The owner's words: the workflow is "too complicated", a normal user with no technical knowledge would be confused, and it has so many steps that "users dont want to use it anymore".

The concrete failure: to write an idea shown in the Tracker, you leave the Tracker, open Blog posts, click Create post, retype the topic and wait 2 to 5 minutes in a dialog you can't close. Retyping also creates a second topic row. Three tabs show the same work in three shapes, and the screen speaks SEO jargon (Tier 1, SERP, entity stack, `forum:1 title:9 small:8`).

## The rule

One list. Every row says, in plain words, where the post stands, and has one button for its next step. Clicking starts the work; nobody fills a form or waits on a dialog.

Success: a team member who has never seen the page can open it and move a post forward without being told how.

## Goals

- Write an idea with one click, in the background.
- Replace the three tabs with one list and simple filters.
- Plain language by default; SEO detail one click away.
- Say what's blocking a post before someone clicks, and offer the fix on the row.

## Non-goals

- The client's view of the project Content tab (`ClientBlogView`) stays as it is.
- The writer prompt, scheduled automation, Automations pages and Blog settings content.
- Bulk write, reordering ideas, a calendar view.

## Anti-goals (a failure even if it works)

- Anything publishes without a person choosing to. Runs started here always produce drafts, including for auto-publish clients (same as Create post today).
- Starting a run writes a different topic from the one clicked.
- A failed run disappears silently.
- Power users lose data they have today: scores, notes and CSV stay reachable.

## The page

Header: title and a short line, then **New post** (primary) and **Find new ideas** (outline). Next row: client filter, a Blog settings gear beside it (with All clients selected it asks which client, as Blog posts does today), a **Show details** switch, and a small menu holding Download CSV and Keyword history.

Filters, with counts:

| Filter | Holds |
|---|---|
| Needs you | Drafts to review, keyword lists to choose from, client asked for changes, client approved, videos to share, anything failed, failed runs |
| Ideas | Topics not written yet, next to be written first |
| In progress | Runs writing or researching now, publishing now, waiting for the client |
| Published | Published and partly published posts, newest first |
| Rejected | Every rejected post with its note, as its own row, including drafts whose topic went back to Ideas. The filter only appears when there are some |

Opens on Needs you when it has anything, otherwise Ideas. A partly published post with a failed channel shows in both Needs you and Published. The Refresh button goes away: the list polls every 15 s while any run is active and refetches after every action.

Empty states give direction: no ideas means "Find new ideas" as the button; nothing in Needs you says "Nothing needs you right now" and points to Ideas.

### Rows

Client name (when All clients is selected), title, one plain status line, placement icons, one button. Clicking a row with a post still opens the post panel. Idea rows keep the remove button.

| Row is | Status line | Button | Does |
|---|---|---|---|
| Idea, score 60 or more | Good chance to rank | **Write this post** | Starts the run |
| Idea, score below 60 | Harder to rank | **Write this post** | Starts the run (today Tier 2 can't be written) |
| Research idea with no score | Not scored yet | **Write this post** | Starts the run |
| Idea typed by the team | Added by your team | **Write this post** | Starts the run |
| Idea, client's setup incomplete | Needs setup first | **Finish setup** | Opens the setup dialog |
| Idea, this client has a run active | Waiting for the current post to finish | none | Shown disabled text only |
| Writing | Writing now. You can leave this page | none | |
| Researching | Looking for ideas | none | |
| Run failed | The reason, in plain words | **Try again** | Restarts the same run. A small dismiss clears it |
| Keyword list waiting | N new ideas to choose from | **Choose ideas** | Opens the chooser |
| Draft, no destinations | Nowhere to publish yet | **Set up publishing** | Opens Blog settings for that client |
| Draft | Draft ready for you to read | **Review draft** | Opens the panel |
| Client asked for changes | The client asked for changes | **See changes** | Opens the panel |
| Waiting on client | Waiting for the client to approve | **View draft** | Opens the panel |
| Client approved | The client approved it | **Publish** | Opens the panel at its Publish to checklist (destinations are still chosen there) |
| Publishing | Publishing now | none | |
| Something failed | "Couldn't post to Google" (the failed destinations) | **Fix it** | Opens the panel at the failed part |
| Video ready to share | Video ready to share | **Share video** | Opens the panel at the video card |
| Published | Published on website, Google and Facebook (live placements) | **Open post** | Opens the live URL, or the panel when there's no website link |
| Rejected | Rejected | **View draft** | Opens the panel |

When a row fits several, take the first in this order: run state, failed, changes, approved, draft, video, published.

"No destinations" means: not on WordPress, WordPress isn't set up for the client, and the post has no social rows other than SKIPPED. Connecting accounts later does not add social rows to an existing draft, and that stays out of scope; the status line clears as soon as WordPress is set up.

Placement icons stay, with their menus. The grey "no video yet" icon only shows with details on, because alone it reads as a real destination. Make Q&A video stays in the post panel.

### Show details

Off by default, remembered in localStorage (the page must work without it). On adds the old columns: keyword, angle, SERP, rank, published date, words, notes, and raw status names including Tier 1 / Tier 2. CSV output is unchanged.

### New post

A small dialog that closes as soon as the run starts. Client (prefilled from the filter), and "What should it be about?" with the placeholder saying leaving it empty picks the best idea. A "More options" expander holds keyword and Local post (with area). When the client's setup is incomplete, the dialog shows the setup content instead of failing.

A typed topic that matches one of the client's unwritten topics (trimmed, case-insensitive) uses that topic instead of adding a duplicate.

With nothing typed, nothing queued and Approve topics first on, the dialog says so and offers **Find new ideas** rather than showing an error.

### Find new ideas

Same shape: client, optional focus, closes on start. If a list is already waiting for that client, it says so and offers **Choose ideas**.

### Choose ideas

Replaces the Keywords tab for pending lists. A dialog listing each keyword as its working title, the service it supports, and a label. Good chance and Harder rows are ticked by default. Not worth writing rows can't be ticked. Rows that couldn't be scored (for example DataForSEO is down) read Not scored yet, start unticked and can be ticked; `approveResearch` must accept them and save them as ideas, since it drops them today. Buttons: **Save N ideas** (`approveKeywordResearch`) and **None of these** (`rejectKeywordResearch`, with the optional note). Show details adds score, signals, rank and AI Overview. After saving, the ideas are on the Ideas filter.

Keyword history in the menu opens the existing run list (`KeywordsView`'s cards) for approved, rejected and auto-picked lists.

### Finish setup

Dialog listing only what's missing, each with its fix: AI Context and website link to the Clients page; the service list uses `ClientServicesCard`. A cancelled client's ideas show no button.

## How a run works

New model `BlogContentRun` (additive migration):

- `clientAccountId`, `kind` (`WRITE_TOPIC` | `WRITE_NEXT` | `WRITE_LOCAL` | `RESEARCH`), `topicId?`, `previousTopicStatus?`, `label` (shown on the row), `status` (`RUNNING` | `DONE` | `FAILED`), `message?`, `blogPostId?`, `researchId?`, `startedById`, `startedAt`, `finishedAt?`, `dismissedAt?`.
- A partial unique index allows one `RUNNING` row per client, which is the atomic guard against double clicks and two people clicking.

`BlogAutomationConfig.manualTopicId` (new) pins the topic.

Starting (`startBlogRun`, a lib function used by every entry point, gated by `requireAdminOrManager`):

1. Check the client as `createBlogPostNow` does today, plus the setup checks above.
2. Refuse when 3 runs are active across all clients: "3 posts are being written. Try again when one finishes." This protects the Max subscription; my number, a constant.
3. Insert the `RUNNING` row. A unique conflict returns "A post is already being written for this client."
4. For `WRITE_TOPIC`: a PARKED topic becomes QUEUED (old status saved on the run). Set the manual flags and `manualTopicId`.
5. Start `runBlogSkillFor` without awaiting (the `startAutomationForClient` pattern) and return at once.

`buildBlogContext` writes `manualTopicId` when it's set on a manual run and that topic is still QUEUED, not the first in the queue. If that topic is gone, the run stops rather than writing another one.

Finishing (always, in a `finally`): success means a draft or list was actually stored, as `createBlogPostNow` and `runKeywordResearchNow` check today; otherwise `FAILED` with `sidecarMessage`'s text. Clear the manual flags and `manualTopicId`. On failure, restore a Tier 2 topic to PARKED. Send the starter an in-app notification with a link (the pattern in `src/lib/blog/notify.ts`), and if they're on the page, a toast naming the post with a Review action.

Staleness: a `RUNNING` row older than 20 minutes is `FAILED` ("This took too long. Try again"), checked when the list loads and before starting a run, so a server restart can't lock a client forever.

The scheduled fan-out skips clients with a `RUNNING` row, in `filterDueBlogClients` (Blog only, per the rule that automations stay independent). A start is refused when the client has an active Blog `SkillRun` from the schedule, with the same "already being written" message.

Scheduled runs (owner's decision): the list shows only their busy state. Readiness reads active Blog `SkillRun`s (`activeRunsByClient`), and that client's ideas show the "Waiting for the current post to finish" line with no button. Scheduled failures stay in Automations and Discord, and the scheduler writes no `BlogContentRun` rows.

`createBlogPostNow` and `runKeywordResearchNow` have no callers left and are removed, along with `CreatePostDialog` and `ResearchDialog` once replaced. Check for other callers first.

Rejecting a draft returns its topic to the Ideas list, with one change: a research topic with a score below 60 goes back to PARKED instead of QUEUED, so a scheduled run can't rewrite a harder keyword the team just turned down. The rejected draft stays reachable on the Rejected filter. These extra rows are for the list only: `buildTrackerRows` output and the CSV keep today's shape.

## Pure view logic

One tested function in `src/lib/blog/content-row.ts`: given a tracker row, its active or failed run, and client readiness, it returns the filters it belongs to, the status line, and the action. The tables above are its test cases. `needs-you.ts` and `NeedsYouStrip` are removed; `tracker.ts`'s row data stays the source. `getBlogTracker` / `getProjectBlog` return runs, pending keyword lists as rows, and per-client readiness.

## Where it appears

- `/tools/content`: the new list replaces `ContentTabs`, `TrackerView` and `BlogPostsView`. Old `?tab=` links still open the page: `keywords` lands on Needs you, the others on the default filter. YouTube and Meta connect returns keep their toasts.
- Project → Content, team view: the same component locked to the client (no client column, no filter). The "Create posts in Tools → Content" link and the Keyword research section go away. `ClientBlogView` is unchanged.

Copy on other pages that names the old tabs (for example notifications, Discord texts, `AWAITING_KEYWORD_APPROVAL` guidance, and empty states) is updated to the new words.

## Design

Use the existing app theme and `docs/ui-patterns.md`, including §13.5 on shared edges. Rows are bordered rows, not cards. At most one filled button per row; only Write this post, Review draft and Publish are filled. The button column has a fixed width so buttons line up. Sentence case for everything new, no new uppercase labels. Works at phone width with the button dropping under the text. Verify in light and dark in the browser.

Words to avoid on the default view: tier, SERP, entity stack, queue, parked, agent, sidecar.

## Calls made without the owner (check these)

- Tier 2 ideas can be written, labeled Harder to rank.
- One run per client; 3 at once overall.
- The grey no-video icon is hidden unless details are on.
- The Rejected filter exists only when needed.
- Failed runs stay in Needs you until retried or dismissed.
- The list opens on Needs you.
- Idea labels come from the score (60 or more is Good chance), not from whether the topic is queued or parked.
- A rejected harder keyword goes back to PARKED, so the schedule won't rewrite it.
- Rejected drafts stay listed on the Rejected filter.
- Keywords that couldn't be scored can be saved as ideas, unticked by default.

## Left to the builder

Component and file structure, polling implementation, how the panel focuses Publish to, dialog layout, and exact helper copy within the rules above.

## Sources

[Trello card buttons](https://www.atlassian.com/blog/trello/butler-power-up-trello-automation), [Linear Triage](https://linear.app/docs/triage), [NN/g progressive disclosure](https://www.nngroup.com/articles/progressive-disclosure/), [n8n idea-to-approval workflow](https://n8n.io/workflows/18901), [Airtable content calendar guide](https://draft.dev/learn/airtable-content-calendar), [Buffer draft approvals](https://support.buffer.com/article/665-managing-and-approving-draft-posts).
