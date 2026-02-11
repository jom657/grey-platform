"use client";

import { useSession, signOut } from "next-auth/react";
import { UserAvatar } from "@/components/shared/user-avatar";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { LogOut, Mail, User, Shield } from "lucide-react";

export default function ClientProfilePage() {
  const { data: session, status } = useSession();

  if (status === "loading") {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
      </div>
    );
  }

  if (!session?.user) {
    return null;
  }

  const { name, email, image } = session.user;

  return (
    <div className="container py-6 max-w-2xl">
      <h1 className="text-2xl font-bold mb-6">Profile</h1>

      <Card>
        <CardHeader>
          <CardTitle>Account Information</CardTitle>
          <CardDescription>Your personal account details</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          {/* Avatar Section */}
          <div className="flex items-center gap-4">
            <UserAvatar
              name={name}
              image={image}
              className="h-20 w-20 text-2xl"
            />
            <div>
              <h2 className="text-xl font-semibold">{name || "Client"}</h2>
              <Badge variant="secondary" className="mt-1">
                <Shield className="h-3 w-3 mr-1" />
                Client
              </Badge>
            </div>
          </div>

          {/* User Details */}
          <div className="space-y-4 pt-4 border-t">
            <div className="flex items-center gap-3">
              <User className="h-5 w-5 text-muted-foreground" />
              <div>
                <p className="text-sm text-muted-foreground">Name</p>
                <p className="font-medium">{name || "Not set"}</p>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <Mail className="h-5 w-5 text-muted-foreground" />
              <div>
                <p className="text-sm text-muted-foreground">Email</p>
                <p className="font-medium">{email}</p>
              </div>
            </div>
          </div>

          {/* Info Note */}
          <div className="pt-4 border-t">
            <p className="text-sm text-muted-foreground">
              As a client, you have access to view project progress, task details,
              and communicate with the team through comments. Contact your project
              manager if you need to update your account information.
            </p>
          </div>

          {/* Sign Out Button */}
          <div className="pt-4 border-t">
            <Button
              variant="destructive"
              onClick={() => signOut({ callbackUrl: "/" })}
              className="w-full sm:w-auto"
            >
              <LogOut className="mr-2 h-4 w-4" />
              Sign out
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
