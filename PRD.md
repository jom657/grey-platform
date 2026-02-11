# Product Requirements Document (PRD)
# MM Task Tracker - Agency Task Management Platform

**Version:** 1.0
**Date:** January 17, 2026
**Status:** Draft

---

## 1. Executive Summary

### 1.1 Product Vision
MM Task Tracker is an all-in-one task management and client portal platform designed for digital agencies, freelancers, and small-to-medium businesses. The platform combines Kanban-style task management, time tracking, team collaboration, and client portal features into a unified, white-label ready solution.

### 1.2 Target Audience
- Digital agencies (5-50 employees)
- Freelancers and consultants
- Small-to-medium businesses
- Project managers and team leads
- Remote teams

### 1.3 Key Value Propositions
- Unified workspace for task management and client collaboration
- Built-in time tracking with detailed reporting
- White-label customization for agencies
- Secure client portal with read-only access
- Automated notifications and smart reminders

---

## 2. Core Features

### 2.1 Kanban Board

**Description:** Visual drag-and-drop task management with customizable columns.

**Requirements:**
| ID | Requirement | Priority |
|----|-------------|----------|
| KB-001 | Drag-and-drop tasks between columns | P0 |
| KB-002 | Customizable column names and colors | P0 |
| KB-003 | Add/remove/reorder columns | P0 |
| KB-004 | Task cards display: title, assignee, due date, priority, tags | P0 |
| KB-005 | Quick task creation inline | P0 |
| KB-006 | Filter tasks by assignee, priority, due date, tags | P1 |
| KB-007 | Search tasks across all columns | P1 |
| KB-008 | Multiple board views per project | P1 |
| KB-009 | Board templates (Default, Agile, Custom) | P2 |
| KB-010 | Swimlanes for grouping tasks | P2 |

**User Stories:**
- As a project manager, I want to drag tasks between columns so I can update task status quickly.
- As a team member, I want to filter tasks by my name so I can see only my assignments.
- As an admin, I want to customize columns so the board matches our workflow.

---

### 2.2 Time Tracking

**Description:** Built-in time tracking with start/stop timer, manual entry, and detailed reports.

**Requirements:**
| ID | Requirement | Priority |
|----|-------------|----------|
| TT-001 | Start/stop timer on tasks | P0 |
| TT-002 | Manual time entry with date/description | P0 |
| TT-003 | Time entries linked to tasks and projects | P0 |
| TT-004 | Daily/weekly/monthly time reports | P0 |
| TT-005 | Export time reports (CSV, PDF) | P1 |
| TT-006 | Billable vs non-billable time tracking | P1 |
| TT-007 | Time tracking reminders (idle detection) | P2 |
| TT-008 | Hourly rate configuration per user/project | P1 |
| TT-009 | Time approval workflow for contractors | P2 |
| TT-010 | Integration with invoicing (future) | P2 |

**User Stories:**
- As a contractor, I want to track time on tasks so I can log my billable hours accurately.
- As an admin, I want to generate time reports so I can review team productivity.
- As a project manager, I want to see time spent per task so I can estimate future projects better.

---

### 2.3 Team Management

**Description:** Manage team members with role-based access control.

**Requirements:**
| ID | Requirement | Priority |
|----|-------------|----------|
| TM-001 | User roles: Super Admin, Admin, Manager, Member, Contractor | P0 |
| TM-002 | Invite users via email | P0 |
| TM-003 | Role-based permissions matrix | P0 |
| TM-004 | Team member profiles with avatar, contact info | P1 |
| TM-005 | Deactivate/reactivate users | P1 |
| TM-006 | Bulk user import (CSV) | P2 |
| TM-007 | Team groups/departments | P2 |
| TM-008 | Workload view per team member | P1 |
| TM-009 | Activity log per user | P2 |

**Role Permissions Matrix:**
| Permission | Super Admin | Admin | Manager | Member | Contractor | Client |
|------------|:-----------:|:-----:|:-------:|:------:|:----------:|:------:|
| Manage billing | ✓ | - | - | - | - | - |
| Manage team | ✓ | ✓ | - | - | - | - |
| Create projects | ✓ | ✓ | ✓ | - | - | - |
| Delete projects | ✓ | ✓ | - | - | - | - |
| Manage tasks | ✓ | ✓ | ✓ | ✓ | ✓ | - |
| View all projects | ✓ | ✓ | ✓ | - | - | - |
| Track time | ✓ | ✓ | ✓ | ✓ | ✓ | - |
| View reports | ✓ | ✓ | ✓ | - | - | - |
| View assigned only | - | - | - | ✓ | ✓ | ✓ |

---

### 2.4 Email Notifications (Gmail Integration)

**Description:** Automated email notifications for task assignments, due dates, and updates. Uses Gmail API for sending emails.

**Requirements:**
| ID | Requirement | Priority |
|----|-------------|----------|
| EN-001 | Task assigned notification | P0 |
| EN-002 | Task due date reminder (1 day before) | P0 |
| EN-003 | Task overdue notification | P0 |
| EN-004 | Comment/mention notification | P0 |
| EN-005 | Daily digest email (optional) | P1 |
| EN-006 | Weekly summary email | P1 |
| EN-007 | User notification preferences | P1 |
| EN-008 | Custom email templates (white-label) | P1 |
| EN-009 | In-app notification center | P0 |
| EN-010 | Push notifications (web) | P2 |
| EN-011 | Gmail OAuth integration for sending | P0 |
| EN-012 | Send emails from user's Gmail account | P1 |
| EN-013 | Gmail API quota management | P1 |
| EN-014 | Email delivery tracking/status | P2 |

**Gmail Integration Benefits:**
- Emails sent from familiar @gmail.com addresses
- Higher deliverability (no spam folder issues)
- No third-party email service costs
- Emails appear in user's Gmail "Sent" folder
- Leverages existing Google OAuth authentication

**Notification Events:**
- Task assigned to you
- Task due tomorrow
- Task overdue
- Someone commented on your task
- Someone mentioned you (@username)
- Task status changed
- Project deadline approaching

---

### 2.5 White-Label Customization

**Description:** Full branding customization for agencies to present as their own platform.

**Requirements:**
| ID | Requirement | Priority |
|----|-------------|----------|
| WL-001 | Custom logo upload (header, favicon, email) | P0 |
| WL-002 | Custom color scheme (primary, secondary, accent) | P0 |
| WL-003 | Custom application name | P0 |
| WL-004 | Custom domain support (CNAME) | P1 |
| WL-005 | Custom email sender name/address | P1 |
| WL-006 | Remove "Powered by" branding | P1 |
| WL-007 | Custom login page background | P2 |
| WL-008 | Custom CSS injection (advanced) | P2 |
| WL-009 | White-label email templates | P1 |

---

### 2.6 Authentication & Security

**Description:** Secure authentication with Google OAuth and standard email/password.

**Requirements:**
| ID | Requirement | Priority |
|----|-------------|----------|
| AU-001 | Email/password registration and login | P0 |
| AU-002 | Google OAuth integration | P0 |
| AU-003 | Email verification | P0 |
| AU-004 | Password reset via email | P0 |
| AU-005 | Remember me / persistent sessions | P1 |
| AU-006 | Two-factor authentication (2FA) | P2 |
| AU-007 | Session management (view/revoke sessions) | P2 |
| AU-008 | Password strength requirements | P0 |
| AU-009 | Rate limiting on auth endpoints | P0 |
| AU-010 | Audit log for authentication events | P2 |

---

### 2.7 Client Portal

**Description:** Secure read-only access for clients to view project progress.

**Requirements:**
| ID | Requirement | Priority |
|----|-------------|----------|
| CP-001 | Client user role with restricted access | P0 |
| CP-002 | Read-only project view | P0 |
| CP-003 | Task progress visibility | P0 |
| CP-004 | Client can add comments on tasks | P1 |
| CP-005 | File/attachment viewing | P1 |
| CP-006 | Project-specific client access | P0 |
| CP-007 | Client activity dashboard | P2 |
| CP-008 | Branded client portal (white-label) | P1 |
| CP-009 | Client invitation workflow | P0 |

---

### 2.8 Task Templates

**Description:** Reusable task templates for common workflows.

**Requirements:**
| ID | Requirement | Priority |
|----|-------------|----------|
| TP-001 | Create task template from existing task | P1 |
| TP-002 | Template library (personal/team) | P1 |
| TP-003 | Template includes: title, description, checklist, priority, tags | P1 |
| TP-004 | Apply template to create new task | P1 |
| TP-005 | Project templates (multiple tasks) | P2 |
| TP-006 | Default assignee in templates | P2 |
| TP-007 | Relative due dates in templates | P2 |

---

### 2.9 Smart Reminders

**Description:** Intelligent reminder system for due dates and recurring tasks.

**Requirements:**
| ID | Requirement | Priority |
|----|-------------|----------|
| SR-001 | Due date reminders (configurable: 1hr, 1day, 1week before) | P0 |
| SR-002 | Overdue task escalation | P1 |
| SR-003 | Recurring task reminders | P1 |
| SR-004 | Custom reminder scheduling | P2 |
| SR-005 | Snooze reminders | P2 |
| SR-006 | Reminder delivery: email, in-app, push | P1 |

---

### 2.10 File Storage (Google Drive)

**Description:** Google Drive integration for file attachments and document storage.

**Requirements:**
| ID | Requirement | Priority | Status |
|----|-------------|----------|--------|
| FS-001 | Google Drive OAuth integration | P0 | ✅ Done |
| FS-002 | Upload files to Google Drive from tasks | P0 | ✅ Done |
| FS-003 | Admin settings to configure Drive folder per project | P0 | ✅ Done |
| FS-004 | Drive badge indicator on attachments | P1 | ✅ Done |
| FS-005 | Folder organization per project | P1 | ✅ Done |
| FS-006 | File sharing permissions sync | P1 | Pending |
| FS-007 | Storage quota display | P2 | Pending |
| FS-008 | Bulk file upload | P2 | Pending |
| FS-009 | File version history | P2 | Pending |
| FS-010 | Download/view files from Drive | P1 | ✅ Done |

**Implementation Notes:**
- Uses same OAuth credentials as Gmail (GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN)
- Refresh token must include `https://www.googleapis.com/auth/drive` scope
- Admin settings page at `/admin/settings` to configure folder URLs per project
- Falls back to local storage if Drive not configured or upload fails
- Supports shared drives with `supportsAllDrives` flag

**User Stories:**
- As a team member, I want to upload files to tasks so I can share relevant documents.
- As a project manager, I want files organized by project so I can find them easily.
- As a client, I want to view attached files so I can review deliverables.
- As an admin, I want to configure which Drive folder each project uses.

---

### 2.11 Dashboard Analytics

**Description:** Visual insights and analytics for project and team performance.

**Requirements:**
| ID | Requirement | Priority |
|----|-------------|----------|
| DA-001 | Project progress overview (tasks completed vs total) | P0 |
| DA-002 | Tasks by status chart | P0 |
| DA-003 | Tasks by priority chart | P1 |
| DA-004 | Time tracked summary | P1 |
| DA-005 | Team workload distribution | P1 |
| DA-006 | Overdue tasks widget | P0 |
| DA-007 | Recent activity feed | P1 |
| DA-008 | Custom date range filtering | P1 |
| DA-009 | Export dashboard as PDF | P2 |
| DA-010 | Personal dashboard vs team dashboard | P1 |

---

### 2.11 Subtasks & Comments

**Description:** Break down tasks into subtasks and enable team collaboration via comments.

**Requirements:**
| ID | Requirement | Priority |
|----|-------------|----------|
| SC-001 | Add subtasks to any task | P0 |
| SC-002 | Subtask completion tracking | P0 |
| SC-003 | Subtask assignee and due date | P1 |
| SC-004 | Comments on tasks | P0 |
| SC-005 | @mention users in comments | P0 |
| SC-006 | File attachments in comments | P1 |
| SC-007 | Edit/delete own comments | P1 |
| SC-008 | Comment reactions (emoji) | P2 |
| SC-009 | Threaded replies | P2 |
| SC-010 | Activity history on tasks | P1 |

---

## 3. Technical Requirements

### 3.1 Technology Stack (Recommended)

**Frontend:**
- Framework: Next.js 14+ (React)
- State Management: Zustand or Redux Toolkit
- UI Library: Tailwind CSS + shadcn/ui
- Drag & Drop: @dnd-kit or react-beautiful-dnd
- Charts: Recharts or Chart.js
- Real-time: Socket.io client

**Backend:**
- Runtime: Node.js with Express or Fastify
- Database: PostgreSQL (via Supabase)
- ORM: Prisma
- Authentication: NextAuth.js + Google OAuth
- File Storage: Google Drive API
- Email: Gmail API (via Google OAuth)
- Real-time: Supabase Realtime or Socket.io

**Google Cloud Services:**
- Google Drive API - File storage and attachments
- Gmail API - Email notifications
- Google OAuth 2.0 - Unified authentication for all Google services

**Infrastructure:**
- Frontend Hosting: Vercel (Edge Network, automatic deployments)
- Backend/Services: Railway (background jobs, cron tasks, workers)
- Database: Supabase (PostgreSQL) or Railway PostgreSQL
- CDN: Vercel Edge Network
- Monitoring: Sentry
- Analytics: PostHog or Mixpanel

**Railway Services:**
- Background job workers (email queue processing)
- Cron jobs (more frequent than Vercel Hobby allows)
- Redis cache (optional)
- Additional microservices as needed

### 3.2 Database Schema (Core Entities)

```
Organizations
├── id, name, slug, logo_url, primary_color, custom_domain
├── created_at, updated_at

Users
├── id, email, name, avatar_url, password_hash
├── organization_id, role, status
├── created_at, updated_at

Projects
├── id, organization_id, name, description, status
├── client_id, created_by
├── created_at, updated_at

Boards
├── id, project_id, name, columns (JSON)
├── created_at, updated_at

Tasks
├── id, board_id, project_id, title, description
├── status, priority, column_id, position
├── assignee_id, reporter_id
├── due_date, estimated_hours
├── parent_task_id (for subtasks)
├── created_at, updated_at

TimeEntries
├── id, task_id, user_id
├── start_time, end_time, duration_minutes
├── description, billable
├── created_at

Comments
├── id, task_id, user_id
├── content, parent_comment_id
├── created_at, updated_at

Notifications
├── id, user_id, type, title, message
├── read_at, data (JSON)
├── created_at

FileAttachments
├── id, task_id, comment_id (optional)
├── drive_file_id, drive_folder_id
├── file_name, file_type, file_size
├── thumbnail_url, preview_url
├── uploaded_by, created_at

GoogleTokens
├── id, user_id
├── access_token, refresh_token
├── token_expiry, scopes
├── created_at, updated_at

TaskTemplates
├── id, organization_id, name
├── template_data (JSON)
├── created_by, created_at
```

### 3.3 API Endpoints (Core)

```
Authentication:
POST   /api/auth/register
POST   /api/auth/login
POST   /api/auth/logout
POST   /api/auth/google
POST   /api/auth/forgot-password
POST   /api/auth/reset-password

Organizations:
GET    /api/organizations/:id
PUT    /api/organizations/:id
POST   /api/organizations/:id/invite

Users:
GET    /api/users
GET    /api/users/:id
PUT    /api/users/:id
DELETE /api/users/:id

Projects:
GET    /api/projects
POST   /api/projects
GET    /api/projects/:id
PUT    /api/projects/:id
DELETE /api/projects/:id

Tasks:
GET    /api/projects/:projectId/tasks
POST   /api/projects/:projectId/tasks
GET    /api/tasks/:id
PUT    /api/tasks/:id
DELETE /api/tasks/:id
PUT    /api/tasks/:id/move (drag-and-drop)

Subtasks:
GET    /api/tasks/:taskId/subtasks
POST   /api/tasks/:taskId/subtasks

Time Tracking:
POST   /api/time-entries/start
POST   /api/time-entries/stop
GET    /api/time-entries
POST   /api/time-entries (manual)
GET    /api/reports/time

Comments:
GET    /api/tasks/:taskId/comments
POST   /api/tasks/:taskId/comments
PUT    /api/comments/:id
DELETE /api/comments/:id

Notifications:
GET    /api/notifications
PUT    /api/notifications/:id/read
PUT    /api/notifications/read-all

Google Drive:
GET    /api/drive/auth          (initiate OAuth)
GET    /api/drive/callback      (OAuth callback)
GET    /api/drive/files         (list files)
POST   /api/drive/upload        (upload file)
GET    /api/drive/files/:id     (get file)
DELETE /api/drive/files/:id     (delete file)
POST   /api/drive/folders       (create project folder)

Gmail:
POST   /api/gmail/send          (send email via Gmail API)
GET    /api/gmail/status        (check connection status)
```

### 3.4 Deployment Architecture

**Production Environment:**
```
┌─────────────────────────────────────────────────────────────┐
│                         Vercel                               │
│  ┌─────────────────────────────────────────────────────┐    │
│  │  Next.js App (Frontend + API Routes + Server Actions)│    │
│  └─────────────────────────────────────────────────────┘    │
└─────────────────────────────────────────────────────────────┘
                              │
        ┌─────────────────────┼─────────────────────┐
        ▼                     ▼                     ▼
┌───────────────┐    ┌───────────────┐    ┌───────────────┐
│   Supabase    │    │   Railway     │    │ Google Cloud  │
│  PostgreSQL   │    │   Workers     │    │   Services    │
│   Database    │    │   + Cron      │    │ Drive + Gmail │
└───────────────┘    └───────────────┘    └───────────────┘
```

**Railway Services Configuration:**
| Service | Purpose | Schedule/Config |
|---------|---------|-----------------|
| Email Worker | Process email queue | Every 5 minutes |
| Notification Checker | Check due dates, reminders | Every minute |
| Daily Digest | Send daily summary emails | 9 AM UTC |
| Weekly Digest | Send weekly summary emails | Monday 9 AM UTC |
| Cleanup Worker | Archive old data, cleanup | Daily at midnight |

**Environment Setup:**
- Development: Local Next.js + Supabase (free tier)
- Staging: Vercel Preview + Railway Hobby ($5/mo)
- Production: Vercel Pro + Railway Pro ($20/mo) + Supabase Pro

---

### 3.5 Non-Functional Requirements

| Category | Requirement |
|----------|-------------|
| Performance | Page load < 2 seconds, API response < 200ms |
| Scalability | Support 10,000+ concurrent users |
| Availability | 99.9% uptime SLA |
| Security | OWASP Top 10 compliance, SOC 2 ready |
| Accessibility | WCAG 2.1 AA compliance |
| Browser Support | Chrome, Firefox, Safari, Edge (latest 2 versions) |
| Mobile | Responsive design, PWA support |

---

## 4. User Interface Specifications

### 4.1 Key Screens

1. **Login/Register Page**
   - Email/password form
   - Google OAuth button
   - Forgot password link
   - White-label: custom logo, colors, background

2. **Dashboard**
   - Welcome message with user name
   - Quick stats: tasks due today, overdue, in progress
   - Recent activity feed
   - Project progress cards
   - Time tracked this week

3. **Kanban Board**
   - Column headers with task count
   - Task cards with: title, assignee avatar, due date, priority badge
   - Add task button per column
   - Filter/search bar
   - View toggle (Board/List)

4. **Task Detail Modal**
   - Title (editable)
   - Description (rich text)
   - Status, Priority, Due Date
   - Assignee selector
   - Subtasks checklist
   - Time tracking widget
   - Comments section
   - Activity log
   - Attachments

5. **Time Tracking Page**
   - Active timer display
   - Weekly timesheet view
   - Time entries list
   - Filters: date range, project, user
   - Export button

6. **Team Settings**
   - Member list with roles
   - Invite member form
   - Pending invitations
   - Role management

7. **Organization Settings**
   - General: name, logo
   - Branding: colors, custom domain
   - Notifications: email preferences
   - Integrations

### 4.2 Design System

**Colors (Default Theme):**
- Primary: #3B82F6 (Blue)
- Secondary: #6366F1 (Indigo)
- Success: #22C55E (Green)
- Warning: #F59E0B (Amber)
- Danger: #EF4444 (Red)
- Neutral: #64748B (Slate)

**Typography:**
- Headings: Inter (600-700 weight)
- Body: Inter (400-500 weight)
- Monospace: JetBrains Mono

**Spacing:**
- Base unit: 4px
- Common: 8px, 12px, 16px, 24px, 32px, 48px

---

## 5. Release Phases

### Phase 1: MVP (8-10 weeks)
- User authentication (email + Google OAuth)
- Organization setup
- Project creation
- Kanban board with drag-and-drop
- Basic task management (CRUD, subtasks)
- Comments on tasks
- Basic notifications (in-app)
- Simple dashboard

### Phase 2: Core Features (6-8 weeks)
- Time tracking (timer + manual)
- Time reports
- Email notifications
- Team management with roles
- Task filtering and search
- Activity history

### Phase 3: Advanced Features (6-8 weeks)
- Client portal
- White-label customization
- Task templates
- Smart reminders
- Advanced dashboard analytics
- File attachments

### Phase 4: Polish & Scale (4-6 weeks)
- Performance optimization
- Mobile responsiveness
- PWA support
- Two-factor authentication
- Custom domain support
- Export features (PDF, CSV)

---

## 6. Success Metrics

| Metric | Target |
|--------|--------|
| User registration to first task | < 5 minutes |
| Daily active users (DAU) | 30% of registered users |
| Task completion rate | > 70% of created tasks |
| Time tracking adoption | > 50% of users track time weekly |
| Client portal usage | > 40% of projects have client access |
| NPS Score | > 40 |
| Churn rate | < 5% monthly |

---

## 7. Risks & Mitigations

| Risk | Impact | Probability | Mitigation |
|------|--------|-------------|------------|
| Scope creep | High | High | Strict MVP definition, phased releases |
| Performance issues with drag-drop | Medium | Medium | Use optimistic updates, virtual scrolling |
| Email deliverability | Medium | Medium | Use established provider (SendGrid), SPF/DKIM setup |
| Security vulnerabilities | High | Low | Regular audits, OWASP compliance, penetration testing |
| Low adoption | High | Medium | User onboarding flow, feature tutorials |

---

## 8. Open Questions

1. Should we support multiple organizations per user?
2. What is the pricing model? (Free tier limits, paid plans)
3. Should time tracking integrate with external invoicing tools?
4. Do we need a mobile app (native) or is PWA sufficient?
5. What third-party integrations are priority? (Slack, Zapier, etc.)

---

## 9. Appendix

### A. Competitive Analysis

| Feature | MM Task Tracker | Taskip | Asana | Monday.com |
|---------|:---------------:|:------:|:-----:|:----------:|
| Kanban Board | ✓ | ✓ | ✓ | ✓ |
| Time Tracking | ✓ | ✓ | Plugin | Plugin |
| White-Label | ✓ | ✓ | - | - |
| Client Portal | ✓ | ✓ | - | ✓ |
| Google OAuth | ✓ | ✓ | ✓ | ✓ |
| Free Tier | ✓ | ✓ | ✓ | ✓ |
| Self-Host Option | TBD | - | - | - |

### B. Glossary

- **Kanban**: Visual workflow management method using cards and columns
- **White-Label**: Software that can be rebranded by customers
- **PWA**: Progressive Web App - web app with native-like capabilities
- **SLA**: Service Level Agreement
- **NPS**: Net Promoter Score - customer loyalty metric

---

*Document maintained by: Product Team*
*Last updated: January 26, 2026*
