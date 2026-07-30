import { redirect } from "next/navigation";
import { ClipboardList } from "lucide-react";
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
    <div className="mx-auto max-w-4xl space-y-6 p-6">
      <header className="flex items-start gap-3">
        <div className="grid size-11 shrink-0 place-items-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20">
          <ClipboardList className="h-5 w-5" />
        </div>
        <div className="space-y-0.5">
          <h1 className="text-2xl font-bold tracking-tight">Onboarding builder</h1>
          <p className="text-sm text-muted-foreground">
            Design the services, forms, and questions clients see. Changes apply instantly — no deploy.
          </p>
        </div>
      </header>
      <OnboardingBuilder data={data} />
    </div>
  );
}
