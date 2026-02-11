# MM Task Tracker - Project Context

## Project Overview

MM Task Tracker is a modern Kanban-style task management application built with Next.js 16, TypeScript, and Prisma ORM. The application provides a comprehensive solution for project management with features including drag-and-drop task management, user authentication, project organization, and collaborative tools.

### Key Technologies
- **Framework**: Next.js 16 (App Router) with React 19
- **Language**: TypeScript 5
- **Database**: SQLite (via libSQL adapter)
- **ORM**: Prisma 7
- **Authentication**: NextAuth.js 5 (beta)
- **Styling**: Tailwind CSS 4 with shadcn/ui components
- **Drag & Drop**: @dnd-kit
- **State Management**: Zustand
- **Icons**: Lucide React

### Architecture
The application follows a modern Next.js architecture with:
- App Router for routing
- Server Actions for data mutations
- Client-side state management with Zustand
- Prisma ORM for database operations
- NextAuth.js for authentication
- Component-based UI with shadcn/ui

## Project Structure

```
mm_tasktracker/
├── prisma/
│   ├── schema.prisma          # Database schema
│   ├── seed.ts                # Seed data script
│   └── dev.db                 # SQLite database
├── src/
│   ├── app/
│   │   ├── (auth)/
│   │   │   ├── login/page.tsx
│   │   │   ├── register/page.tsx
│   │   │   └── layout.tsx
│   │   ├── (dashboard)/
│   │   │   ├── dashboard/page.tsx
│   │   │   ├── projects/
│   │   │   │   ├── page.tsx
│   │   │   │   └── [projectId]/
│   │   │   │       ├── page.tsx
│   │   │   │       └── settings/page.tsx
│   │   │   └── layout.tsx
│   │   ├── api/
│   │   │   ├── auth/[...nextauth]/route.ts
│   │   │   └── projects/[projectId]/route.ts
│   │   ├── layout.tsx
│   │   ├── page.tsx
│   │   └── globals.css
│   ├── components/
│   │   ├── ui/                # shadcn components
│   │   ├── auth/
│   │   │   ├── login-form.tsx
│   │   │   └── register-form.tsx
│   │   ├── board/
│   │   │   ├── kanban-board.tsx
│   │   │   ├── board-column.tsx
│   │   │   ├── task-card.tsx
│   │   │   └── add-task-form.tsx
│   │   ├── task/
│   │   │   ├── task-modal.tsx
│   │   │   ├── subtask-list.tsx
│   │   │   └── comment-section.tsx
│   │   ├── project/
│   │   │   ├── project-card.tsx
│   │   │   └── create-project-modal.tsx
│   │   ├── shared/
│   │   │   ├── navbar.tsx
│   │   │   ├── sidebar.tsx
│   │   │   └── user-avatar.tsx
│   │   └── providers.tsx
│   ├── actions/
│   │   ├── auth.ts
│   │   ├── projects.ts
│   │   ├── tasks.ts
│   │   ├── subtasks.ts
│   │   └── comments.ts
│   ├── stores/
│   │   └── board-store.ts
│   ├── lib/
│   │   ├── prisma.ts
│   │   ├── auth.ts
│   │   └── utils.ts
│   ├── types/
│   │   └── index.ts
│   └── generated/
│       └── prisma/            # Generated Prisma client
├── .env
├── package.json
└── tsconfig.json
```

## Database Schema

The application uses a relational database schema with the following main entities:

### Models
- **User**: Stores user information (id, email, name, password, role)
- **Project**: Represents projects with ownership and membership (id, name, description, ownerId)
- **Column**: Kanban board columns within projects (id, name, position, color, projectId)
- **Task**: Individual tasks with metadata (id, title, description, position, priority, dueDate, columnId, projectId, assigneeId)
- **Subtask**: Child tasks of main tasks (id, title, completed, position, taskId)
- **Comment**: Comments on tasks (id, content, taskId, authorId)

### Enums
- **Role**: ADMIN, MEMBER
- **Priority**: LOW, MEDIUM, HIGH, URGENT

## Building and Running

### Prerequisites
- Node.js 18+
- npm

### Installation and Setup
```bash
# Install dependencies
npm install

# Generate Prisma client
npx prisma generate

# Push schema to database
npx prisma db push

# Seed with demo data (optional)
npm run db:seed

# Start development server
npm run dev
```

### Available Scripts
- `npm run dev` - Start development server
- `npm run build` - Build for production
- `npm run start` - Start production server
- `npm run lint` - Run ESLint
- `npm run db:seed` - Seed database with demo data

### Demo Account
After running the seed script:
- **Email**: demo@example.com
- **Password**: password123

## Key Features

### Authentication
- User registration with email/password
- User login with credentials
- Password hashing with bcryptjs
- JWT-based session management
- Protected routes (dashboard requires authentication)

### Projects
- Create new projects with name and description
- Default columns created automatically (To Do, In Progress, Done)
- Custom column configurations per project
- Project list view with task counts
- Project settings page (rename, delete)
- Project ownership tracking

### Kanban Board
- Visual column-based layout
- Color-coded columns
- Task count per column
- Scrollable columns for many tasks
- Responsive design

### Drag and Drop
- Drag tasks between columns
- Reorder tasks within columns
- Optimistic updates (instant UI feedback)
- Server persistence of task positions
- Visual drag overlay

### Tasks
- Create tasks with quick-add form
- Task title and description
- Priority levels (Low, Medium, High, Urgent)
- Due date assignment
- Assignee selection from project members
- Task detail modal with full editing
- Delete tasks

### Subtasks
- Add subtasks to any task
- Checkbox-style completion toggle
- Progress bar showing completion percentage
- Delete subtasks

### Comments
- Add comments to tasks
- Author attribution with avatar
- Timestamp display (relative time)
- Delete own comments

## Development Conventions

### Code Style
- TypeScript with strict mode enabled
- ESLint for code linting
- Tailwind CSS for styling with shadcn/ui components
- Component-based architecture
- Server Actions for data mutations
- Client components for interactivity

### Naming Conventions
- PascalCase for React components
- camelCase for functions and variables
- kebab-case for file names
- Use descriptive names for clarity

### Folder Structure
- `src/app` - Next.js pages and routing
- `src/components` - Reusable UI components
- `src/actions` - Server actions for data operations
- `src/lib` - Utility functions and libraries
- `src/stores` - Client-side state management
- `src/types` - TypeScript type definitions

### Environment Variables
```env
# Database
DATABASE_URL="file:./dev.db"

# NextAuth
AUTH_SECRET="your-secret-key"
NEXTAUTH_URL="http://localhost:3000"
```

## API Routes

### Authentication
- `/api/auth/[...nextauth]` - NextAuth.js authentication endpoints

### Projects
- `/api/projects/[projectId]` - Get project details

## Server Actions

### Auth (`src/actions/auth.ts`)
- `registerUser` - Create new user account
- `loginUser` - Authenticate user

### Projects (`src/actions/projects.ts`)
- `createProject` - Create project with default columns
- `updateProject` - Update project name/description
- `deleteProject` - Delete project and all related data

### Tasks (`src/actions/tasks.ts`)
- `createTask` - Create task in column
- `updateTask` - Update task details
- `deleteTask` - Delete task
- `moveTask` - Move task between columns/positions
- `getTask` - Get task with all relations

### Subtasks (`src/actions/subtasks.ts`)
- `createSubtask` - Add subtask to task
- `toggleSubtask` - Toggle completion status
- `deleteSubtask` - Remove subtask

### Comments (`src/actions/comments.ts`)
- `createComment` - Add comment to task
- `updateComment` - Edit comment content
- `deleteComment` - Remove comment

## Key Components

### KanbanBoard (`src/components/board/kanban-board.tsx`)
Main board component that orchestrates drag-and-drop functionality using @dnd-kit. Manages column rendering and task movement with optimistic updates.

### TaskModal (`src/components/task/task-modal.tsx`)
Full-featured task detail view with inline editing for all fields, subtask management, and comment section.

### BoardStore (`src/stores/board-store.ts`)
Zustand store for managing board state with optimistic updates. Provides instant UI feedback while server actions persist changes.

## Future Enhancements
- Google OAuth authentication
- Team collaboration / member invites
- File attachments
- Task labels/tags
- Due date notifications
- Activity log
- Search and filtering
- Keyboard shortcuts
- Mobile app (React Native)
- Real-time collaboration (WebSockets)