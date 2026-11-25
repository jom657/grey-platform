"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { socialConnectMessage, type SocialConnectStatus } from "@/lib/social/connect-messages";

/** One toast after a LinkedIn / Pinterest / X / … connect flow returns here, then drops the query params. */
export function SocialConnectToast({ provider, status, code }: { provider: string | null; status: SocialConnectStatus | null; code: string | null }) {
  const router = useRouter();
  const shown = useRef(false);
  useEffect(() => {
    if (!provider || !status || shown.current) return;
    shown.current = true;
    const text = socialConnectMessage(provider, status, code);
    if (status === "connected") toast.success(text);
    else if (status === "pick") toast.info(text);
    else toast.error(text);
    router.replace("/tools/content");
  }, [provider, status, code, router]);
  return null;
}
