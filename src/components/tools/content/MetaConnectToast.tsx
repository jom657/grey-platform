"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { metaConnectMessage, type MetaConnectStatus } from "@/lib/meta/connect-messages";

/** One toast after the Facebook connect flow returns here, then drops the query params. */
export function MetaConnectToast({ status, code }: { status: MetaConnectStatus | null; code: string | null }) {
  const router = useRouter();
  const shown = useRef(false);
  useEffect(() => {
    if (!status || shown.current) return;
    shown.current = true;
    const text = metaConnectMessage(status, code);
    if (status === "connected") toast.success(text);
    else if (status === "pick") toast.info(text);
    else toast.error(text);
    router.replace("/tools/content?tab=posts");
  }, [status, code, router]);
  return null;
}
