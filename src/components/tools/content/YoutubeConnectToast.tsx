"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

/** One toast after the YouTube connect flow returns here, then drops the query params. */
export function YoutubeConnectToast({ status, message }: { status: "connected" | "error" | null; message: string | null }) {
  const router = useRouter();
  const shown = useRef(false);
  useEffect(() => {
    if (!status || shown.current) return;
    shown.current = true;
    if (status === "connected") toast.success(message || "YouTube connected");
    else toast.error(message || "Couldn't connect YouTube");
    router.replace("/tools/content?tab=posts");
  }, [status, message, router]);
  return null;
}
