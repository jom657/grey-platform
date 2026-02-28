"use client";

import { useSession, signOut } from "next-auth/react";
import { useEffect, useRef, useState } from "react";
import { UserAvatar } from "@/components/shared/user-avatar";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  LogOut, Mail, Shield, UserCheck, Briefcase, Check, Eye, EyeOff, Camera, User, Loader2,
} from "lucide-react";
import { updateProfileName, updatePassword } from "@/actions/profile";

async function getUserRole(): Promise<string | null> {
  const response = await fetch("/api/user/role");
  if (response.ok) {
    const data = await response.json();
    return data.role;
  }
  return null;
}

async function getUserImage(): Promise<string | null> {
  const response = await fetch("/api/user/me");
  if (response.ok) {
    const data = await response.json();
    return data.image ?? null;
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
  const { data: session, status, update } = useSession();
  const [role, setRole] = useState<string | null>(null);
  // Image fetched fresh from DB so a page refresh always shows the latest
  const [dbImage, setDbImage] = useState<string | null | undefined>(undefined);

  // Avatar upload state
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const [avatarUploading, setAvatarUploading] = useState(false);
  const [avatarError, setAvatarError] = useState("");

  // Edit name state
  const [nameValue, setNameValue] = useState("");
  const [nameSaving, setNameSaving] = useState(false);
  const [nameError, setNameError] = useState("");
  const [nameSuccess, setNameSuccess] = useState(false);

  // Change password state
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [pwSaving, setPwSaving] = useState(false);
  const [pwError, setPwError] = useState("");
  const [pwSuccess, setPwSuccess] = useState(false);

  useEffect(() => {
    if (session?.user) {
      setNameValue(session.user.name ?? "");
      getUserRole().then(setRole);
      // Always fetch current image from DB — JWT may be stale after upload
      getUserImage().then(setDbImage);
    }
  }, [session?.user?.id]);

  if (status === "loading") {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
      </div>
    );
  }

  if (!session?.user) return null;

  const { email } = session.user;
  const displayName = session.user.name;
  // Once DB image is fetched use it; while loading fall back to session
  const currentImage = dbImage !== undefined ? dbImage : (session.user.image ?? null);
  const roleInfo = role ? roleConfig[role] : null;

  // ── Avatar upload ────────────────────────────────────────────
  async function handleAvatarChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    setAvatarError("");

    if (file.size > 5 * 1024 * 1024) {
      setAvatarError("Image must be smaller than 5 MB");
      return;
    }
    if (!["image/jpeg", "image/png", "image/gif", "image/webp"].includes(file.type)) {
      setAvatarError("Only JPEG, PNG, GIF, or WebP images are allowed");
      return;
    }

    setAvatarUploading(true);

    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/upload/avatar", { method: "POST", body: fd });
      const data = await res.json();

      if (!res.ok || !data.imageUrl) {
        setAvatarError(data.error ?? "Upload failed");
        return;
      }

      // Update local state immediately so the avatar refreshes right away
      setDbImage(data.imageUrl);

      // Tell the navbar (and any other listener) the image changed
      window.dispatchEvent(
        new CustomEvent("avatar-updated", { detail: { imageUrl: data.imageUrl } })
      );

      // Rotate the JWT cookie so future page loads also reflect the new image
      await update();
    } catch {
      setAvatarError("Upload failed. Please try again.");
    } finally {
      setAvatarUploading(false);
      if (avatarInputRef.current) avatarInputRef.current.value = "";
    }
  }

  // ── Name update ──────────────────────────────────────────────
  async function handleSaveName(e: React.FormEvent) {
    e.preventDefault();
    setNameError("");
    setNameSuccess(false);
    setNameSaving(true);
    const result = await updateProfileName(nameValue);
    setNameSaving(false);
    if (result.error) {
      setNameError(result.error);
    } else {
      setNameSuccess(true);
      await update();
      setTimeout(() => setNameSuccess(false), 3000);
    }
  }

  // ── Password update ──────────────────────────────────────────
  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setPwError("");
    setPwSuccess(false);

    if (newPassword !== confirmPassword) {
      setPwError("New passwords do not match");
      return;
    }

    setPwSaving(true);
    const result = await updatePassword(currentPassword, newPassword);
    setPwSaving(false);

    if (result.error) {
      setPwError(result.error);
    } else {
      setPwSuccess(true);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setTimeout(() => setPwSuccess(false), 3000);
    }
  }

  return (
    <div className="p-6 max-w-2xl mx-auto space-y-6">
      <h1 className="text-2xl font-bold">Profile</h1>

      {/* ── Account info ──────────────────────────── */}
      <Card>
        <CardHeader>
          <CardTitle>Account Information</CardTitle>
          <CardDescription>Your personal account details</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          {/* Avatar + upload */}
          <div className="flex items-center gap-5">
            <div className="relative shrink-0">
              <UserAvatar
                name={displayName}
                image={currentImage}
                className="h-20 w-20 text-2xl"
              />
              {/* Camera overlay */}
              <button
                type="button"
                onClick={() => avatarInputRef.current?.click()}
                disabled={avatarUploading}
                className="absolute inset-0 flex items-center justify-center rounded-full bg-black/40 opacity-0 hover:opacity-100 transition-opacity focus-visible:opacity-100 disabled:cursor-not-allowed"
                aria-label="Change profile photo"
              >
                {avatarUploading
                  ? <Loader2 className="h-6 w-6 text-white animate-spin" />
                  : <Camera className="h-6 w-6 text-white" />
                }
              </button>
              <input
                ref={avatarInputRef}
                type="file"
                accept="image/jpeg,image/png,image/gif,image/webp"
                className="hidden"
                onChange={handleAvatarChange}
              />
            </div>

            <div className="space-y-1">
              <h2 className="text-xl font-semibold">{displayName || "User"}</h2>
              {roleInfo ? (
                <Badge className={roleInfo.className}>
                  {roleInfo.icon}
                  {roleInfo.label}
                </Badge>
              ) : (
                <p className="text-sm text-muted-foreground">Loading…</p>
              )}
              <button
                type="button"
                onClick={() => avatarInputRef.current?.click()}
                disabled={avatarUploading}
                className="text-xs text-primary hover:underline disabled:opacity-50 block pt-0.5"
              >
                {avatarUploading ? "Uploading…" : "Change photo"}
              </button>
              {avatarError && (
                <p className="text-xs text-destructive">{avatarError}</p>
              )}
            </div>
          </div>

          {/* Details */}
          <div className="space-y-4 pt-4 border-t">
            <div className="flex items-center gap-3">
              <Mail className="h-5 w-5 text-muted-foreground shrink-0" />
              <div>
                <p className="text-sm text-muted-foreground">Email</p>
                <p className="font-medium">{email}</p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <Shield className="h-5 w-5 text-muted-foreground shrink-0" />
              <div>
                <p className="text-sm text-muted-foreground">Role</p>
                <p className="font-medium">{roleInfo?.label ?? "Loading…"}</p>
              </div>
            </div>
          </div>

          {/* Sign out */}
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

      {/* ── Edit name ─────────────────────────────── */}
      <Card>
        <CardHeader>
          <CardTitle>Edit Profile</CardTitle>
          <CardDescription>Update your display name</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSaveName} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="name">Name</Label>
              <Input
                id="name"
                value={nameValue}
                onChange={(e) => setNameValue(e.target.value)}
                placeholder="Your name"
                disabled={nameSaving}
              />
            </div>

            {nameError && <p className="text-sm text-destructive">{nameError}</p>}
            {nameSuccess && (
              <p className="text-sm text-green-600 flex items-center gap-1">
                <Check className="h-4 w-4" /> Name updated successfully
              </p>
            )}

            <Button type="submit" disabled={nameSaving || !nameValue.trim()}>
              {nameSaving ? "Saving…" : "Save name"}
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* ── Change password ────────────────────────── */}
      <Card>
        <CardHeader>
          <CardTitle>Change Password</CardTitle>
          <CardDescription>Enter your current password to set a new one</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleChangePassword} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="currentPassword">Current password</Label>
              <div className="relative">
                <Input
                  id="currentPassword"
                  type={showCurrent ? "text" : "password"}
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="••••••••"
                  disabled={pwSaving}
                  className="pr-10"
                />
                <button
                  type="button"
                  onClick={() => setShowCurrent((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  tabIndex={-1}
                >
                  {showCurrent ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="newPassword">New password</Label>
              <div className="relative">
                <Input
                  id="newPassword"
                  type={showNew ? "text" : "password"}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="••••••••"
                  disabled={pwSaving}
                  className="pr-10"
                />
                <button
                  type="button"
                  onClick={() => setShowNew((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  tabIndex={-1}
                >
                  {showNew ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="confirmPassword">Confirm new password</Label>
              <div className="relative">
                <Input
                  id="confirmPassword"
                  type={showConfirm ? "text" : "password"}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="••••••••"
                  disabled={pwSaving}
                  className="pr-10"
                />
                <button
                  type="button"
                  onClick={() => setShowConfirm((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  tabIndex={-1}
                >
                  {showConfirm ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {pwError && <p className="text-sm text-destructive">{pwError}</p>}
            {pwSuccess && (
              <p className="text-sm text-green-600 flex items-center gap-1">
                <Check className="h-4 w-4" /> Password changed successfully
              </p>
            )}

            <Button
              type="submit"
              disabled={pwSaving || !currentPassword || !newPassword || !confirmPassword}
            >
              {pwSaving ? "Saving…" : "Change password"}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
