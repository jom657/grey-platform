import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import {
  getClientDashboardStats,
  getClientRecentTasks,
  getClientUpcomingDeadlines,
  getClientProjects,
} from "@/actions/client";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import {
  FolderKanban,
  CheckCircle2,
  Clock,
  AlertTriangle,
  ListTodo,
  ArrowRight,
} from "lucide-react";
import Link from "next/link";
import { formatDistanceToNow } from "date-fns";
import { UserAvatar } from "@/components/shared/user-avatar";

const priorityColors = {
  LOW: "bg-slate-500",
  MEDIUM: "bg-blue-500",
  HIGH: "bg-orange-500",
  URGENT: "bg-red-500",
};

export default async function ClientDashboardPage() {
  const session = await auth();
  if (!session?.user) {
    redirect("/login");
  }

  const [stats, recentTasks, upcomingDeadlines, projects] = await Promise.all([
    getClientDashboardStats(),
    getClientRecentTasks(5),
    getClientUpcomingDeadlines(5),
    getClientProjects(),
  ]);

  return (
    <div className="container py-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Welcome back, {session.user.name || "Client"}</h1>
        <p className="text-muted-foreground">
          Here's an overview of your project status
        </p>
      </div>

      {/* Stats Cards */}
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Projects</CardTitle>
            <FolderKanban className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{stats.totalProjects}</div>
            <p className="text-xs text-muted-foreground">
              Projects you have access to
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Completed Tasks</CardTitle>
            <CheckCircle2 className="h-4 w-4 text-green-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{stats.completedTasks}</div>
            <div className="flex items-center gap-2 mt-1">
              <Progress value={stats.completionRate} className="h-2" />
              <span className="text-xs text-muted-foreground">{stats.completionRate}%</span>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Upcoming</CardTitle>
            <Clock className="h-4 w-4 text-blue-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{stats.upcomingTasks}</div>
            <p className="text-xs text-muted-foreground">
              Due within 7 days
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Overdue</CardTitle>
            <AlertTriangle className="h-4 w-4 text-red-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-red-500">{stats.overdueTasks}</div>
            <p className="text-xs text-muted-foreground">
              Tasks past due date
            </p>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        {/* Projects Overview */}
        <Card className="md:col-span-2">
          <CardHeader>
            <div className="flex items-center justify-between">
              <div>
                <CardTitle>Your Projects</CardTitle>
                <CardDescription>Projects you have access to</CardDescription>
              </div>
              <Link
                href="/portal/projects"
                className="text-sm text-primary hover:underline flex items-center gap-1"
              >
                View all <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          </CardHeader>
          <CardContent>
            {projects.length === 0 ? (
              <p className="text-muted-foreground text-center py-8">
                No projects assigned yet
              </p>
            ) : (
              <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                {projects.slice(0, 6).map((project) => {
                  const totalTasks = project.columns.reduce(
                    (acc, col) => acc + col.tasks.length,
                    0
                  );
                  const completedTasks = project.columns
                    .filter(
                      (col) =>
                        col.name.toLowerCase().includes("done") ||
                        col.name.toLowerCase().includes("complete")
                    )
                    .reduce((acc, col) => acc + col.tasks.length, 0);
                  const progress = totalTasks > 0
                    ? Math.round((completedTasks / totalTasks) * 100)
                    : 0;

                  return (
                    <Link
                      key={project.id}
                      href={`/portal/projects/${project.id}`}
                      className="block p-4 rounded-lg border hover:bg-muted/50 transition-colors"
                    >
                      <div className="flex items-start justify-between mb-2">
                        <h3 className="font-medium truncate">{project.name}</h3>
                        <Badge variant="outline" className="ml-2 shrink-0">
                          {totalTasks} tasks
                        </Badge>
                      </div>
                      <p className="text-sm text-muted-foreground line-clamp-2 mb-3">
                        {project.description || "No description"}
                      </p>
                      <div className="flex items-center gap-2">
                        <Progress value={progress} className="h-2 flex-1" />
                        <span className="text-xs text-muted-foreground">
                          {progress}%
                        </span>
                      </div>
                    </Link>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Recent Activity */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ListTodo className="h-5 w-5" />
              Recent Tasks
            </CardTitle>
            <CardDescription>Latest task updates</CardDescription>
          </CardHeader>
          <CardContent>
            {recentTasks.length === 0 ? (
              <p className="text-muted-foreground text-center py-8">
                No recent tasks
              </p>
            ) : (
              <div className="space-y-4">
                {recentTasks.map((task) => (
                  <div
                    key={task.id}
                    className="flex items-start gap-3 pb-3 border-b last:border-0 last:pb-0"
                  >
                    <div
                      className={`w-2 h-2 rounded-full mt-2 ${
                        priorityColors[task.priority]
                      }`}
                    />
                    <div className="flex-1 min-w-0">
                      <p className="font-medium truncate">{task.title}</p>
                      <div className="flex items-center gap-2 text-xs text-muted-foreground">
                        <span>{task.project.name}</span>
                        <span>•</span>
                        <span>{task.column.name}</span>
                      </div>
                    </div>
                    <span className="text-xs text-muted-foreground shrink-0">
                      {formatDistanceToNow(new Date(task.updatedAt), {
                        addSuffix: true,
                      })}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Upcoming Deadlines */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Clock className="h-5 w-5" />
              Upcoming Deadlines
            </CardTitle>
            <CardDescription>Tasks due soon</CardDescription>
          </CardHeader>
          <CardContent>
            {upcomingDeadlines.length === 0 ? (
              <p className="text-muted-foreground text-center py-8">
                No upcoming deadlines
              </p>
            ) : (
              <div className="space-y-4">
                {upcomingDeadlines.map((task) => (
                  <div
                    key={task.id}
                    className="flex items-start gap-3 pb-3 border-b last:border-0 last:pb-0"
                  >
                    <div
                      className={`w-2 h-2 rounded-full mt-2 ${
                        priorityColors[task.priority]
                      }`}
                    />
                    <div className="flex-1 min-w-0">
                      <p className="font-medium truncate">{task.title}</p>
                      <div className="flex items-center gap-2 text-xs text-muted-foreground">
                        <span>{task.project.name}</span>
                        {task.assignees && task.assignees.length > 0 && (
                          <>
                            <span>•</span>
                            <div className="flex items-center gap-1">
                              <div className="flex -space-x-1">
                                {task.assignees.slice(0, 2).map((a) => (
                                  <UserAvatar
                                    key={a.id}
                                    name={a.name}
                                    image={a.image}
                                    className="h-4 w-4 ring-1 ring-background"
                                  />
                                ))}
                              </div>
                              <span>{task.assignees[0].name}{task.assignees.length > 1 ? ` +${task.assignees.length - 1}` : ""}</span>
                            </div>
                          </>
                        )}
                      </div>
                    </div>
                    <Badge
                      variant={
                        task.dueDate &&
                        new Date(task.dueDate).getTime() - Date.now() <
                          24 * 60 * 60 * 1000
                          ? "destructive"
                          : "outline"
                      }
                      className="shrink-0"
                    >
                      {task.dueDate
                        ? formatDistanceToNow(new Date(task.dueDate), {
                            addSuffix: true,
                          })
                        : "No date"}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
