// What "Start build" does. Without React, so it is tested directly.
import { toast } from "sonner";
import { createWebsiteBuild } from "@/actions/websites";
import { FAILED } from "./use-website-build";

export type StartDialog = {
  /** Is the dialog still on screen? It can be closed before the answer comes. */
  isOpen: () => boolean;
  go: (buildId: string) => void;
  rereadList: () => void;
};

/** Starts a build and goes to it; someone who closed the dialog stays put and sees it in the list. False when it failed. */
export async function startBuild(clientAccountId: string, dialog: StartDialog): Promise<boolean> {
  try {
    const res = await createWebsiteBuild({ clientAccountId });
    if ("error" in res) {
      toast.error(res.error);
      return false;
    }
    if (dialog.isOpen()) dialog.go(res.buildId);
    else dialog.rereadList();
    return true;
  } catch {
    toast.error(FAILED);
    // It may have been made all the same.
    dialog.rereadList();
    return false;
  }
}
