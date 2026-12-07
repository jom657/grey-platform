import { redirect } from "next/navigation";

// Onboarding moved to the Agencies page (Jom, 2026-12-08): expand an agency's row to see it.
export default function OnboardingPage() {
  redirect("/admin/agencies");
}
