import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { FolderKanban, Plus, CheckCircle2, Clock, AlertTriangle } from "lucide-react";

export default async function DashboardPage() {
  const session = await auth();

  if (!session?.user) {
    return null;
  }

  // Check if user is admin
  const currentUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  const isAdmin = currentUser?.role === "ADMIN";

  // Admins see all projects and tasks
  const [projects, recentTasks, taskStats] = await Promise.all([
    prisma.project.findMany({
      where: isAdmin
        ? {} // Admins see all projects
        : {
            OR: [
              { ownerId: session.user.id },
              { members: { some: { id: session.user.id } } },
            ],
          },
      include: {
        _count: {
          select: { tasks: true },
        },
      },
      orderBy: { updatedAt: "desc" },
      take: 5,
    }),
    prisma.task.findMany({
      where: isAdmin
        ? {} // Admins see all tasks
        : {
            OR: [
              { creatorId: session.user.id },
              { assignees: { some: { id: session.user.id } } },
            ],
          },
      include: {
        column: true,
        project: {
          select: { name: true },
        },
      },
      orderBy: { updatedAt: "desc" },
      take: 5,
    }),
    prisma.task.findMany({
      where: isAdmin
        ? {} // Admins see all task stats
        : {
            OR: [
              { creatorId: session.user.id },
              { assignees: { some: { id: session.user.id } } },
            ],
          },
      select: { priority: true },
    }),
  ]);

  // Manual groupBy for task stats (groupBy doesn't support relation filters)
  const taskStatMap = new Map<string, number>();
  for (const t of taskStats) {
    taskStatMap.set(t.priority, (taskStatMap.get(t.priority) || 0) + 1);
  }
  const totalTasks = taskStats.length;
  const urgentTasks = taskStatMap.get("URGENT") || 0;
  const highTasks = taskStatMap.get("HIGH") || 0;

  return (
    <div className="p-6">
      <div className="mb-8">
        <h1 className="text-3xl font-bold">Welcome back, {session.user.name?.split(" ")[0]}!</h1>
        <p className="text-muted-foreground">Here&apos;s an overview of your work.</p>
      </div>

      <div className="mb-8 grid gap-4 md:grid-cols-3">
        <Card className="border-t-4 border-t-primary shadow-md transition-all hover:shadow-lg hover:-translate-y-1">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Projects</CardTitle>
            <div className="rounded-full bg-primary/10 p-2">
              <FolderKanban className="h-5 w-5 text-primary" />
            </div>
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold text-brand-gradient">{projects.length}</div>
            <p className="text-xs text-muted-foreground mt-1">Active projects</p>
          </CardContent>
        </Card>
        <Card className="border-t-4 border-t-accent shadow-md transition-all hover:shadow-lg hover:-translate-y-1">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Tasks</CardTitle>
            <div className="rounded-full bg-accent/10 p-2">
              <CheckCircle2 className="h-5 w-5 text-accent" />
            </div>
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold text-brand-gradient">{totalTasks}</div>
            <p className="text-xs text-muted-foreground mt-1">All your tasks</p>
          </CardContent>
        </Card>
        <Card className="border-t-4 border-t-orange-500 shadow-md transition-all hover:shadow-lg hover:-translate-y-1">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Urgent/High Priority</CardTitle>
            <div className="rounded-full bg-orange-500/10 p-2">
              <AlertTriangle className="h-5 w-5 text-orange-500" />
            </div>
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold text-orange-500">{urgentTasks + highTasks}</div>
            <p className="text-xs text-muted-foreground mt-1">Needs attention</p>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <div>
                <CardTitle>Your Projects</CardTitle>
                <CardDescription>Recent projects you&apos;re working on</CardDescription>
              </div>
              <Link href="/projects">
                <Button variant="outline" size="sm">
                  <Plus className="mr-2 h-4 w-4" />
                  New Project
                </Button>
              </Link>
            </div>
          </CardHeader>
          <CardContent>
            {projects.length === 0 ? (
              <p className="text-center text-muted-foreground py-8">
                No projects yet. Create your first project!
              </p>
            ) : (
              <div className="space-y-3">
                {projects.map((project) => (
                  <Link
                    key={project.id}
                    href={`/projects/${project.id}`}
                    className="flex items-center justify-between rounded-lg border p-3 hover:bg-muted/50 transition-colors"
                  >
                    <div className="flex items-center gap-3">
                      <FolderKanban className="h-5 w-5 text-primary" />
                      <span className="font-medium">{project.name}</span>
                    </div>
                    <span className="text-sm text-muted-foreground">
                      {project._count.tasks} tasks
                    </span>
                  </Link>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Recent Tasks</CardTitle>
            <CardDescription>Tasks you&apos;ve been working on</CardDescription>
          </CardHeader>
          <CardContent>
            {recentTasks.length === 0 ? (
              <p className="text-center text-muted-foreground py-8">
                No tasks yet. Start by creating a project!
              </p>
            ) : (
              <div className="space-y-3">
                {recentTasks.map((task) => (
                  <Link
                    key={task.id}
                    href={`/projects/${task.projectId}`}
                    className="flex items-center justify-between rounded-lg border p-3 hover:bg-muted/50 transition-colors"
                  >
                    <div>
                      <p className="font-medium">{task.title}</p>
                      <p className="text-sm text-muted-foreground">
                        {task.project.name} &middot; {task.column.name}
                      </p>
                    </div>
                    <span
                      className={`inline-flex items-center rounded-full px-2 py-1 text-xs font-medium ${
                        task.priority === "URGENT"
                          ? "bg-red-100 text-red-700"
                          : task.priority === "HIGH"
                          ? "bg-orange-100 text-orange-700"
                          : task.priority === "MEDIUM"
                          ? "bg-yellow-100 text-yellow-700"
                          : "bg-green-100 text-green-700"
                      }`}
                    >
                      {task.priority.toLowerCase()}
                    </span>
                  </Link>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
