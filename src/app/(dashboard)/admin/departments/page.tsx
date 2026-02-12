import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import prisma from "@/lib/prisma";
import { DepartmentManagement } from "@/components/admin/department-management";

export default async function DepartmentsPage() {
  const session = await auth();
  if (!session?.user) redirect("/login");

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });

  if (user?.role !== "ADMIN") redirect("/dashboard");

  const departments = await prisma.department.findMany({
    orderBy: { name: "asc" },
    include: {
      _count: { select: { users: true } },
    },
  });

  return (
    <div className="flex-1 overflow-auto">
      <div className="border-b px-6 py-4">
        <h1 className="text-2xl font-bold">Department Management</h1>
        <p className="text-sm text-muted-foreground">
          Create and manage departments, assign users to departments
        </p>
      </div>
      <DepartmentManagement departments={departments} />
    </div>
  );
}
