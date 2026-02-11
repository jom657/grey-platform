"use client";

import { useSession, signOut } from "next-auth/react";
import { useEffect, useState } from "react";
import { UserAvatar } from "@/components/shared/user-avatar";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { LogOut, Mail, User, Shield, UserCheck, Briefcase } from "lucide-react";

// Server action to get user role
async function getUserRole(): Promise<string | null> {
  const response = await fetch("/api/user/role");
  if (response.ok) {
    const data = await response.json();
    return data.role;
  }
  return null;
}

const roleConfig: Record<string, { label: string; icon: React.ReactNode; className: string }> = {
  ADMIN: {
    label: "Admin",
    icon: <Shield className="h-3 w-3 mr-1" />,
    className: "bg-red-500 hover:bg-red-600",
  },
  MANAGER: {
    label: "Manager",
    icon: <UserCheck className="h-3 w-3 mr-1" />,
    className: "bg-blue-500 hover:bg-blue-600",
  },
  MEMBER: {
    label: "Member",
    icon: <User className="h-3 w-3 mr-1" />,
    className: "bg-gray-500 hover:bg-gray-600",
  },
  CLIENT: {
    label: "Client",
    icon: <Briefcase className="h-3 w-3 mr-1" />,
    className: "bg-purple-500 hover:bg-purple-600",
  },
};

export default function ProfilePage() {
  const { data: session, status } = useSession();
  const [role, setRole] = useState<string | null>(null);

  useEffect(() => {
    if (session?.user) {
      getUserRole().then(setRole);
    }
  }, [session?.user]);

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
  const roleInfo = role ? roleConfig[role] : null;

  return (
    <div className="p-6 max-w-2xl mx-auto">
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
              <h2 className="text-xl font-semibold">{name || "User"}</h2>
              {roleInfo ? (
                <Badge className={`mt-1 ${roleInfo.className}`}>
                  {roleInfo.icon}
                  {roleInfo.label}
                </Badge>
              ) : (
                <p className="text-muted-foreground">Loading...</p>
              )}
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

            <div className="flex items-center gap-3">
              <Shield className="h-5 w-5 text-muted-foreground" />
              <div>
                <p className="text-sm text-muted-foreground">Role</p>
                <p className="font-medium">{roleInfo?.label || "Loading..."}</p>
              </div>
            </div>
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
