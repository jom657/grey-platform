---
paths:
  - "src/lib/google-drive.ts"
  - "src/actions/google-drive.ts"
  - "src/actions/attachments.ts"
  - "src/lib/provisioning/drive-*.ts"
  - "src/actions/client-drive-folder.ts"
---

# Google Drive integration

Task attachments can be stored in Google Drive instead of locally:
- **Admin Settings**: Configure Drive folder URLs per project at `/admin/settings`
- **Automatic Upload**: Files uploaded to tasks go to project's Drive folder if configured
- **Fallback**: If Drive not configured or upload fails, files save locally
- **Service**: `src/lib/google-drive.ts` handles OAuth and Drive API calls
- **Actions**: `src/actions/google-drive.ts` for folder validation and project settings
- **Scope `drive.file` (platform, Jom 2026-12-03, no CASA assessment):** new Drive sign-ins (agency and grey account) see only files and folders the platform created. Hand-made folders (a pasted project folder, onboarding Drive templates, GBP photo folders, a hand-made `PLATFORM_DRIVE_ROOT_ID`) answer 404 and features refuse with `DRIVE_NOT_VISIBLE_MESSAGE` (`isDriveNotVisibleError`, `driveCanSee`, `listDriveFolder` in `src/lib/google-drive.ts`); never ask for a broader scope. Older full-`drive` grants keep working.
- **Client folder tree (platform, Jom 2026-12-03):** the platform creates each client's folders itself instead of copying hand-made templates. Layout is plain data in `src/lib/provisioning/drive-layout.ts` (`<PLATFORM_NAME> Clients/<Agency>/<Client>/` → `Blogs`, `Media/{Photos, Edited Videos/Thumbnails}`, `Reports`, `Brand`, plus per-package extras in `PACKAGE_EXTRA_FOLDERS`); `ensureClientDriveTree(projectId, { relink? })` / `ensureClientDriveTreeForClient` in `src/lib/provisioning/drive-tree.ts` build it on the agency's Drive login from `agencyDrive` (own where allowed, else grey; none → `no_drive`). Ids are stored and reused while visible: grey root `SystemSettings.platformDriveRootId` (`PLATFORM_DRIVE_ROOT_ID` wins when visible, else logged and ignored), `Agency.driveFolderId`, `Project.googleDriveFolderId` + `ClientAccount.clientDrive`; children found by name, so re-runs never duplicate. Folder creation obeys `OUTBOUND_MODE` (`drive`); sharing (`shareClientFolder`: `anyone` reader with `allowFileDiscovery: false`, plus the agency OWNER as reader, always `sendNotificationEmail: false`) is a permission change and isn't gated. An existing folder the login can't see keeps its link (`not_visible`); the project Drive panel shows `DRIVE_NOT_VISIBLE_MESSAGE` and **Create platform folder** (`src/actions/client-drive-folder.ts`, team roles), which relinks. `src/lib/agencies/drive-folders.ts` is a thin wrapper over it. A client that missed its folder (added by a direct import, or while Drive was down) gets one from **Create missing Drive folders** on the agency's Onboarding row (`/admin/agencies`, ADMIN/MANAGER; `createMissingClientFolders`, see platform-health.md): nothing else goes back for it. The agency portal client page shows the Drive link read-only (`getPortalClient().driveUrl`, via `tenantDb`).
- **Blog posts:** `Blogs/<YYYY-MM> <title>/` under the client's folder holds the post as a Google Doc, `<slug>.html` and `images/` (`src/lib/blog/drive-delivery.ts`; see blog.md, Drive destination).
