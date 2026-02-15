import { redirect, notFound } from "next/navigation";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { getTemplate } from "@/actions/templates";
import { getAssignableUsers } from "@/actions/projects";
import { getDepartmentsWithUsers } from "@/actions/departments";
import { TemplateBuilder } from "@/components/template/template-builder";

interface EditTemplatePageProps {
  params: Promise<{ templateId: string }>;
}

export default async function EditTemplatePage({ params }: EditTemplatePageProps) {
  const { templateId } = await params;
  const session = await auth();
  if (!session?.user) redirect("/login");

  const currentUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });

  if (currentUser?.role !== "ADMIN" && currentUser?.role !== "MANAGER") {
    redirect("/dashboard");
  }

  const [template, users, departments] = await Promise.all([
    getTemplate(templateId),
    getAssignableUsers(),
    getDepartmentsWithUsers(),
  ]);

  if (!template) notFound();

  return <TemplateBuilder template={template} users={users} departments={departments} />;
}
