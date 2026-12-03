---
paths:
  - "src/lib/google-drive.ts"
  - "src/actions/google-drive.ts"
  - "src/actions/attachments.ts"
---

# Google Drive integration

Task attachments can be stored in Google Drive instead of locally:
- **Admin Settings**: Configure Drive folder URLs per project at `/admin/settings`
- **Automatic Upload**: Files uploaded to tasks go to project's Drive folder if configured
- **Fallback**: If Drive not configured or upload fails, files save locally
- **Service**: `src/lib/google-drive.ts` handles OAuth and Drive API calls
- **Actions**: `src/actions/google-drive.ts` for folder validation and project settings
- **Scope `drive.file` (platform, Jom 2026-12-03, no CASA assessment):** new Drive sign-ins (agency and grey account) see only files and folders the platform created. Hand-made folders (a pasted project folder, onboarding Drive templates, GBP photo folders, a hand-made `PLATFORM_DRIVE_ROOT_ID`) answer 404 and features refuse with `DRIVE_NOT_VISIBLE_MESSAGE` (`isDriveNotVisibleError`, `driveCanSee`, `listDriveFolder` in `src/lib/google-drive.ts`); never ask for a broader scope. Older full-`drive` grants keep working.
