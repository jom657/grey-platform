"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { connectMessage } from "@/lib/youtube/connect-messages";

/** One toast after the YouTube connect flow returns here, then drops the query params. */
export function YoutubeConnectToast({ status, code }: { status: "connected" | "error" | null; code: string | null }) {
  const router = useRouter();
  const shown = useRef(false);
  useEffect(() => {
    if (!status || shown.current) return;
    shown.current = true;
    if (status === "connected") toast.success(connectMessage(status, null));
    else toast.error(connectMessage(status, code));
    router.replace("/tools/content?tab=posts");
  }, [status, code, router]);
  return null;
}
