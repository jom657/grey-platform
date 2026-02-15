import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { getTemplates } from "@/actions/templates";
import { TemplateList } from "@/components/template/template-list";

export default async function TemplatesPage() {
  const session = await auth();
  if (!session?.user) redirect("/login");

  const currentUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });

  if (currentUser?.role !== "ADMIN" && currentUser?.role !== "MANAGER") {
    redirect("/dashboard");
  }

  const templates = await getTemplates();

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Project Templates</h1>
          <p className="text-muted-foreground">
            Create reusable templates with pre-defined cards, subtasks, and assignments.
          </p>
        </div>
      </div>
      <TemplateList templates={templates} />
    </div>
  );
}
