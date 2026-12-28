"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Bot } from "lucide-react";
import { toast } from "sonner";
import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { setAgentsLaunched } from "@/actions/agency-agents-admin";
import { SectionHeader } from "./SectionHeader";

const FAILED = "Something went wrong. Please try again.";

/**
 * The AI agents launch switch (ADMIN only; setAgentsLaunched checks it again). On: every agency,
 * and every agency made later, gets the AI agents key. Off: new agencies stop getting it;
 * agencies keep the key they have (switch it off on each agency's features).
 */
export function AgentsLaunchCard({ launched }: { launched: boolean }) {
  const router = useRouter();
  const [confirmOn, setConfirmOn] = useState(false);
  const [pending, start] = useTransition();

  function apply(on: boolean) {
    setConfirmOn(false);
    start(async () => {
      try {
        const res = await setAgentsLaunched(on);
        if ("error" in res) {
          toast.error(res.error);
          return;
        }
        toast.success(on ? "AI agents are on for every agency." : "New agencies no longer get AI agents.");
        router.refresh();
      } catch {
        toast.error(FAILED);
      }
    });
  }

  return (
    <Card className="overflow-hidden p-0">
      <SectionHeader
        icon={Bot}
        title="AI agents for every agency"
        subtitle={
          launched
            ? "On: every agency has the AI agent, and new agencies get it too."
            : "Off: only agencies switched on in their features have the AI agent."
        }
        action={
          <Switch
            aria-label="AI agents for every agency"
            checked={launched}
            disabled={pending}
            onCheckedChange={(on) => (on ? setConfirmOn(true) : apply(false))}
          />
        }
      />
      <AlertDialog open={confirmOn} onOpenChange={setConfirmOn}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Turn on AI agents for every agency?</AlertDialogTitle>
            <AlertDialogDescription>
              AI agents are switched on for every agency, so their staff can chat with the AI agent. New agencies get
              it too. Turning this off later doesn&apos;t switch it off for the agencies that have it: do that in each
              agency&apos;s features.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => apply(true)}>Turn on</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
