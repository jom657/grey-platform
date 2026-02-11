import { RegisterForm } from "@/components/auth/register-form";
import { verifyInvitation } from "@/actions/invitations";

interface RegisterPageProps {
  searchParams: Promise<{ token?: string }>;
}

export default async function RegisterPage({ searchParams }: RegisterPageProps) {
  const params = await searchParams;
  const token = params.token;

  let invitationData = null;
  let invitationError = null;

  if (token) {
    const result = await verifyInvitation(token);
    if (result.valid && result.invitation) {
      invitationData = {
        token,
        email: result.invitation.email,
        name: result.invitation.name,
        role: result.invitation.role,
        inviterName: result.invitation.creatorName,
      };
    } else {
      invitationError = result.error;
    }
  }

  return (
    <RegisterForm
      invitation={invitationData}
      invitationError={invitationError}
    />
  );
}
