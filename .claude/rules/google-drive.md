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
