import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { getClientProjects } from "@/actions/client";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { FolderKanban, Users, Calendar } from "lucide-react";
import Link from "next/link";
import { formatDistanceToNow } from "date-fns";
import { UserAvatar } from "@/components/shared/user-avatar";

export default async function ClientProjectsPage() {
  const session = await auth();
  if (!session?.user) {
    redirect("/login");
  }

  const projects = await getClientProjects();

  return (
    <div className="container py-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Your Projects</h1>
        <p className="text-muted-foreground">
          Projects you have been assigned to
        </p>
      </div>

      {projects.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <FolderKanban className="h-12 w-12 text-muted-foreground mb-4" />
            <h3 className="text-lg font-medium mb-1">No projects yet</h3>
            <p className="text-muted-foreground text-center max-w-sm">
              You haven't been assigned to any projects yet. Contact your project manager to get access.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {projects.map((project) => {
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
              <Link key={project.id} href={`/portal/projects/${project.id}`}>
                <Card className="h-full hover:bg-muted/50 transition-colors cursor-pointer">
                  <CardHeader>
                    <div className="flex items-start justify-between">
                      <div>
                        <CardTitle className="line-clamp-1">{project.name}</CardTitle>
                        <CardDescription className="line-clamp-2 mt-1">
                          {project.description || "No description"}
                        </CardDescription>
                      </div>
                      <Badge variant="outline">{totalTasks} tasks</Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {/* Progress */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-sm">
                        <span className="text-muted-foreground">Progress</span>
                        <span className="font-medium">{progress}%</span>
                      </div>
                      <Progress value={progress} className="h-2" />
                      <p className="text-xs text-muted-foreground">
                        {completedTasks} of {totalTasks} tasks completed
                      </p>
                    </div>

                    {/* Team */}
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Users className="h-4 w-4 text-muted-foreground" />
                        <span className="text-sm text-muted-foreground">Team</span>
                      </div>
                      <div className="flex -space-x-2">
                        {project.members.slice(0, 4).map((member) => (
                          <UserAvatar
                            key={member.id}
                            name={member.name}
                            image={member.image}
                            className="h-6 w-6 border-2 border-background"
                          />
                        ))}
                        {project.members.length > 4 && (
                          <div className="h-6 w-6 rounded-full bg-muted flex items-center justify-center text-xs border-2 border-background">
                            +{project.members.length - 4}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Owner & Updated */}
                    <div className="flex items-center justify-between text-xs text-muted-foreground border-t pt-3">
                      <div className="flex items-center gap-1">
                        <span>Owner:</span>
                        <span className="font-medium">{project.owner.name}</span>
                      </div>
                      <div className="flex items-center gap-1">
                        <Calendar className="h-3 w-3" />
                        <span>
                          Updated {formatDistanceToNow(new Date(project.updatedAt), { addSuffix: true })}
                        </span>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
