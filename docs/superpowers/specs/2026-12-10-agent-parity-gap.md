# Agent parity: Discord agents vs platform agents

Date: 2026-12-10. Goal (Jom): agencies use the agents in the platform the same way Magnet uses them through Discord.

Source: a read-only look at the agent server (31.220.63.80) on 2026-12-10: each agent's `CLAUDE.md`, its skills folder, and the last 60 days of its session logs (counts only: messages, skill files opened, scripts run, services and MCP tools called). No client data, Sonic plugin files or credentials were copied. Compared with the platform as built (Plans 1 to 5, local `main`).

## 1. What the Discord agents actually do (last 60 days)

| Agent | Discord messages | Active days | Main work |
|---|---|---|---|
| Sonic (3 instances) | 3,346 | 27 to 42 each | Builds and edits client websites (Hostinger API, preview sites, Search Console, Canva assets). The busiest agent by far. |
| SEO | 2,157 | 51 | Client onboarding, monthly SEO report PDFs, local SEO upgrades, GBP edits and posts, audits, press releases, tasks |
| Content | 1,374 | 46 | Social posts scheduled in HighLevel, Canva graphics, client video packs, photo work, GA4/GSC setup, ads PDF reports |
| Ads | 1,117 | 45 | Daily ad briefings, Meta and Google Ads data and builds, LSA lead status, GTM, ad reports |
| Ops (internal) | 1,025 | 47 | Team task management; not an agency agent |

**Most opened skills** (times a skill file was read; skills are mostly read, not called by name):

- SEO: `seo-onboard` 373, `monthly-seo-report-pdf-v2` 116, `local-seo-sop-upgrade` 62, `seo-audit-growth-plan` 36, `link-gap-finder` 17, `photo-optimization` 15, `press-release` 15, `gbp-audit` 13, `competitor-link-audit` 10, `whitelabel-seo-report` 10, `seo-onboard-audit` 10, `gbp-post-status-check` 8.
- Content: `ga4-gsc-setup` 114, `client-video-pack` 51, `ads-pdf-report` 49, `photo-optimization` 46, `social-brand-guide` 15, `call-transcriber` 14.
- Ads: `ads-pdf-report` 14, `browser-automation` 5, `ads-build` 3, plus its own scripts (daily briefing 57 runs, LSA lead status 29, Meta fetch 18, GTM 47).

**How they work:** mostly by running scripts (Bash: 1,500 to 11,000 calls per agent) against live systems, not by writing text:

- Google APIs: Business Profile edits and posts, Sheets, Drive, Search Console, GA4
- Client WordPress sites
- HighLevel: social planner (478 calls from Content), contacts, leads
- Ads: Meta Graph API, Google Ads API
- Canva MCP: designs and image generation (437 calls from Content)
- Hostinger: website builds
- openpr.com: press releases
- MagnetOS MCP: create and update tasks (about 300 calls from SEO)
- Gmail: drafts and sends
- SEO Utils MCP: DataForSEO plus the local rank database (227 calls from SEO)

## 2. What the platform agents can do (as built)

- Agents: SEO, Content, Ads. Sonic is blocked (`RUNNABLE_AGENT_KEYS`).
- Tools (`/api/agent-mcp`): read the client (facts, Brain, playbook), analytics KPIs, map grid and Search Console rankings, tasks, past work; **propose** a deliverable, a Brain update or a task. Nothing goes live from a tool.
- Built-in tools: Read, Glob, Grep, Write and Edit in `./out`, WebFetch, WebSearch, Skill. **No Bash**, so no scripts, PDFs, image or video processing.
- Staff turn a deliverable into: Copy, Save to Drive, WordPress draft.
- Skills: 40 drafts (SEO 20, Content 10, Ads 9, one shared). Other agencies get only reviewed skills, so today they get none.

## 3. The gaps, largest first

1. **Web building (Sonic).** The most-used agent has no platform version (Plan 3b, licence: runs only on 31.220.63.80).
2. **The most-used skills aren't ported.** Of the top skills above, only `seo-audit-growth-plan`, `press-release`, `gbp-audit` and `competitor-link-audit` are among the 40. Missing: onboarding (`seo-onboard`, `seo-onboard-audit`, `local-seo-sop-upgrade`), the report skills (`monthly-seo-report-pdf-v2`, `whitelabel-seo-report`, `ads-pdf-report`), `client-video-pack`, `social-brand-guide`, `call-transcriber`, `link-gap-finder`, `gbp-post-status-check`, the ads daily briefing. Several ported skills show little Discord use.
3. **Doing, not only writing.** Discord agents post to GBP, schedule social in HighLevel, edit WordPress, build paused ad campaigns, design in Canva, create tasks. Platform agents only propose. Most of these jobs already exist as platform features (GBP posts and replies, Content, SEO Fixes, Photos, LSA, tasks, WordPress drafts), so an approved deliverable could be handed to that feature instead of a new live path.
4. **Files and reports.** Discord delivers PDFs, Google Docs and formatted Sheets made by scripts. Platform agents can only write text files in `./out`, with no Bash.
5. **Images and design.** Canva and image generation are heavily used; the platform has neither (`generate_image` is a follow-up).
6. **Data the agents read.** SEO Utils (DataForSEO keyword and SERP data, the rank database) is SEO's main data source; the platform has stored rankings and Search Console only. Paid keyword data is still Jom's decision. Ads needs read access to the agency's Google Ads and Meta accounts (the platform has the connections; the agent has no tool for them).
7. **Client knowledge.** Discord reads `~/clients/<slug>/_CLIENT.md`; the platform reads each client's Brain, filled per client (Fill from website).

## 4. Suggested order

1. **Deploy what's built** (sidecar push and deploy, platform push, production settings, launch switch). Magnet, as the house agency, gets the edge channel with the drafts, so the team can compare platform and Discord on the same clients.
2. **Agent actions after approval** (one plan): deliverable types that the platform's own features carry out once staff approve (GBP post, social post scheduling, task, WordPress page or post draft), plus a document tool (PDF and Google Doc from the agent's Markdown) and `generate_image` with its cap.
3. **Skill wave 2**, chosen by the usage above: onboarding, reports, video pack, brand guide, ads briefing. Review wave 1 at the same time and tag `agents-stable`.
4. **Ads data tools** (read-only Google Ads, Meta and LSA through the agency's own connections).
5. **Sonic web agent** (Plan 3b), starting with on-server discovery.

## 5. Decisions

Decided (Jom, 2026-12-10):
- An approved deliverable can be carried out by a platform feature (for example "Post to GBP", "Schedule in HighLevel"), not only Copy / Drive / WordPress draft.
- Agents can run scripts, in a per-run sandbox with no secrets in reach (PDFs, images, data work).
- Sonic is not cloned or re-created from its files: either run as licensed on 31.220.63.80 with written permission that covers agencies, or replaced by our own web agent written from scratch.

Still open:
- Paid keyword data (DataForSEO) for the SEO agent: yes or no, and through which account.
- Order: is Sonic (largest use) more urgent than actions and skills?
