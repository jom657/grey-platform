import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { loadBuilderData } from "@/actions/onboarding-builder-data";
import { OnboardingBuilder } from "@/components/admin/onboarding/OnboardingBuilder";

export default async function OnboardingBuilderPage() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const me = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  if (me?.role !== "ADMIN" && me?.role !== "MANAGER") redirect("/dashboard");

  const data = await loadBuilderData();

  return (
    <div className="space-y-6 p-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Onboarding builder</h1>
        <p className="text-muted-foreground">
          Design the services, forms, and questions clients see — changes apply instantly, no deploy.
        </p>
      </div>
      <OnboardingBuilder data={data} />
    </div>
  );
}
