# MagnetOS — External REST API Reference

The **external REST API** lets scripts, automations (Cowork routines), and other
services read and write MagnetOS data over plain HTTP. Every route lives under
`/api/ext/*` and is bearer-authenticated.

> Looking for the agent/LLM surface instead? See [MCP-REFERENCE.md](./MCP-REFERENCE.md).
> The in-app version of these docs (with live examples) is at **`/admin/settings → API Docs`**.

---

## Authentication

Every request needs an API key in the `Authorization` header:

```
Authorization: Bearer mm_your_api_key_here
```

Keys are validated against the `AgentAccessKey` table. A missing/invalid key returns `401`.

## Response envelope

```json
{ "success": true,  "data": { ... } }
{ "success": false, "error": "message" }
```

| Status | Meaning |
|--------|---------|
| `200` / `201` | OK |
| `400` | Bad request — missing/invalid parameters |
| `401` | Unauthorized — invalid or missing API key |
| `404` | Not found — project / board / task / template doesn't exist |
| `429` | Rate limited (WhatsApp send only) — includes `retryAfterSec` |
| `500` / `502` | Server / upstream error |

Base path for everything below: **`/api/ext`** (e.g. `https://<your-app>/api/ext/projects`).

---

## Projects

| Method | Path | What it does |
|--------|------|--------------|
| `POST` | `/projects` | Create a project (or merge services onto an existing one for the same client+name) |
| `GET`  | `/projects` | List active projects + match signals (domains, client emails) |
| `GET`  | `/projects/{projectId}/client` | Read the linked client |
| `PUT`  | `/projects/{projectId}/client` | Assign a client by email (find-or-create CLIENT account + link) |
| `DELETE` | `/projects/{projectId}/client` | Unlink the client |
| `GET`  | `/projects/{projectId}/services` | List purchased services |
| `PUT`  | `/projects/{projectId}/services` | Set purchased services (drives onboarding) |
| `GET`  | `/projects/{projectId}/overview` | Read the Client Details tab (front-page fields, quick links, credentials, checklist) |
| `PATCH`| `/projects/{projectId}/overview` | Update Client Details + Quick Links fields |
| `GET`  | `/projects/{projectId}/forms` | Read **all onboarding form answers** (grouped by service; General + per-service) |
| `PATCH`| `/projects/{projectId}/forms` | **Write / import onboarding answers** from a flat `{ fieldKey: value }` map |
| `GET`  | `/projects/{projectId}/social-media-audit` | Read the social-media audit rows |
| `GET`  | `/projects/{projectId}/progress` | Project-wide completion stats |

## Boards (subprojects)

| Method | Path | What it does |
|--------|------|--------------|
| `GET`  | `/projects/{projectId}/subprojects` | List boards |
| `POST` | `/projects/{projectId}/subprojects` | Create a board (optionally from a template) |
| `GET`  | `/projects/{projectId}/subprojects/{subprojectId}` | Read a board |
| `PATCH`| `/projects/{projectId}/subprojects/{subprojectId}` | Update a board |
| `DELETE`| `/projects/{projectId}/subprojects/{subprojectId}` | Delete a board |
| `GET`  | `/projects/{projectId}/subprojects/{subprojectId}/progress` | Board completion stats |
| `POST` | `/projects/{projectId}/apply-template` | Apply a template's columns/tasks to an existing board |

## Tasks & subtasks

| Method | Path | What it does |
|--------|------|--------------|
| `GET`  | `/projects/{projectId}/subprojects/{subprojectId}/tasks` | List tasks in a board |
| `POST` | `/projects/{projectId}/subprojects/{subprojectId}/tasks` | Create a task |
| `GET`  | `.../tasks/{taskId}` | Read a task |
| `PATCH`| `.../tasks/{taskId}` | Update a task |
| `DELETE`| `.../tasks/{taskId}` | Delete a task |
| `GET`  | `.../tasks/{taskId}/attachments` | List a task's file attachments |
| `GET`  | `.../tasks/{taskId}/subtasks` | List subtasks |
| `POST` | `.../tasks/{taskId}/subtasks` | Create a subtask |
| `PATCH`| `.../tasks/{taskId}/subtasks/{subtaskId}` | Update a subtask (complete / rename / reassign) |
| `DELETE`| `.../tasks/{taskId}/subtasks/{subtaskId}` | Delete a subtask |

## Files

| Method | Path | What it does |
|--------|------|--------------|
| `GET`  | `/projects/{projectId}/chat-files` | Files shared in project chat |
| `GET`  | `/projects/{projectId}/drive-files` | Files in the linked Google Drive folder (supports `?query=`) |
| `GET`  | `/projects/{projectId}/drive-folder` | Read the linked Drive folder config |
| `PUT`  | `/projects/{projectId}/drive-folder` | Set/replace the Drive folder |
| `DELETE`| `/projects/{projectId}/drive-folder` | Unlink the Drive folder |

## Templates library

| Method | Path | What it does |
|--------|------|--------------|
| `POST` | `/templates` | Create a project template (columns + tasks + subtasks) |
| `GET`  | `/templates` | List / search project templates |
| `GET`  | `/templates/{templateId}` | Read a template's full tree |
| `POST` | `/email-templates` | Create a per-task email template (markdown + `{{variables}}`) |
| `GET`  | `/email-templates` | List email templates (`?enabled=false` to include disabled) |
| `GET`  | `/email-templates/{id}` | Read an email template |

## WhatsApp

| Method | Path | What it does |
|--------|------|--------------|
| `GET`  | `/whatsapp/clients` | List clients whose linked project has a WhatsApp group |
| `POST` | `/whatsapp/send-message` | Send a text to a client's WhatsApp group (by `clientId` or `projectId`) |

> **Rate limits (send-message):** 3 sends/min AND 20 sends/hour per (API key × client).
> Over the limit returns `429` with `retryAfterSec`; upstream failures return `502`.

---

## Typical setup flow

1. `POST /projects` — create the project
2. `PUT /projects/{id}/client` — attach the paying client
3. `PUT /projects/{id}/services` — set purchased services (drives onboarding)
4. `POST /projects/{id}/subprojects` — create boards (optionally from templates)
5. `PATCH /projects/{id}/overview` — fill Client Details
6. `PATCH /projects/{id}/forms` — import onboarding answers (for pre-existing clients)
7. `PUT /projects/{id}/drive-folder` — link Drive

Read surfaces (`GET .../progress`, `.../forms`, `.../tasks`, `.../drive-files`, …) can be
polled anytime for reporting.
