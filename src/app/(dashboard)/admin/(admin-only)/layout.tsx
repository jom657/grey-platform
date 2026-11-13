import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { CompanyOnlyPage } from "@/components/shared/CompanyOnlyPage";
import { scopeIsWhiteLabel } from "@/lib/agencies/features";
import { getAgencyScope } from "@/lib/agencies/scope";

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();

  if (!session?.user) {
    redirect("/login");
  }

  const currentUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });

  if (currentUser?.role !== "ADMIN") {
    redirect("/dashboard");
  }

  if (await scopeIsWhiteLabel(await getAgencyScope())) {
    return <CompanyOnlyPage />;
  }

  return <>{children}</>;
}
