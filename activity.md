# MM Task Tracker - Recent Activity Log

## January 2026

### Google Drive Integration (FS-001 to FS-005)
**Status:** Completed

Implemented Google Drive integration for storing task attachments in project-specific folders.

**Features:**

#### FS-001/002: Google Drive OAuth & Upload
- Reuses Gmail OAuth credentials (same refresh token)
- Uploads files directly to Google Drive when project folder is configured
- Falls back to local storage if Drive not configured or upload fails
- Supports shared drives with `supportsAllDrives` flag

#### FS-003: Admin Settings Page
- New admin settings page at `/admin/settings`
- Configure Google Drive folder URL per project
- Validates folder accessibility before saving
- Shows connected status with link to open folder
- Remove folder configuration option

#### FS-004: Attachment UI Updates
- "Drive" badge on attachments stored in Google Drive
- Opens Drive files in new tab (external link icon)
- Local files show download button
- Seamless experience regardless of storage type

#### FS-005: Folder Organization
- Each project can have its own Drive folder
- Folder ID extracted from standard Drive URLs
- Example: `https://drive.google.com/drive/folders/1MGA__bGE4N28zxP7wsIYd_y4PeapaaBX`

**Files Added:**
- `src/lib/google-drive.ts` - Google Drive API integration (OAuth, upload, delete, validate)
- `src/actions/google-drive.ts` - Server actions for folder configuration
- `src/app/(dashboard)/admin/settings/page.tsx` - Admin settings page
- `src/components/admin/google-drive-settings.tsx` - Drive folder configuration UI

**Modified:**
- `prisma/schema.prisma` - Added `googleDriveFolderId` to Project, `driveFileId`/`storageType` to Attachment
- `src/app/api/upload/route.ts` - Conditional upload to Drive based on project config
- `src/actions/attachments.ts` - Handle Drive storage type, delete from Drive on attachment removal
- `src/components/task/attachment-list.tsx` - Show Drive badge, handle Drive file URLs

**Database Changes:**
```prisma
model Project {
  // ... existing fields
  googleDriveFolderId String?  // Google Drive folder ID
}

model Attachment {
  // ... existing fields
  driveFileId    String?              // Google Drive file ID
  storageType    String   @default("local")  // "local" or "google_drive"
}
```

**Environment Variables:**
Uses existing Gmail OAuth credentials:
- `GMAIL_CLIENT_ID`
- `GMAIL_CLIENT_SECRET`
- `GMAIL_REFRESH_TOKEN` (must include `https://www.googleapis.com/auth/drive` scope)

**Access:**
1. Navigate to `/admin/settings` (admin only)
2. Paste Google Drive folder URL for a project
3. Click "Validate" then "Save"
4. Files uploaded to tasks in that project will go to the Drive folder

---

### User Invitation System (INV-001)
**Status:** Completed

Implemented email-based user invitation system allowing admins to invite new users with pre-assigned roles.

**Features:**

#### INV-001: Invite User by Email
- Admins can invite users via email with a pre-assigned role
- Invitation email with "Accept Invitation" button
- 7-day expiration on invitation links
- Prevents duplicate invitations and existing user conflicts

#### Registration with Invitation Token
- Invited users land on `/register?token=xxx`
- Email pre-filled and locked to invitation
- Name pre-filled if provided in invitation
- Role displayed as badge (e.g., "Admin", "Manager")
- Shows who invited them

#### Pending Invitations Management
- View all pending invitations in admin panel
- Resend invitation (extends expiration)
- Revoke/cancel pending invitations
- Shows expiration date for each invitation

**Files Added:**
- `src/lib/email-templates/user-invitation.tsx` - Invitation email template
- `src/actions/invitations.ts` - Server actions (send, verify, use, revoke, resend)

**Modified:**
- `prisma/schema.prisma` - Added Invitation model
- `src/lib/email-templates/index.ts` - Export new template
- `src/actions/auth.ts` - Handle invitation token in registration
- `src/app/(auth)/register/page.tsx` - Verify token and pass to form
- `src/components/auth/register-form.tsx` - Display invitation info, lock email
- `src/components/admin/user-management.tsx` - Add Invite User button/modal, pending invitations section

**Database Model:**
```prisma
model Invitation {
  id        String    @id @default(cuid())
  email     String
  name      String?
  role      Role      @default(MEMBER)
  token     String    @unique @default(cuid())
  expiresAt DateTime
  usedAt    DateTime?
  createdBy String
  creator   User      @relation("InvitationCreator", fields: [createdBy], references: [id])
  createdAt DateTime  @default(now())
}
```

**Access:**
- Navigate to `/admin/users` (admin only)
- Click "Invite User" button
- Enter email, optional name, select role
- Recipient receives email with invitation link

---

### Client Portal (CP-001 to CP-008)
**Status:** Completed

Implemented a separate client portal for external clients to view project progress and communicate with the team.

**Features:**

#### CP-001: Client Dashboard
- Overview stats (total projects, completed tasks, upcoming deadlines, overdue tasks)
- Progress completion rate with visual progress bars
- Projects overview with quick access
- Recent tasks activity feed
- Upcoming deadlines section

#### CP-002/003: Project & Task Views
- Projects listing with progress tracking
- Kanban board view (read-only, no drag-and-drop)
- Task cards showing priority, due dates, subtasks, comments, and attachments count
- Task modal with full details

#### CP-004/005: Comments & File Access
- View and add comments on tasks
- Download file attachments
- View attachment details (uploader, size, date)

#### CP-006: Progress Tracking
- Visual progress bars on projects and dashboard
- Task completion statistics
- Column-based progress calculation

#### CP-007: Notifications
- In-app notification center (bell icon)
- Notification settings dialog
- Same notification system as regular users

#### CP-008: Client Profile
- View account information
- Client role badge
- Sign out functionality

#### CLIENT Role & Access Control
- Added CLIENT role to Role enum
- Clients automatically redirected to `/portal` on login
- Client portal only accessible by CLIENT role users
- Regular users/admins redirected to dashboard if accessing portal

#### Admin Panel Updates
- Added CLIENT role option when creating/editing users
- Client count displayed in user statistics
- Client role visible in user management table

**Files Added:**
- `src/app/(client)/layout.tsx` - Client layout with role check
- `src/app/(client)/portal/page.tsx` - Client dashboard
- `src/app/(client)/portal/profile/page.tsx` - Client profile
- `src/app/(client)/portal/projects/page.tsx` - Projects listing
- `src/app/(client)/portal/projects/[projectId]/page.tsx` - Project detail
- `src/components/client/client-navbar.tsx` - Client navigation bar
- `src/components/client/client-project-board.tsx` - Read-only kanban board
- `src/components/client/client-task-modal.tsx` - Task details modal with tabs
- `src/actions/client.ts` - Client-specific server actions
- `src/components/ui/progress.tsx` - Progress bar component
- `src/components/ui/tabs.tsx` - Tabs component

**Modified:**
- `prisma/schema.prisma` - Added CLIENT to Role enum
- `src/actions/auth.ts` - Returns role on login for redirect
- `src/components/auth/login-form.tsx` - Redirects clients to portal
- `src/components/admin/user-management.tsx` - Added CLIENT role option

**Access:**
- Create a user with CLIENT role via Admin Panel
- Client users are redirected to `/portal` on login
- Navigate to `/portal`, `/portal/projects`, `/portal/projects/[id]`, `/portal/profile`

---

### User Management (Admin Feature)
**Status:** Completed

Implemented comprehensive admin-only user management panel with full CRUD operations.

**Features:**
- **Dedicated Admin Section** with sidebar navigation
- **Add New Users** - Create users with name, email, password, and role
- **Assign Roles** - Change user roles (Admin/Member) with dropdown
- **Assign to Projects** - Multi-select dialog to assign users to projects
- **Reset Password** - Admin can reset any user's password
- **Disable/Enable Users** - Toggle user active status (disabled users cannot login)
- **Delete Users** - Permanently delete user accounts with confirmation
- **User Statistics** - Dashboard cards showing total users, admins, members, active count
- **Search Users** - Filter users by name or email
- **Security:**
  - Admin-only access (redirects non-admins to dashboard)
  - Prevents self-demotion, self-disable, and self-deletion
  - Disabled users are blocked from logging in
- Toast notifications for all actions

**Files Added:**
- `src/app/(dashboard)/admin/layout.tsx` - Admin layout with sidebar
- `src/app/(dashboard)/admin/users/page.tsx` - Admin users page
- `src/components/admin/admin-sidebar.tsx` - Admin navigation sidebar
- `src/components/admin/user-management.tsx` - User management UI component
- `src/components/ui/table.tsx` - Table component for user list
- `src/actions/users.ts` - Server actions (CRUD, reset password, toggle active, assign projects)
- `src/types/next-auth.d.ts` - NextAuth type extensions

**Modified:**
- `prisma/schema.prisma` - Added `isActive` field to User model
- `src/lib/auth.ts` - Added role to session, block disabled users from login
- `src/components/shared/navbar.tsx` - Added admin link for admin users
- `src/app/layout.tsx` - Added Toaster for toast notifications

**Access:**
- Navigate to `/admin/users` (admin only)
- Or click "User Management" in the profile dropdown (admin only)

---

### @Mentions in Comments (SC-005)
**Status:** Completed

Implemented @mentions functionality in task comments allowing users to mention team members.

**Features:**
- Type `@` in comment input to trigger mention picker dropdown
- Filter project members by typing after `@`
- Keyboard navigation (Arrow keys, Enter to select, Escape to dismiss)
- Mentions render with highlighted styling (blue badge)
- Mentioned users receive in-app notifications
- Self-mentions are excluded from notifications

**Files Added/Modified:**
- `src/components/task/mention-input.tsx` - New mention input component with dropdown
- `src/components/task/comment-section.tsx` - Updated to use MentionInput and render highlights
- `src/components/task/task-modal.tsx` - Pass projectMembers to CommentSection
- `src/actions/notifications.ts` - Added `createMentionNotifications()` function
- `prisma/schema.prisma` - Added `MENTION` to NotificationType enum

---

### Task Filtering & Search (KB-006, KB-007)
**Status:** Completed

Implemented comprehensive task filtering and search functionality for the Kanban board.

**Features:**
- Search tasks by title and description
- Filter by priority (Low, Medium, High, Urgent)
- Filter by assignee (multi-select)
- Filter by due date (All, Overdue, Today, This Week, No Date)
- Multiple filters can be combined
- Filter count badges on active filters
- Clear all filters button
- Shows filtered count vs total count in columns

**Files Added/Modified:**
- `src/stores/filter-store.ts` - Zustand store for filter state management
- `src/components/board/task-filter-bar.tsx` - Filter bar UI component
- `src/components/board/board-column.tsx` - Updated to filter tasks based on store state
- `src/app/(dashboard)/projects/[projectId]/page.tsx` - Integrated TaskFilterBar

---

### File Attachments (SC-006)
**Status:** Completed

Implemented file attachment support for tasks.

**Features:**
- Upload files to tasks (images, PDFs, documents, spreadsheets)
- 10MB file size limit
- View attached files with file type icons
- Download attachments
- Delete attachments (uploader only)
- Shows file size and upload date
- Displays uploader information

**Files Added/Modified:**
- `prisma/schema.prisma` - Added Attachment model
- `src/actions/attachments.ts` - Server actions for CRUD operations
- `src/app/api/upload/route.ts` - File upload API endpoint
- `src/components/task/attachment-list.tsx` - Attachment UI component
- `src/components/task/task-modal.tsx` - Integrated AttachmentList

**Supported File Types:**
- Images: JPEG, PNG, GIF, WebP, SVG
- Documents: PDF, DOC, DOCX, TXT, RTF, ODT
- Spreadsheets: XLS, XLSX, CSV, ODS
- Archives: ZIP, RAR, 7Z

---

### Smart Reminders System (SR-001 to SR-006)
**Status:** Completed

Implemented comprehensive reminder and notification system for task due dates.

**Features:**

#### SR-001: Due Date Reminders
- Configurable reminders: 5 minutes, 1 hour, 1 day, 1 week before
- Custom datetime picker for specific reminder times
- Edit and delete existing reminders

#### SR-002: Overdue Task Escalation
- Automatic detection of overdue tasks
- Overdue notifications in notification center

#### SR-003: Recurring Task Reminders
- Support for recurring reminder patterns
- Automatic rescheduling after reminder fires

#### SR-004: Custom Reminder Scheduling
- Custom datetime picker for arbitrary reminder times
- Flexible scheduling beyond preset options

#### SR-005: Snooze Reminders
- Snooze notifications for 5, 15, 30 minutes, 1 hour, 3 hours, or tomorrow
- Snoozed notifications reappear after snooze period

#### SR-006: Notification Delivery
- In-app notification center (bell icon in navbar)
- Browser push notification support (opt-in)
- Unread count badge
- Mark as read/unread
- Dismiss notifications
- Test notification button in settings

**Files Added:**
- `prisma/schema.prisma` - Notification, Reminder, UserNotificationPreference, PushSubscription models
- `src/stores/notification-store.ts` - Zustand store for notifications
- `src/actions/notifications.ts` - Notification server actions
- `src/actions/reminders.ts` - Reminder server actions
- `src/app/api/notifications/check/route.ts` - Check due reminders endpoint
- `src/app/api/push/subscribe/route.ts` - Push subscription endpoint
- `src/app/api/push/vapid-public-key/route.ts` - VAPID public key endpoint
- `src/components/notifications/notification-center.tsx` - Bell icon dropdown
- `src/components/notifications/notification-list.tsx` - Notification list UI
- `src/components/notifications/notification-item.tsx` - Individual notification
- `src/components/notifications/notification-badge.tsx` - Unread count badge
- `src/components/notifications/notification-settings.tsx` - Preferences dialog
- `src/components/notifications/notification-initializer.tsx` - Initial check on load
- `src/components/task/reminder-picker.tsx` - Reminder management UI
- `src/hooks/use-push-notifications.ts` - Browser push hook
- `src/types/notifications.ts` - TypeScript interfaces
- `public/sw.js` - Service worker for push notifications

**Modified:**
- `src/components/shared/navbar.tsx` - Added NotificationCenter
- `src/components/task/task-modal.tsx` - Added ReminderPicker
- `src/app/(dashboard)/layout.tsx` - Added NotificationInitializer

---

## Database Schema Changes

### New Models Added:
1. **Notification** - In-app notifications with read/dismiss/snooze state
2. **Reminder** - Scheduled reminders linked to tasks
3. **UserNotificationPreference** - User notification settings
4. **PushSubscription** - Browser push subscription data
5. **Attachment** - File attachments for tasks
6. **Invitation** - Email invitations for new users with pre-assigned roles

### New Enums Added:
- `NotificationType`: DUE_SOON, OVERDUE, RECURRING, CUSTOM, MENTION
- `ReminderType`: BEFORE_5_MINUTES, BEFORE_1_HOUR, BEFORE_1_DAY, BEFORE_1_WEEK, CUSTOM, RECURRING
- `ReminderStatus`: PENDING, FIRED, CANCELLED, SNOOZED

---

## Notification System Specification

### Notification Principles

| Role | Receives |
|------|----------|
| **Users (employees)** | Never miss work-related actions |
| **Managers** | All operational changes |
| **Admins** | Oversight + system-critical alerts |
| **Clients** | External-safe notifications only (no internal chatter) |

### Role-Based Notification Matrix

| Event | Admin | Manager | User (Employee) | Client |
|-------|-------|---------|-----------------|--------|
| Mentioned in chat | ✅ | ✅ | ✅ | ✅ (client-safe only) |
| Assigned to task | ✅ | ✅ | ✅ | ❌ |
| Assigned to project | ✅ | ✅ | ✅ | ✅ |
| Task created | ✅ | ✅ | ❌ | ❌ |
| Task updated (status, priority) | ✅ | ✅ | Assigned only | ❌ |
| Project updated | ✅ | ✅ | ❌ | ✅ |
| Deadline approaching | ✅ | ✅ | Assigned only | ❌ |
| Deadline overdue | ✅ | ✅ | Assigned only | ❌ |
| Comment added | ❌ | ❌ | Mentioned only | ❌ |
| System / permission changes | ✅ | ❌ | ❌ | ❌ |

### Notification Triggers

**Mentions:**
- Trigger: `@user`, `@manager`, `@client`
- Notify: Mentioned role or user
- Channel: In-app (always), Email (default ON)
- Client rule: Clients only receive mentions in client-visible threads

**Task Assignment:**
- Notify: Assigned User, Manager, Admin
- Email sent to: User, Manager

**Project Assignment:**
- Notify: Added user/client, Manager, Admin
- Email sent to: Added user/client

### Manager Email Rule

Any activity that creates, updates, or changes deadlines sends email to Manager:
- Task created / status changed / reassigned
- Task deadline added/changed
- Project deadline changed

### Deadline Notifications

| Time Before | Notify |
|-------------|--------|
| 7 days | User + Manager |
| 3 days | User + Manager |
| 24 hours | User + Manager |
| Overdue | User + Manager + Admin |

### Client Notification Rules

**Clients NEVER receive:** Internal task comments, status changes, reassignment notices

**Clients CAN receive:** Project assignment, project status (high-level), client-visible mentions, project-level deadline changes

### Edge Rules

- No duplicate notifications
- Batch multiple task updates into 1 email (within 5–10 min)
- Archived projects → no notifications
- Client visibility flag required for all client messages

---

## Environment Variables Required

For push notifications to work, add these to `.env`:
```env
NEXT_PUBLIC_VAPID_PUBLIC_KEY="your-vapid-public-key"
VAPID_PRIVATE_KEY="your-vapid-private-key"
```

Generate VAPID keys with: `npx web-push generate-vapid-keys`

---

## Migration Notes

After pulling these changes, run:
```bash
npx prisma generate
npx prisma db push  # or npx prisma migrate dev
npm run dev
```
