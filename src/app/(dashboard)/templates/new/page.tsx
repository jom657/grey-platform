import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { getAssignableUsers } from "@/actions/projects";
import { getDepartmentsWithUsers } from "@/actions/departments";
import { TemplateBuilder } from "@/components/template/template-builder";

export default async function NewTemplatePage() {
  const session = await auth();
  if (!session?.user) redirect("/login");

  const currentUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });

  if (currentUser?.role !== "ADMIN" && currentUser?.role !== "MANAGER") {
    redirect("/dashboard");
  }

  const [users, departments] = await Promise.all([
    getAssignableUsers(),
    getDepartmentsWithUsers(),
  ]);

  return <TemplateBuilder users={users} departments={departments} />;
}
