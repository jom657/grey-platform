# MM Task Tracker

A modern, full-featured task management platform designed for digital agencies, freelancers, and small-to-medium businesses. Built with Next.js 16 and featuring Kanban-style boards, team collaboration, and a clean, responsive UI.

## Features

- **Kanban Board** - Drag-and-drop task management with customizable columns
- **Project Management** - Create and organize multiple projects
- **Task Management** - Full CRUD with priorities, due dates, and assignments
- **Subtasks** - Break down tasks into smaller, trackable items
- **Comments** - Collaborate with team members on tasks
- **User Authentication** - Secure login/register with NextAuth.js
- **Dark/Light Mode** - Theme toggle for user preference
- **Responsive Design** - Works on desktop and mobile devices

## Tech Stack

### Frontend
| Technology | Version | Purpose |
|------------|---------|---------|
| [Next.js](https://nextjs.org/) | 16.1.3 | React framework with App Router |
| [React](https://react.dev/) | 19.2.3 | UI library |
| [TypeScript](https://www.typescriptlang.org/) | 5.x | Type-safe JavaScript |
| [Tailwind CSS](https://tailwindcss.com/) | 4.x | Utility-first CSS framework |
| [shadcn/ui](https://ui.shadcn.com/) | - | Accessible UI components (Radix UI) |
| [Lucide React](https://lucide.dev/) | 0.562.0 | Icon library |

### State Management & Forms
| Technology | Version | Purpose |
|------------|---------|---------|
| [Zustand](https://zustand-demo.pmnd.rs/) | 5.0.10 | Global state management |
| [React Hook Form](https://react-hook-form.com/) | 7.71.1 | Form handling |
| [Zod](https://zod.dev/) | 4.3.5 | Schema validation |

### Database & ORM
| Technology | Version | Purpose |
|------------|---------|---------|
| [Prisma](https://www.prisma.io/) | 7.2.0 | Database ORM |
| [LibSQL](https://turso.tech/libsql) | 0.17.0 | SQLite-compatible database |

### Authentication
| Technology | Version | Purpose |
|------------|---------|---------|
| [NextAuth.js](https://next-auth.js.org/) | 5.0.0-beta.30 | Authentication framework |
| [bcryptjs](https://github.com/dcodeIO/bcrypt.js) | 3.0.3 | Password hashing |

### Additional Libraries
| Technology | Version | Purpose |
|------------|---------|---------|
| [dnd-kit](https://dndkit.com/) | 6.3.1 | Drag and drop functionality |
| [date-fns](https://date-fns.org/) | 4.1.0 | Date utilities |
| [next-themes](https://github.com/pacocoursey/next-themes) | 0.4.6 | Theme management |

## Project Structure

```
mm_tasktracker/
├── prisma/
│   ├── schema.prisma          # Database schema
│   ├── migrations/            # Database migrations
│   └── seed.ts                # Seed data script
├── src/
│   ├── actions/               # Server actions
│   │   ├── auth.ts            # Authentication actions
│   │   ├── comments.ts        # Comment CRUD
│   │   ├── projects.ts        # Project CRUD
│   │   ├── subtasks.ts        # Subtask CRUD
│   │   └── tasks.ts           # Task CRUD
│   ├── app/
│   │   ├── (auth)/            # Auth route group
│   │   │   ├── login/         # Login page
│   │   │   └── register/      # Register page
│   │   ├── (dashboard)/       # Dashboard route group
│   │   │   ├── dashboard/     # Main dashboard
│   │   │   └── projects/      # Projects & Kanban boards
│   │   ├── api/               # API routes
│   │   │   └── auth/          # NextAuth API
│   │   ├── globals.css        # Global styles
│   │   ├── layout.tsx         # Root layout
│   │   └── page.tsx           # Landing page
│   ├── components/
│   │   ├── auth/              # Auth forms
│   │   ├── board/             # Kanban board components
│   │   ├── project/           # Project components
│   │   ├── shared/            # Shared components (navbar, sidebar)
│   │   ├── task/              # Task modal, comments, subtasks
│   │   └── ui/                # shadcn/ui components
│   ├── lib/
│   │   ├── auth.ts            # NextAuth configuration
│   │   ├── prisma.ts          # Prisma client
│   │   └── utils.ts           # Utility functions
│   ├── stores/
│   │   └── board-store.ts     # Zustand store for board state
│   └── types/
│       └── index.ts           # TypeScript types
├── package.json
├── tsconfig.json
└── README.md
```

## Database Schema

```
User
├── id, email, name, password, image, role
├── projects (member of)
├── ownedProjects
├── tasks (assigned)
├── createdTasks
└── comments

Project
├── id, name, description
├── owner (User)
├── members (User[])
├── columns
└── tasks

Column
├── id, name, position, color
├── project
└── tasks

Task
├── id, title, description, position, priority, dueDate
├── column, project, assignee, creator
├── subtasks
└── comments

Subtask
├── id, title, completed, position
└── task

Comment
├── id, content, createdAt
├── task
└── author
```

## Getting Started

### Prerequisites

- Node.js 18.x or higher
- npm, yarn, or pnpm

### Installation

1. **Clone the repository**
   ```bash
   git clone https://github.com/hash-slinginging-slasher/mm_tracker.git
   cd mm_tracker
   ```

2. **Install dependencies**
   ```bash
   npm install
   ```

3. **Set up environment variables**

   Create a `.env` file in the root directory:
   ```env
   AUTH_SECRET="your-auth-secret-here"
   DATABASE_URL="file:./dev.db"
   ```

4. **Initialize the database**
   ```bash
   npx prisma migrate dev
   ```

5. **Seed the database (optional)**
   ```bash
   npm run db:seed
   ```

6. **Start the development server**
   ```bash
   npm run dev
   ```

7. **Open the app**

   Visit [http://localhost:3000](http://localhost:3000) in your browser.

## Scripts

| Command | Description |
|---------|-------------|
| `npm run dev` | Start development server |
| `npm run build` | Build for production |
| `npm run start` | Start production server |
| `npm run lint` | Run ESLint |
| `npm run db:seed` | Seed the database |

## Roadmap

See [PRD.md](./PRD.md) for the full product requirements document including:

- Time tracking
- Email notifications
- White-label customization
- Client portal
- Task templates
- Smart reminders
- Dashboard analytics

## License

This project is private.

---

Built with Next.js 16, React 19, and Prisma 7
