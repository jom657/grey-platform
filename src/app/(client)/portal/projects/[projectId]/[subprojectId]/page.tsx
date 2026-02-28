import { auth } from "@/lib/auth";
import { redirect, notFound } from "next/navigation";
import { getClientSubproject } from "@/actions/client";
import { ClientProjectBoard } from "@/components/client/client-project-board";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Users, ArrowLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { UserAvatar } from "@/components/shared/user-avatar";

interface ClientSubprojectPageProps {
  params: Promise<{ projectId: string; subprojectId: string }>;
}

export default async function ClientSubprojectPage({ params }: ClientSubprojectPageProps) {
  const session = await auth();
  if (!session?.user) {
    redirect("/login");
  }

  const { projectId, subprojectId } = await params;

  let subproject;
  try {
    subproject = await getClientSubproject(subprojectId);
  } catch {
    notFound();
  }

  if (subproject.project.id !== projectId) {
    notFound();
  }

  const project = subproject.project;

  const totalTasks = subproject.columns.reduce(
    (acc, col) => acc + col.tasks.length,
    0
  );
  const completedTasks = subproject.columns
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
      {/* Header */}
      <div className="border-b bg-background px-6 py-4">
        <div className="flex items-start justify-between">
          <div>
            <div className="flex items-center gap-1.5 mb-1 text-sm text-muted-foreground">
              <Link href="/portal/projects" className="hover:text-foreground">
                <ArrowLeft className="h-4 w-4" />
              </Link>
              <Link
                href={`/portal/projects/${projectId}`}
                className="hover:text-foreground transition-colors"
              >
                {project.name}
              </Link>
              <ChevronRight className="h-3.5 w-3.5" />
              <span className="text-foreground font-medium">{subproject.name}</span>
            </div>
            <h1 className="text-xl font-bold">{subproject.name}</h1>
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
        <ClientProjectBoard
          project={{
            id: project.id,
            name: project.name,
            description: null,
            members: project.members,
            columns: subproject.columns,
          }}
        />
      </div>
    </div>
  );
}
