import { auth } from "@/lib/auth";
import { redirect, notFound } from "next/navigation";
import { getClientProject } from "@/actions/client";
import { ClientProjectBoard } from "@/components/client/client-project-board";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Users, ArrowLeft } from "lucide-react";
import Link from "next/link";
import { UserAvatar } from "@/components/shared/user-avatar";

interface ClientProjectPageProps {
  params: Promise<{ projectId: string }>;
}

export default async function ClientProjectPage({ params }: ClientProjectPageProps) {
  const session = await auth();
  if (!session?.user) {
    redirect("/login");
  }

  const { projectId } = await params;

  let project;
  try {
    project = await getClientProject(projectId);
  } catch {
    notFound();
  }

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
    <div className="flex flex-col h-[calc(100vh-3.5rem)]">
      {/* Project Header */}
      <div className="border-b bg-background px-6 py-4">
        <div className="flex items-start justify-between">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <Link
                href="/portal/projects"
                className="text-muted-foreground hover:text-foreground"
              >
                <ArrowLeft className="h-4 w-4" />
              </Link>
              <h1 className="text-xl font-bold">{project.name}</h1>
            </div>
            {project.description && (
              <p className="text-sm text-muted-foreground max-w-2xl">
                {project.description}
              </p>
            )}
          </div>

          <div className="flex items-center gap-4">
            {/* Progress */}
            <Card className="w-48">
              <CardContent className="p-3">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs text-muted-foreground">Progress</span>
                  <span className="text-sm font-medium">{progress}%</span>
                </div>
                <Progress value={progress} className="h-2" />
                <p className="text-xs text-muted-foreground mt-1">
                  {completedTasks}/{totalTasks} tasks
                </p>
              </CardContent>
            </Card>

            {/* Team */}
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-muted-foreground" />
              <div className="flex -space-x-2">
                {project.members.slice(0, 5).map((member) => (
                  <UserAvatar
                    key={member.id}
                    name={member.name}
                    image={member.image}
                    className="h-8 w-8 border-2 border-background"
                  />
                ))}
                {project.members.length > 5 && (
                  <div className="h-8 w-8 rounded-full bg-muted flex items-center justify-center text-xs border-2 border-background">
                    +{project.members.length - 5}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Kanban Board (Read-only) */}
      <div className="flex-1 overflow-hidden">
        <ClientProjectBoard project={project} />
      </div>
    </div>
  );
}
