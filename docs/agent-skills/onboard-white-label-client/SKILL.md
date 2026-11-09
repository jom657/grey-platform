---
name: onboard-white-label-client
description: Onboard a new client for a white-label agency (for example Kogan LLC) into MagnetOS through the MagnetOS MCP tools. Use when someone asks to onboard, add, set up or create a client "for <agency>", or mentions a white-label or agency client. Files the client under the right agency and never contacts the client.
---

# Onboard a white-label client

Some of our clients belong to partner agencies ("white-label"). We do the work, but the client must only ever see the agency's name. They must never get an email, portal invite or message from Magnet Marketing or MagnetOS.

> **Requires** the MagnetOS MCP tools `list_agencies` and `create_client_project`, and the agency fields on `search_projects` / `get_project`. If `list_agencies` isn't in your tool list, stop and say: "MagnetOS isn't ready for agency onboarding yet. Please add this client in MagnetOS by hand." Never fall back to other tools: they file the client under Magnet.

## Hard rules

- **Always name the agency.** Every client belongs to exactly one agency. If the request doesn't say which, ask: "Which agency is this client for: Magnet or one of our partners?" Never assume Magnet.
- **Never contact the client.** Don't call `assign_project_client`, `send_whatsapp_message` or anything else that emails, invites or messages them. CallRail lead alerts are set up by the team in MagnetOS, not by you.
- **Never handle agency logins.** Google, CallRail and WhatsApp for an agency are connected by an admin on the agency's page in MagnetOS. If someone pastes a password, API key or token in chat, don't use or repeat it; tell them to add it in MagnetOS → Settings → Agencies instead.
- **Confirm before creating.** Play the plan back and wait for a yes.

## Steps

1. **Collect the basics.** You need:
   - agency (required)
   - business name (required)
   - owner on our team (optional; if not given, the project goes to the person whose MagnetOS API key you use. Pass `ownerId` only if you know the user's id)
   - contact name and email (optional; stored only, never contacted)
   - services they bought (optional)
   - website, phone, address, service area (optional)

   Ask once for anything required that's missing. Don't guess emails or services.

2. **Resolve the agency.** Call `list_agencies` and match the name the person gave.
   - One clear match: use its `id`.
   - None or several: show the list and ask.
   - It's `kind: HOUSE` (Magnet): this isn't a white-label onboarding. Say so and follow the normal onboarding process instead.

3. **Check for duplicates.** Call `search_projects` with the business name.
   - A match under the same agency: tell the person it already exists and give its project id. Only add missing services if they ask.
   - A match under a different agency: stop and ask. Never move a client between agencies yourself.

4. **Confirm.** Reply with exactly what you'll do, for example:

   > Creating **Acme Plumbing** under **Kogan LLC**, owner Sam. Services: SEO (foundation). Contact stored: jane@acme.com. No email, invite or message will go to the client. Go ahead?

5. **Create.** On a yes, call `create_client_project` with `agencyId`, `businessName` and whatever else you have (`contactEmail`, `contactName`, `services` as `{ code, package }` objects, `ownerId`). If it fails, report the error message as is and stop; don't retry with different tools. If it returns `created: false`, the client already existed: say so.

6. **Add details.** If you have website, phone, address or service area, call `update_client_details` with the new `clientAccountId`.

7. **Verify.** Call `get_project` and check that the agency on the result is the one you used. If it isn't, say so loudly and ask an admin to fix it in MagnetOS before anyone works on this client.

8. **Report back** with:
   - project id and link (`<MagnetOS URL>/projects/<projectId>`)
   - the agency
   - services added
   - what's left for the team in MagnetOS:
     - link the client's Google Business Profile and LSA ids, which use the agency's Google login
     - add the CallRail account and company to the client, if the agency uses CallRail
     - link the client's WhatsApp group, which stays read only
     - turn on the automations the agency has, under Automations → Clients

## Don'ts

- Don't create users, portal access or welcome emails.
- Don't send anything to the client on any channel.
- Don't put the client under Magnet "for now" to fix later.
- Don't move an existing client to another agency. Only an admin does that in MagnetOS.
- Don't start automations or content runs as part of onboarding.
