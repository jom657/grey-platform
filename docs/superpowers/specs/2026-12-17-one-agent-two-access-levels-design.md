# One agent, two access levels, and live website edits

Status: approved by Jom 2026-12-17 (section 11 goes to Bryce; built with the calls as written until he says otherwise). Builds on `2026-12-08-agency-agents-design.md` and `2026-12-10-agent-workbench-design.md`.
The full website builder is a separate design, written after this one.

## 1. What and why

Agencies should work with **one** AI agent instead of three tabs (SEO, Content, Ads). It does everything an agency needs to support its clients: audits, keyword research, reports, new pages, page edits and optimizations.

It must not build a whole website for them. We charge agencies for that (Bryce, 2026-12-17). Our own team does need the full agent, website builds included, inside the platform.

**Decided by Bryce and Jom (2026-12-17)**
- One agent for agencies, with every support skill.
- Agencies can make new pages and edit and optimize pages themselves. They can't build a full site.
- The limit is for agency access only. Our admins, managers and members get the full agent.

**Goals**
- One chat, one agent, for agencies and for us.
- The server decides what a chat may do. Hiding a button is never the only protection.
- Our team's chats and unfinished work stay private to us.
- An agency can change a live WordPress page, see exactly what changes first, and undo it.
- A request for a full site reaches us as a sales lead.

**Not in this design**
- The full website builder (next design). Until it exists, our team's agent has no build skills either and says so.
- Monthly SEO report and sales proposal skills. They are new skills in the sidecar library and need no platform change.
- SEO plugin titles and descriptions (Yoast, Rank Math), and pages made with Elementor, Divi or similar. See 6.6.
- Anything taken from Sonic. Its license is for one user and bans using its skills in our agents. New skills come from our team's own material.

**Would make this a failure:** an agency user reading one of our build chats, a client's live page broken with no way back, or an agency getting a 30-page site out of "just one more page".

## 2. How it feels

| Who | Says | What happens |
|---|---|---|
| Agency | "Audit Acme's service pages and fix the weak ones" | The agent audits, then shows one card per page with the old and new text. They approve, the page changes, and the card has Undo |
| Agency | "Make a page for water heater repair in Austin" | A page draft in WordPress after approval, then a Publish button |
| Agency | "Build Acme a new website" | "Full website builds are a separate service. I can prepare a request for your account manager." One click sends it to us |
| Agency | Asks for an 11th new page this month | "Acme has used its 10 new pages for this month." Edits still work |
| Our member | "Audit Acme's site" | A team-only chat. A manager or admin approves anything that changes a live account |

## 3. Approaches

**How to split the access**
- **A. One agent; each chat has an access level (chosen).** The level is set when the chat starts, from who started it. One skill library, one set of tools, one check.
- B. Two agents, "agency" and "team". Two instruction files and two sets of everything to keep equal. Jom already ruled out parallel copies (2026-12-09).
- C. Decide per message. An agency user could continue a chat where our team's agent has already read or written things they shouldn't see.

**How to edit live pages**
- **A. Exact find-and-replace through WordPress's own API (chosen).** WordPress only accepts whole pages, so the server reads the page, replaces only the chosen text and sends it back. The layout survives. It uses the login clients already give us and needs no plugin.
- B. Rewrite the whole page from the agent's text, as drafts work today. It would destroy the layout of a live page.
- C. Install a plugin on each client's site. It can do more (Elementor, SEO fields) but needs an install per client. Good second step, see 6.6.

**Existing projects checked** (web search only, 2026-12-17; code and licenses not reviewed)
- [GravityKit Block MCP](https://www.gravitykit.com/introducing-block-mcp/): edits Gutenberg block by block and relies on WordPress revisions. It needs its plugin on every site.
- [InstaWP mcp-wp](https://github.com/InstaWP/mcp-wp): a separate server that edits with find-and-replace.
- [WordPress/agent-skills](https://github.com/WordPress/agent-skills): the official skills, aimed at developers.

Recommendation: build the edit ourselves. It is a small addition to our WordPress client, and these servers would hold client logins outside our approval, agency and safe-mode checks. Find-and-replace is the approach worth copying. GravityKit's plugin is the first thing to evaluate if we take step C.

## 4. Part A: one agent

- New agent key **`assistant`**, shown as **"AI agent"**. The three tabs go away in `AgentChatSheet` and `AgencyAgentsWorkspace`.
- **Skills don't move.** A new sidecar folder `platform-agents/assistant/` holds `AGENT.md` with `skillsFrom: [seo, content, ads]` and the shared `client-voice-rules`. The run folder gets the skills from those folders. The Discord plugins read the same folders, so they are unaffected. The skill check, the stable export and the run folder all learn `skillsFrom`: the check fails if two of those folders have a skill with the same name, and a draft skill dropped from the stable version is also removed from the assistant's skill list.
- The agent's Brain sections are all the sections the three agents had.
- **Old chats stay.** All chats are in one list. Sending a message in an old SEO, Content or Ads chat continues it with the new agent. Old work can still be approved.
- **One switch per agency:** `tool:agents`. The separate `agent:seo`, `agent:content` and `agent:ads` switches are no longer read or shown. An agency with `tool:agents` on gets the whole agent.
- New Drive saves go to `AI agents/<folder>`, without a folder per agent. Files already saved stay where they are, and saving one again replaces it in place.

## 5. Part B: two access levels

### 5.1 The level belongs to the chat

`AgentChat.access` is `AGENCY` or `TEAM`, set by the server when the chat is created and never changed:

| Started by | Level |
|---|---|
| An agency user | `AGENCY` |
| Our admin, manager or member, in the portal as a team viewer | `TEAM` |

This is the same for every agency, Magnet included. `AgentDeliverable` and `AgentProposal` get the same column, copied from their chat, because they only store the chat's id.

| | `AGENCY` chat | `TEAM` chat |
|---|---|---|
| Who sees it | The agency and our team | Our team only |
| Who can write in it | Agency users, our admins and managers | Our admins, managers **and members** |
| Skills | Reviewed skills | Every skill, drafts included, and later the build skills |
| Needs `tool:agents` | Yes | No. We can work for an agency that hasn't turned agents on |
| Monthly run, image and data limits | The agency's | None, and it uses none of the agency's allowance |
| New page limit (7.1) | Yes | No |
| Per-agency switches for Business Profile, Content and SEO Fixes | Apply | Apply, because those features run for that agency |
| `tool:website-edits` (6.7) | Yes | No |

If our admin writes in an `AGENCY` chat, the agent still runs at the agency level.

`tool:agents` is checked in four places today: the chat, the run, when an action is proposed and when it is approved. All four follow this table, or our team could chat but not save a draft.

### 5.2 Private team work

- An agency user never gets a `TEAM` chat, its messages, files, live updates or saved work. The answer is the same "Not found." as for another agency's record.
- **One exception:** an action that changed something live. The agency sees it on the client page as "Done by your account team", with the preview, its image, and the result link. This follows a new `wentLiveAt` time, set when the change goes out, not the status: a post that reached two of three channels and then failed still shows.
- **That card is read-only for the agency.** No Publish, Undo, Edit or link to the chat, refused on the server too. A draft our team made in WordPress isn't live, so it doesn't show.
- **Saving to the client's Drive shares it.** The agency can open that folder, and so can its agent. The Save button in a `TEAM` chat says "The agency can open this file."
- **Waiting work doesn't block the other side.** "Already has a change waiting" checks, today's Business Profile one included, look only at `AGENCY` work for an agency run. A `TEAM` run looks at both. If both propose the same change, the second to be approved is stopped by the "changed since" check.
- An agency-level run can't see team work through the tools either: `list_past_work` returns only `AGENCY` work.
- All of this lives in one helper, `src/lib/agency-agents/visibility.ts`, used by every read and write of chats, messages, files, deliverables and proposals. A test lists those places and fails when a new one skips it.

### 5.3 Members

Members can start, write in and stop `TEAM` chats. A second guard next to `requirePortalWrite()`, `requireTeamChatWrite()`, allows only those three actions, and the portal write test lists them by name.

Everything that changes something stays with admins and managers: approve, edit or dismiss an action, save to Drive, send to WordPress, publish, undo, accept a Brain update. A member sees "An admin or manager needs to approve this."

### 5.4 Runs

- The run token carries `access`. A token without it counts as `AGENCY`.
- The sidecar request carries `access` too, required for `assistant`. `TEAM` uses the edge channel (drafts included) and `AGENCY` the stable one (reviewed only). The sidecar refuses `AGENCY` with edge. This replaces today's rule that the house agency gets edge.
- **Separate folders on the sidecar.** Today every run for an agency shares one config folder and one system user, and that folder holds past sessions. `TEAM` runs get their own folder and user (`<agencyId>-team`), so an agency's agent can't read our sessions from disk.
- `AGENT.md` is followed by `access/agency.md` or `access/team.md`. The agency text says what to do when someone asks for a full site (7.2). The team text says the builder isn't here yet.
- **One place is always kept for agencies.** Today the platform worker and the sidecar each run 2 agents at a time, first come first served, so two of ours would make every agency wait. Both go to 3, with at most 2 `TEAM` runs at once, on both sides. If the server can't take 3, it stays at 2 with at most 1 `TEAM` run. This replaces the house limit.
- Usage is recorded with source `agent-chat-team`. The agency's usage card leaves it out; our AI usage page shows it. Team images and data spend are counted in their own `AgentUsage` columns.

### 5.5 Existing data

The migration sets `access` from who created the chat: an agency user gives `AGENCY`, anyone else `TEAM`. Work whose chat no longer exists becomes `TEAM`. Agencies would stop seeing chats our team started in their portal, which is the point.

## 6. Part C: live page edits

### 6.1 Reading: `wp_read`

A new read-only agent tool using the client's saved WordPress login. It lists pages and posts, or returns one by id or address: title, status, the stored content, the public link, and whether the agent can edit it. It returns only published and draft content, and never the login.

**Only public websites.** An agency user can type any `https://` address into the WordPress settings, and our server would call it, private addresses included. The client access page already has the right guard (`src/lib/client-access/wordpress.ts`: public addresses only, checked before every call, redirects only within the same site). It moves into the shared WordPress client, so every WordPress call and public page read uses it. This comes first, because it fixes a weakness that exists today.

### 6.2 Proposing: `wp_page_edit`

`propose_action` gets a new kind for published pages and posts:

`{ wordpressId, type page|post, reason, title?, edits?: [{ find, replace }] }`, with up to 20 edits and at least one change.

It is refused when:
- a `find` text doesn't appear exactly once in the stored content
- the page uses a page builder, or the words of the `find` text aren't on the page visitors see (6.6). Only visible words are compared, ignoring tags, spacing, and curly or straight quotes and dashes. If the site blocks our server, WordPress's own rendered version is used
- the saved login doesn't have WordPress's `unfiltered_html` right. Without it WordPress silently removes embeds and forms from the whole page on save, and Undo couldn't put them back. The card says: "This WordPress login can't save this page safely. Use an Editor or Administrator login."
- the finished page would contain a script, iframe, form, style, event handler, `javascript:` link or shortcode that it didn't have before
- the result would break the page's WordPress blocks (an opening without its closing)
- the page already has a change waiting: "This page already has a change waiting. Approve or dismiss it first."

The server stores the page's link and a fingerprint of its content with the proposal. These checks run on the finished page, not on each edit alone.

### 6.3 Approving

The card shows the page link, the reason, and each change as before and after. Staff can edit the new text. The page, the text it replaces and the fingerprint are fixed on the server.

On Approve:
1. Read the page again. If it changed since the proposal, stop: "The page changed since this was proposed. Ask the agent to propose it again."
2. Run every check in 6.2 again on the finished page, because staff may have edited the text.
3. Save a copy of the current title and content (`AgentPageChange`).
4. Write the change.
5. Read it back. If WordPress stored something different, the card says so. It also says the site may show the old version until its cache clears.

If the run dies between 3 and 5, approving again first checks whether the change is already there, so it is never applied twice. WordPress can't lock a page, so someone saving in the same second could be overwritten. WordPress's own revisions cover that.

### 6.4 Undo

A done page edit has **Undo** for 180 days, then the saved copy is deleted. Undo puts back the saved title and content. If the page was changed after the edit it refuses: "The page changed after this edit. Undo it from Revisions in WordPress." The confirmation names the page.

### 6.5 Publishing a new page

Drafts the agent made get a **Publish** button, with a confirmation that it goes live. It works only while the page is still a draft. The agent can't publish; only a person can.

### 6.6 What it can't edit yet

Two limits come from WordPress itself:
- **Page builders.** Elementor keeps the page in its own data, so changing the normal content doesn't change what visitors see. Divi, WPBakery, Beaver, Bricks and Oxygen have similar problems. For these the agent writes the new text as a list to paste in by hand.
- **SEO titles and descriptions.** WordPress doesn't accept writes to Rank Math's fields unless the site allows it, and [Rank Math says it has no API for this](https://support.rankmath.com/ticket/post-rankmath-title-tag-and-meta-description-using-wp-rest-api/). We expect the same from Yoast (not confirmed). These stay in SEO Fixes, applied by hand.

A small plugin of ours would remove both limits. It is already noted as "SEO Bridge" for SEO Fixes v2.

**Check this before building Part C.** We don't know how many clients use each builder, and the Sonic sites our team builds may not be WordPress at all. A read-only command, `npm run sites:check`, counts the active clients' websites by type (standard WordPress, each builder, not WordPress) and how many have a saved WordPress login. It runs on production, from the container, and prints only totals. If fewer than half of the WordPress sites are standard, we do the plugin first. With fewer than 20 clients on the platform the result says little, so we ask Bryce which builders the agencies use instead.

### 6.7 Switch and safe mode

- New feature **`tool:website-edits`** ("Website edits") covers live edits, publishing and undo. New agencies get it, and existing ones get it through the agents launch switch. The team can turn it off per agency. It limits agency access only, and Undo works even when it is off.
- Every WordPress write keeps the current guard: refused under `OUTBOUND_MODE=off`, allowlist only under `test`. Nothing changes on a real site until switch-over.

## 7. Part D: keeping full builds out of agency access

No single rule can tell "a page" from "part of a site", so there are four:

### 7.1 A limit on new pages

- **10 new pages per client per month** for agency access.
- **30 new blog posts per client per month**, as a separate limit. Without it, a site could be built out of "posts".
- Normal edits don't count. Two things do count as a new page (or post): filling a WordPress draft the agent didn't make, and an edit that more than doubles a page and adds over 2,000 characters. Otherwise someone could make blank pages by hand and have the agent fill them.
- Defaults in `SystemSettings` (`agentDefaultMonthlyPageCap`, `agentDefaultMonthlyPostCap`), with overrides per agency that our team sets. The house agency has no limit, like the other limits.
- A page counts when it is created in WordPress, from an action card or a deliverable. A failed attempt is given back; deleting the page later isn't.
- Counted in a new `ClientAgentPageUse` row (client, month, pages, posts) with one conditional update, so two approvals can't both take the last one.
- `propose_action` also refuses when used plus waiting pages reach the limit, so staff don't get cards they can't approve.

### 7.2 The agent says no, and offers a request

The agency instructions define a full build: a new site, a redesign of a whole site, or a set of pages that together make one. The agent answers "Full website builds are a separate service. I can prepare a request for your account manager." and proposes a `website_request` card: `{ summary, pages? }`.

When agency staff press **Send request**, our admins and managers get an in-app notification that links to the client, plus a Discord message when sending is on. One request per client every 7 days. This kind doesn't exist in `TEAM` chats.

### 7.3 No website files

Files ending in `.html`, `.htm`, `.css`, `.js`, `.php` or `.zip` from an agency-level run aren't saved. The reply says "Website files aren't included." Reports are PDF, so they aren't affected.

### 7.4 Nothing to build with

Agency access never gets tools for hosting, domains, templates, menus or creating a site. The builder's skills will sit in a separate sidecar folder that only `TEAM` runs load.

**Known gap:** an agency could still have the agent write a lot of page text in chat and paste it into a site by hand. We can't block that without blocking normal writing work. The monthly run limit caps it.

## 8. White label

1. **Whose accounts?** WordPress uses the client's own saved login, as today, with no fallback. Other tools keep the current order.
2. **Sender:** no client email. Notifications go to our team only.
3. **Does it reach the client?** Only through their website, after a person approves.
4. **Roles and isolation:** portal code stays on `tenantDb`. `access` is a second filter inside the agency. New models `AgentPageChange` and `ClientAgentPageUse` go in `TENANT_MODELS`.
5. **Per-agency features:** `tool:agents` and `tool:website-edits`, checked on the server when proposing and approving.
6. **Data:** no MagnetOS or analytics data involved.
7. **Agents and intake:** agency access stays limited to one agency by its run token.
8. **Wording:** agencies see "account manager" and "your account team", never "Magnet" or "MagnetOS".

## 9. Tests

- **Access:** an agency user gets "Not found." for a `TEAM` chat, message, file, live stream, large file, deliverable and proposal. Same for another agency. A done team action shows without its chat.
- **Level:** it comes from who created the chat, and input can't set it. An admin writing in an `AGENCY` chat runs at the agency level. A token without `access` is `AGENCY`.
- **Members:** can create, send and stop in `TEAM` chats, and are refused every other write and any write in `AGENCY` chats.
- **Limits:** team runs use none of the agency's allowance. The 10th page works and the 11th is refused, also when two are approved at once. A failed page is given back.
- **Limits can't be dodged:** posts, filled blank drafts and oversized edits are counted.
- **Team work shown to the agency:** a partly sent team post shows, with no buttons, and the agency can't publish or undo it by calling the server. A waiting team change never blocks or is mentioned to an agency run.
- **Addresses:** private addresses and redirects to other sites are refused on every WordPress call.
- **Edits:** each refusal in 6.2, at proposal and again after a staff edit, a changed `find` or page id sent by hand, text with apostrophes, a page changed before approval, a retry after a crash, undo, undo after a later change.
- **Safe mode:** edit, publish, undo and Discord refused under `OUTBOUND_MODE=off`; the in-app request still works.
- **Sidecar:** `AGENCY` with edge is refused, the two levels use different folders and users, duplicate skill names fail the check, the stable version lists no dropped skill, and two `TEAM` runs leave room for an agency run.
- **Old data:** the migration's levels; old chats continue and old work can be approved.

## 10. Rollout

Each step can ship on its own.

0. **The public address guard** for WordPress calls (6.1). Small, and useful without the rest.
1. **Sidecar:** the `assistant` agent and access levels, with the old agent keys still accepted. Deployed first, with Jom's go-ahead.
2. **Platform, Parts A and B**, then Part D. Our team can use it right away.
3. **Skill review.** All 40 skills are still drafts and there is no `agents-stable` version, so agencies can't run the agent at all until someone on our team reviews skills and we tag a version. This can start now.
4. **`npm run sites:check`**, then Part C or the plugin, depending on the result.
5. Agents launch switch on, when the reviewed skills are live.

Docs to update: a new rules file `.claude/rules/agent-access.md` (the agency agents file is at its size limit), `docs/MCP-REFERENCE.md`, and the user guide.

## 11. For Jom and Bryce

Calls I made that you may want to change:
1. **10 new pages and 30 new blog posts per client per month.**
2. Agencies can **publish** new pages and live edits themselves after approving, with no check by us.
3. Agencies see our team's **finished** work on their client, but not our chats or drafts.
4. Members can chat but not approve.

Question for Bryce: when an agency asks for a full website, is an in-app notification plus Discord enough, or should it go somewhere else?
