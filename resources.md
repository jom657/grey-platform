# Project Resources

## Railway Deployment

- **Production URL:** https://mm-tasktracker-production.up.railway.app
- **Project Name:** mm-tasktracker
- **Dashboard:** https://railway.com/project/d4c6407b-76c9-4706-8fe5-ee32e2c83a46
- **Region:** US East 4

## GitHub Repository

- **URL:** https://github.com/hash-slinginging-slasher/mm_tracker
- **Branch:** main
- **Clone:** `git clone https://github.com/hash-slinginging-slasher/mm_tracker.git`

## Vercel Deployment

- **Production URL:** https://mmtracker-five.vercel.app
- **Project Name:** mm_tracker
- **Dashboard:** https://vercel.com/jodels-projects-911327be/mm_tracker
- **Region:** Washington, D.C., USA (iad1)

### Cron Jobs (Hobby Plan - Daily Only)
| Path | Schedule | Description |
|------|----------|-------------|
| `/api/email/send` | `0 0 * * *` | Process email queue (midnight UTC) |
| `/api/email/digest?type=daily` | `0 9 * * *` | Send daily digest (9 AM UTC) |

## Supabase Database

- **Project ID:** peyosryhvmwjwsbfcfum
- **Region:** AWS ap-south-1 (Mumbai)
- **Dashboard:** https://supabase.com/dashboard/project/peyosryhvmwjwsbfcfum
- **Connection Pooler:** aws-1-ap-south-1.pooler.supabase.com:5432

### Database Info
- **Type:** PostgreSQL
- **ORM:** Prisma 7
- **Schema:** `prisma/schema.prisma`

## Demo Accounts

All accounts use password: `password123`

| Email | Role | Description |
|-------|------|-------------|
| admin@example.com | Admin | Full system access |
| manager@example.com | Manager | Project management |
| client@example.com | Client | Client portal access |
| employee1@example.com | Member | John Employee |
| employee2@example.com | Member | Jane Employee |

## Email Configuration

Email functionality (including user invitations) requires Gmail API credentials:

```env
GMAIL_CLIENT_ID="your-gmail-client-id"
GMAIL_CLIENT_SECRET="your-gmail-client-secret"
GMAIL_REFRESH_TOKEN="your-gmail-refresh-token"
GMAIL_USER_EMAIL="your-email@gmail.com"
```

### Email Features
- User invitation emails with accept links
- Task assignment notifications
- Due date reminders
- Comment notifications
- Project invitation emails

## Quick Links

- [GitHub Repo](https://github.com/hash-slinginging-slasher/mm_tracker)
- [Live App](https://mmtracker-five.vercel.app)
- [Vercel Dashboard](https://vercel.com/jodels-projects-911327be/mm_tracker)
- [Supabase Dashboard](https://supabase.com/dashboard/project/peyosryhvmwjwsbfcfum)
