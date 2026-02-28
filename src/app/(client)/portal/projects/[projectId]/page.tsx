import { auth } from "@/lib/auth";
import { redirect, notFound } from "next/navigation";
import { getClientSubprojects } from "@/actions/client";
import prisma from "@/lib/prisma";
import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ArrowLeft, Columns3 } from "lucide-react";

interface ClientProjectPageProps {
  params: Promise<{ projectId: string }>;
}

export default async function ClientProjectPage({ params }: ClientProjectPageProps) {
  const session = await auth();
  if (!session?.user) {
    redirect("/login");
  }

  const { projectId } = await params;

  const project = await prisma.project.findFirst({
    where: {
      id: projectId,
      members: { some: { id: session.user.id } },
    },
    select: {
      id: true,
      name: true,
      description: true,
    },
  });

  if (!project) {
    notFound();
  }

  let subprojects;
  try {
    subprojects = await getClientSubprojects(projectId);
  } catch {
    notFound();
  }

  return (
    <div className="flex flex-col h-[calc(100vh-3.5rem)]">
      {/* Project Header */}
      <div className="border-b bg-background px-6 py-4">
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

      {/* Subproject Grid */}
      <div className="flex-1 overflow-y-auto p-6">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h2 className="text-lg font-semibold">Boards</h2>
            <p className="text-sm text-muted-foreground">
              {subprojects.length === 0
                ? "No boards yet"
                : `${subprojects.length} board${subprojects.length !== 1 ? "s" : ""}`}
            </p>
          </div>
        </div>

        {subprojects.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <p className="text-muted-foreground">No boards available yet.</p>
          </div>
        ) : (
          <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {subprojects.map((sp) => (
              <Link
                key={sp.id}
                href={`/portal/projects/${projectId}/${sp.id}`}
                className="block group"
              >
                <Card className="h-full transition-all duration-200 hover:shadow-lg hover:scale-[1.02] hover:border-primary/50">
                  <CardHeader className="pb-2">
                    <div className="flex items-center gap-2">
                      <Columns3 className="h-5 w-5 text-primary shrink-0 transition-transform duration-200 group-hover:scale-110" />
                      <CardTitle className="text-lg truncate">{sp.name}</CardTitle>
                    </div>
                  </CardHeader>
                  <CardContent className="pt-0">
                    {sp.description && (
                      <p className="text-sm text-muted-foreground line-clamp-2 mb-3">
                        {sp.description}
                      </p>
                    )}
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-3 text-sm text-muted-foreground">
                        {sp._count && (
                          <>
                            <span>{sp._count.tasks} task{sp._count.tasks !== 1 ? "s" : ""}</span>
                            <span>{sp._count.columns} column{sp._count.columns !== 1 ? "s" : ""}</span>
                          </>
                        )}
                      </div>
                      {sp.department && (
                        <Badge variant="secondary" className="text-xs">
                          {sp.department.name}
                        </Badge>
                      )}
                    </div>
                  </CardContent>
                </Card>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
