import { redirect } from "next/navigation";
import { getOnboardingState } from "@/actions/onboarding";
import { OnboardingWizard } from "@/components/onboarding/OnboardingWizard";

export default async function OnboardingPage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = await params;
  const state = await getOnboardingState(projectId);

  // No access (or project missing) → bounce to dashboard.
  if (!state) redirect("/dashboard");

  return <OnboardingWizard state={state} />;
}
