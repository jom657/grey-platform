import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { ClientLoginForm } from "@/components/auth/client-login-form";

export default async function ClientLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ email?: string }>;
}) {
  const session = await auth();
  if (session?.user) redirect("/dashboard");

  const { email } = await searchParams;
  return <ClientLoginForm initialEmail={email ?? ""} />;
}
