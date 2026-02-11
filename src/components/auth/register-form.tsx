"use client";

import { useActionState, useEffect } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { registerUser, AuthState } from "@/actions/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { AlertCircle, Loader2, Mail } from "lucide-react";
import { Role } from "@prisma/client";

const initialState: AuthState = {};

interface InvitationData {
  token: string;
  email: string;
  name: string | null;
  role: Role;
  inviterName: string | null;
}

interface RegisterFormProps {
  invitation?: InvitationData | null;
  invitationError?: string | null;
}

export function RegisterForm({ invitation, invitationError }: RegisterFormProps) {
  const router = useRouter();
  const [state, formAction, isPending] = useActionState(registerUser, initialState);

  useEffect(() => {
    if (state.success) {
      router.push("/login?registered=true");
    }
  }, [state.success, router]);

  const roleDisplay = invitation?.role
    ? invitation.role.charAt(0) + invitation.role.slice(1).toLowerCase()
    : null;

  // Show error if invitation is invalid
  if (invitationError) {
    return (
      <Card className="w-full max-w-md">
        <CardHeader className="space-y-1">
          <CardTitle className="text-2xl font-bold">Invalid Invitation</CardTitle>
          <CardDescription>
            There was a problem with your invitation
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex items-center gap-2 rounded-md bg-destructive/10 p-3 text-sm text-destructive">
            <AlertCircle className="h-4 w-4" />
            {invitationError}
          </div>
        </CardContent>
        <CardFooter className="flex flex-col space-y-4">
          <Link href="/register" className="w-full">
            <Button variant="outline" className="w-full">
              Register without invitation
            </Button>
          </Link>
          <p className="text-center text-sm text-muted-foreground">
            Already have an account?{" "}
            <Link href="/login" className="text-primary underline-offset-4 hover:underline">
              Sign in
            </Link>
          </p>
        </CardFooter>
      </Card>
    );
  }

  return (
    <Card className="w-full max-w-md">
      <CardHeader className="space-y-1">
        <CardTitle className="text-2xl font-bold">
          {invitation ? "Accept Invitation" : "Create an account"}
        </CardTitle>
        <CardDescription>
          {invitation ? (
            <span>
              {invitation.inviterName || "An administrator"} invited you to join as a{" "}
              <Badge variant="secondary" className="ml-1">
                {roleDisplay}
              </Badge>
            </span>
          ) : (
            "Enter your details to create a new account"
          )}
        </CardDescription>
      </CardHeader>
      <form action={formAction}>
        <CardContent className="space-y-4">
          {state.error && (
            <div className="flex items-center gap-2 rounded-md bg-destructive/10 p-3 text-sm text-destructive">
              <AlertCircle className="h-4 w-4" />
              {state.error}
            </div>
          )}

          {invitation && (
            <>
              <input type="hidden" name="invitationToken" value={invitation.token} />
              <input type="hidden" name="email" value={invitation.email} />
            </>
          )}

          <div className="space-y-2">
            <Label htmlFor="name">Name</Label>
            <Input
              id="name"
              name="name"
              type="text"
              placeholder="John Doe"
              defaultValue={invitation?.name || ""}
              required
              disabled={isPending}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="email">Email</Label>
            <div className="relative">
              <Input
                id="email"
                name={invitation ? undefined : "email"}
                type="email"
                placeholder="name@example.com"
                defaultValue={invitation?.email || ""}
                required={!invitation}
                disabled={isPending}
                readOnly={!!invitation}
                className={invitation ? "bg-muted pr-10" : ""}
              />
              {invitation && (
                <Mail className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              )}
            </div>
            {invitation && (
              <p className="text-xs text-muted-foreground">
                Email is locked to your invitation
              </p>
            )}
          </div>
          <div className="space-y-2">
            <Label htmlFor="password">Password</Label>
            <Input
              id="password"
              name="password"
              type="password"
              placeholder="At least 6 characters"
              required
              minLength={6}
              disabled={isPending}
            />
          </div>
        </CardContent>
        <CardFooter className="flex flex-col space-y-4">
          <Button type="submit" className="w-full" disabled={isPending}>
            {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {invitation ? "Complete Registration" : "Create account"}
          </Button>
          <p className="text-center text-sm text-muted-foreground">
            Already have an account?{" "}
            <Link href="/login" className="text-primary underline-offset-4 hover:underline">
              Sign in
            </Link>
          </p>
        </CardFooter>
      </form>
    </Card>
  );
}
