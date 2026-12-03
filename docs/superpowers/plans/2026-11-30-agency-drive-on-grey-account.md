# Agency clients' Drive work on the grey account

Follow-up to Phase 1 Task 6 (`a6a11db`). Agency folders already live in the grey
account's Drive (`src/lib/agencies/drive-folders.ts`), but several features still
read and write files for agency clients through Magnet's env Drive
(`getDriveClient()` / `getDriveAccessToken()`, `GMAIL_REFRESH_TOKEN`).

## Change

One resolver, `src/lib/platform/client-drive.ts`:

- `getClientDrive(owner, target)` → `{ account: "house" | "platform", drive, accessToken() }`.
  `owner` is `{ clientAccountId }`, `{ projectId }` or `null` (no client = house work).
- HOUSE client / no client → env Drive (`getDriveClient`, `getDriveAccessToken`), as today.
- Any other agency → `outboundAllowed("drive", target)` first (no token fetch when blocked),
  then `getPlatformDriveClient()` / `getPlatformGoogleToken()`. Not connected →
  `DriveAccountError`. The env Drive is never called.
- `clientDriveOrNull(...)` for best-effort callers (logs, returns null).

Every module below takes a required owner (so the compiler finds every caller) and
resolves once per call:

| Module | Owner comes from |
|---|---|
| `lsa/recordings-drive.ts` | the white-label row's client; magnet path = house project |
| `photos/drive.ts`, `photos/context.ts` + callers | the photo config's client |
| `blog/video/drive.ts`, `blog/video/job.ts`, `blog/qa-video.ts`, `blog/publish.ts`, `youtube/upload.ts` | the post / job's client |
| `video-editor/*` (sources, output folder, client Drive browse, uploads, streams) | `VideoProject.clientAccountId` (null = house) |
| `gbp/media.ts` | `GbpAutomationConfig.clientAccountId` |
| `whatsapp/drive-archive.ts` | the project |

Video editor output for an agency client goes in a "Video Editor" folder inside the
client's grey folder (`ensureClientDriveFolder`), not Magnet's results folder.

## White label

1. **Whose accounts?** HOUSE clients: env Drive. Every other agency: the grey
   account's Drive (agencies have no Drive login of their own). No grey account →
   refused (`DriveAccountError`, or skipped for best-effort archiving). Never the env Drive.
2. **Reaches the client?** No new sends. Files shared "anyone with link" stay as before.
3. **Per-agency feature?** No new key; each tool keeps its existing feature key.
4. **Data:** nothing new goes to the magnet DB.
5. **Team view:** unchanged.
6. **Agents/MCP:** MCP photo/blog previews resolve the same owner.
7. **Tests:** resolver tests (house → env, agency → grey, no grey → refused with
   env never called, `OUTBOUND_MODE=off` → no token fetch) plus one agency test
   per converted module.

## Folders already under Magnet's old "Whitelable" root

No code migration. Those folders are in Magnet's Drive, so the grey account can't
see them and agency features pointing at them now fail with "share/move this
folder" instead of silently using Magnet's login. Switch-over step: move the
"Whitelable" tree into `PLATFORM_DRIVE_ROOT_ID` (copy as the grey account, then
repoint `Project.googleDriveFolderId`, `ClientAccount.clientDrive`,
`GbpAutomationConfig.postDriveFolderId` and photo folder ids). Proposed as a
separate one-off script.
