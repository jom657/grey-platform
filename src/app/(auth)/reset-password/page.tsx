import { Suspense } from "react";
import { ResetPasswordFormWrapper } from "@/components/auth/reset-password-form-wrapper";

export default function ResetPasswordPage() {
  return (
    <Suspense>
      <ResetPasswordFormWrapper />
    </Suspense>
  );
}
