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
 * and every agency made later, gets the AI agents keys. Off: new agencies stop getting them;
 * agencies keep the keys they have (switch those off on each agency's features).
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
            ? "On: every agency has the AI agents, and new agencies get them too."
            : "Off: only agencies switched on in their features have AI agents."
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
              The AI agents keys are added to every agency, so their staff can chat with the SEO, Content and Ads
              agents. New agencies get them too. Turning this off later doesn&apos;t remove the keys: switch them off
              on each agency&apos;s features.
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
