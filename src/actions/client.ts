"use server";

import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";

// Get projects the client is a member of
export async function getClientProjects() {
  const session = await auth();
  if (!session?.user?.id) {
    throw new Error("Unauthorized");
  }

  const projects = await prisma.project.findMany({
    where: {
      members: {
        some: {
          id: session.user.id,
        },
      },
    },
    include: {
      owner: {
        select: {
          id: true,
          name: true,
          email: true,
          image: true,
        },
      },
      members: {
        select: {
          id: true,
          name: true,
          email: true,
          image: true,
        },
      },
      columns: {
        include: {
          tasks: true,
        },
      },
      _count: {
        select: {
          tasks: true,
        },
      },
    },
    orderBy: {
      updatedAt: "desc",
    },
  });

  return projects;
}

// Get a specific project with full details for the client
export async function getClientProject(projectId: string) {
  const session = await auth();
  if (!session?.user?.id) {
    throw new Error("Unauthorized");
  }

  const project = await prisma.project.findFirst({
    where: {
      id: projectId,
      members: {
        some: {
          id: session.user.id,
        },
      },
    },
    include: {
      owner: {
        select: {
          id: true,
          name: true,
          email: true,
          image: true,
        },
      },
      members: {
        select: {
          id: true,
          name: true,
          email: true,
          image: true,
        },
      },
      columns: {
        orderBy: {
          position: "asc",
        },
        include: {
          tasks: {
            orderBy: {
              position: "asc",
            },
            include: {
              assignees: {
                select: {
                  id: true,
                  name: true,
                  email: true,
                  image: true,
                },
              },
              subtasks: {
                orderBy: {
                  position: "asc",
                },
              },
              _count: {
                select: {
                  comments: true,
                  attachments: true,
                },
              },
            },
          },
        },
      },
    },
  });

  if (!project) {
    throw new Error("Project not found or access denied");
  }

  return project;
}

// Get dashboard stats for the client
export async function getClientDashboardStats() {
  const session = await auth();
  if (!session?.user?.id) {
    throw new Error("Unauthorized");
  }

  // Get all projects the client is a member of
  const projects = await prisma.project.findMany({
    where: {
      members: {
        some: {
          id: session.user.id,
        },
      },
    },
    include: {
      columns: {
        include: {
          tasks: true,
        },
      },
    },
  });

  // Calculate stats
  let totalTasks = 0;
  let completedTasks = 0;
  let overdueTasks = 0;
  let upcomingTasks = 0;

  const now = new Date();
  const weekFromNow = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

  for (const project of projects) {
    for (const column of project.columns) {
      const isCompletedColumn = column.name.toLowerCase().includes("done") ||
                                 column.name.toLowerCase().includes("complete");

      for (const task of column.tasks) {
        totalTasks++;

        if (isCompletedColumn) {
          completedTasks++;
        } else if (task.dueDate) {
          if (new Date(task.dueDate) < now) {
            overdueTasks++;
          } else if (new Date(task.dueDate) <= weekFromNow) {
            upcomingTasks++;
          }
        }
      }
    }
  }

  return {
    totalProjects: projects.length,
    totalTasks,
    completedTasks,
    overdueTasks,
    upcomingTasks,
    completionRate: totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0,
  };
}

// Get recent tasks for the client
export async function getClientRecentTasks(limit: number = 5) {
  const session = await auth();
  if (!session?.user?.id) {
    throw new Error("Unauthorized");
  }

  const tasks = await prisma.task.findMany({
    where: {
      project: {
        members: {
          some: {
            id: session.user.id,
          },
        },
      },
    },
    include: {
      column: true,
      project: {
        select: {
          id: true,
          name: true,
        },
      },
      assignees: {
        select: {
          id: true,
          name: true,
          email: true,
          image: true,
        },
      },
    },
    orderBy: {
      updatedAt: "desc",
    },
    take: limit,
  });

  return tasks;
}

// Get upcoming deadlines for the client
export async function getClientUpcomingDeadlines(limit: number = 5) {
  const session = await auth();
  if (!session?.user?.id) {
    throw new Error("Unauthorized");
  }

  const now = new Date();

  const tasks = await prisma.task.findMany({
    where: {
      project: {
        members: {
          some: {
            id: session.user.id,
          },
        },
      },
      dueDate: {
        gte: now,
      },
      column: {
        NOT: {
          name: {
            in: ["Done", "Completed", "Complete"],
          },
        },
      },
    },
    include: {
      column: true,
      project: {
        select: {
          id: true,
          name: true,
        },
      },
      assignees: {
        select: {
          id: true,
          name: true,
          email: true,
          image: true,
        },
      },
    },
    orderBy: {
      dueDate: "asc",
    },
    take: limit,
  });

  return tasks;
}

// Get subprojects for a client's project
export async function getClientSubprojects(projectId: string) {
  const session = await auth();
  if (!session?.user?.id) {
    throw new Error("Unauthorized");
  }

  // Verify client is a member of the project
  const project = await prisma.project.findFirst({
    where: {
      id: projectId,
      members: { some: { id: session.user.id } },
    },
    select: { id: true },
  });

  if (!project) {
    throw new Error("Project not found or access denied");
  }

  return prisma.subproject.findMany({
    where: { projectId },
    include: {
      department: { select: { id: true, name: true } },
      _count: { select: { tasks: true, columns: true } },
    },
    orderBy: { position: "asc" },
  });
}

// Get a specific subproject for client view (read-only board)
export async function getClientSubproject(subprojectId: string) {
  const session = await auth();
  if (!session?.user?.id) {
    throw new Error("Unauthorized");
  }

  const subproject = await prisma.subproject.findUnique({
    where: { id: subprojectId },
    include: {
      project: {
        select: {
          id: true,
          name: true,
          description: true,
          members: {
            select: { id: true, name: true, email: true, image: true },
          },
        },
      },
      columns: {
        orderBy: { position: "asc" },
        include: {
          tasks: {
            orderBy: { position: "asc" },
            include: {
              assignees: {
                select: { id: true, name: true, email: true, image: true },
              },
              subtasks: {
                orderBy: { position: "asc" },
              },
              _count: {
                select: { comments: true, attachments: true },
              },
            },
          },
        },
      },
    },
  });

  if (!subproject) {
    throw new Error("Subproject not found");
  }

  // Verify client is a member of the project
  const isMember = subproject.project.members.some(
    (m) => m.id === session.user.id
  );
  if (!isMember) {
    throw new Error("Access denied");
  }

  return subproject;
}

// Get task details for client view
export async function getClientTask(taskId: string) {
  const session = await auth();
  if (!session?.user?.id) {
    throw new Error("Unauthorized");
  }

  const task = await prisma.task.findFirst({
    where: {
      id: taskId,
      project: {
        members: {
          some: {
            id: session.user.id,
          },
        },
      },
    },
    include: {
      column: true,
      project: {
        select: {
          id: true,
          name: true,
        },
      },
      assignees: {
        select: {
          id: true,
          name: true,
          email: true,
          image: true,
        },
      },
      subtasks: {
        orderBy: {
          position: "asc",
        },
      },
      comments: {
        orderBy: {
          createdAt: "desc",
        },
        include: {
          author: {
            select: {
              id: true,
              name: true,
              email: true,
              image: true,
            },
          },
        },
      },
      attachments: {
        orderBy: {
          createdAt: "desc",
        },
        include: {
          uploadedBy: {
            select: {
              id: true,
              name: true,
              email: true,
              image: true,
            },
          },
        },
      },
    },
  });

  if (!task) {
    throw new Error("Task not found or access denied");
  }

  return task;
}
