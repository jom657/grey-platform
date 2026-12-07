import { Priority, Role } from "@prisma/client";

export type { Priority, Role };

export interface UserSession {
  id: string;
  email: string;
  name?: string | null;
  image?: string | null;
}

export interface ProjectWithDetails {
  id: string;
  name: string;
  description: string | null;
  ownerId: string;
  createdAt: Date;
  updatedAt: Date;
  owner: {
    id: string;
    name: string | null;
    email: string;
    image: string | null;
  };
  members: {
    id: string;
    name: string | null;
    email: string;
    image: string | null;
  }[];
  columns: ColumnWithTasks[];
  _count?: {
    tasks: number;
  };
}

export interface SubprojectType {
  id: string;
  name: string;
  description: string | null;
  position: number;
  projectId: string;
  departmentId: string | null;
  /** Done tasks here count on the client's monthly report (shared client projects). */
  showOnReport?: boolean;
  createdAt: Date;
  updatedAt: Date;
  department?: { id: string; name: string } | null;
  members?: { id: string; name: string | null; email: string; image: string | null }[];
  _count?: { tasks: number; columns: number };
  columns?: { id: string; name: string; position: number; isDone: boolean; color?: string; _count: { tasks: number } }[];
  /** Open tasks due before today (the project overview). */
  overdue?: number;
}

export interface ColumnWithTasks {
  id: string;
  name: string;
  position: number;
  color: string;
  isDone: boolean;
  projectId: string;
  subprojectId: string;
  tasks: TaskWithDetails[];
}

export interface TaskWithDetails {
  id: string;
  title: string;
  description: string | null;
  /** Gmail thread of an inbox (email / meeting-notes) task; enables the Reply tab. */
  sourceThreadId?: string | null;
  sourceKind?: string | null;
  position: number;
  priority: Priority;
  dueDate: Date | null;
  columnId: string;
  projectId: string;
  subprojectId: string;
  creatorId: string;
  createdAt: Date;
  updatedAt: Date;
  assignees: {
    id: string;
    name: string | null;
    email: string;
    image: string | null;
  }[];
  departments: {
    id: string;
    name: string;
  }[];
  creator: {
    id: string;
    name: string | null;
    email: string;
    image: string | null;
  };
  project?: {
    id: string;
    name: string;
    owner?: {
      id: string;
      name: string | null;
      email: string;
      image: string | null;
    };
    members?: {
      id: string;
      name: string | null;
      email: string;
      image: string | null;
    }[];
    clientUsers?: {
      id: string;
      name: string | null;
      email: string;
      image: string | null;
    }[];
    clientLinks?: {
      client: {
        id: string;
        name: string;
        contactEmail: string | null;
        ccEmails: string[];
      };
    }[];
  } | null;
  subproject?: { id: string; name: string } | null;
  column?: { id: string; name: string; color: string } | null;
  links?: TaskLinkType[];
  subtasks: SubtaskType[];
  comments: CommentWithAuthor[];
  attachments?: {
    id: string;
    originalName: string;
    mimeType: string;
    size: number;
  }[];
  defaultEmailTemplateId?: string | null;
  _count?: {
    subtasks?: number;
    comments?: number;
    attachments?: number;
  };
}

export interface TaskLinkType {
  id: string;
  url: string;
  title: string | null;
  position: number;
}

export interface SubtaskLinkType {
  id: string;
  url: string;
  title: string | null;
  position: number;
}

export interface SubtaskType {
  id: string;
  title: string;
  description: string | null;
  completed: boolean;
  position: number;
  taskId: string;
  assigneeId: string | null;
  assignee?: {
    id: string;
    name: string | null;
    email: string;
    image: string | null;
  } | null;
  links: SubtaskLinkType[];
}

export interface CommentWithAuthor {
  id: string;
  content: string;
  taskId: string;
  authorId: string;
  createdAt: Date;
  updatedAt: Date;
  author: {
    id: string;
    name: string | null;
    email: string;
    image: string | null;
  };
}

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      email: string;
      name?: string | null;
      image?: string | null;
      role: string;
    };
  }
}
