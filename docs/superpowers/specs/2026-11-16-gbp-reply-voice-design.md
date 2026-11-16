# GBP reply voice learned from past replies

## Why
Drafted review replies sound generic. Clients want replies in their own voice, which already exists in the replies they wrote on Google before we managed their profile.

## Goals
- Drafts sound like the client: their greeting, length, sign-off, punctuation, emoji habits, how they handle bad reviews.
- The team can see and edit what was learned, and re-learn later.
- Stays current as the client keeps writing replies themselves.

## Non-goals / anti-goals
- Never learn from our own replies (AI drafts, tool posts, auto-posts). That loops our house style back in.
- Never weaken the safety rules: don't argue, don't admit fault or liability, don't offer compensation, don't invent facts.
- Don't copy an example reply word for word.

## Approaches
- **A. Learn once into rules:** visible and editable, free per draft, but a description loses texture.
- **B. Few-shot examples on every draft:** copies voice best, self-updating, but invisible.
- **C. Both (picked):** rules give the team something to see and edit; examples carry the real phrasing.

## Design
**Source of truth: "client-written replies"** = `GbpReviewRecord` where `replyState` is POSTED, `ownerReplyComment` is set, `postedByUserId` is null and `autoPosted` is false. (Not `postedAt`: sync stamps it on every reply it reads from Google. Manual posts set `postedByUserId`, auto-posts set `autoPosted`, sync writes neither; deleting a reply clears both.) Helper in `src/lib/gbp/` shared by both parts below.

**1. Learn voice (button).** Settings → Reply voice gets a "Learn from past replies" button. A server action (`requireAdminOrManager`, client must have `tool:gbp` via `clientHasFeature`) takes up to ~40 recent client-written replies, mixed across star ratings, and asks Claude for:
- a signature (only if the client signs consistently), and
- style rules: greeting, length, tone, punctuation and emoji use, how positive vs negative reviews are handled, recurring phrases.

The result fills the Signature and Style rules fields in the form, unsaved. The team edits, then clicks Save as today. Re-learning replaces the form contents the same way (still unsaved until Save), so hand-written rules are never lost silently. Needs at least 5 client-written replies; otherwise the button says how many it found. No schema change.

**2. Examples at draft time.** `draftReviewReply` gets optional `examples`. Every caller (`draftGbpReplyForRecord`, `tickGbpAutoDraft`) passes up to 5 client-written replies (with the review they answered) from the same rating band (4–5★, 3★, 1–2★; fall back to any band), most recent first, each trimmed to a sane length. Needs at least 1.

**3. Client voice beats house style.** When examples are present, the prompt drops the house *style* rules (word cap, "use contractions", cliché list, no dashes, no emojis) and says to match the examples' length, tone, punctuation and emoji use, without copying any example verbatim. `stripDashes` is skipped in that case. Safety rules and "never invent facts" always stay. With no examples, behaviour is unchanged.

**4. Cleanup.** Delete the unused `draftGbpReply` action (no callers).

## White label
Uses only review records already synced into our DB with the client's own (agency) Google login; makes no Google call and sends nothing to the client. Drafting already uses our Anthropic key for all clients, unchanged. The learn action refuses a client without `tool:gbp`. Tests: learn refused for a white-label client with `tool:gbp` off; examples query scoped to the client's own records.

## Tests
- Client-written filter excludes tool-posted and auto-posted replies.
- Example selection: same band first, fallback, cap of 5, trimming.
- Prompt: with examples drops style rules but keeps safety rules; without examples identical to today; `stripDashes` skipped only with examples.
- Learn action: under 5 replies → message; white-label without `tool:gbp` → refused; parses model output into signature + rules.

## Left to the builder
Model for the learn call, exact prompt wording, trim length, button placement within the Reply voice section (match existing Settings UI in light + dark).
