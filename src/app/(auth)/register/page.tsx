import { redirect } from "next/navigation";
import { RegisterForm } from "@/components/auth/register-form";
import { verifyInvitation } from "@/actions/invitations";

interface RegisterPageProps {
  searchParams: Promise<{ token?: string }>;
}

export default async function RegisterPage({ searchParams }: RegisterPageProps) {
  const params = await searchParams;
  const token = params.token;

  // Public self-registration is disabled — this route only accepts an
  // invitation. Without a token there's nothing to accept, so send visitors
  // to the sign-in page.
  if (!token) {
    redirect("/login");
  }

  const result = await verifyInvitation(token);
  const invitationData =
    result.valid && result.invitation
      ? {
          token,
          email: result.invitation.email,
          name: result.invitation.name,
          role: result.invitation.role,
          inviterName: result.invitation.creatorName,
        }
      : null;
  const invitationError = invitationData ? null : result.error;

  return (
    <RegisterForm
      invitation={invitationData}
      invitationError={invitationError}
    />
  );
}
