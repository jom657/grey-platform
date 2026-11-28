import { Clock } from "lucide-react";

export default function PortalHome() {
  return (
    <div className="mx-auto flex max-w-xl flex-col items-center px-6 py-24 text-center">
      <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20">
        <Clock className="h-5 w-5" />
      </div>
      <h1 className="mt-4 text-2xl font-bold tracking-tight text-foreground">Your client portal is being set up.</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Your clients, their onboarding details and their reports will appear here soon.
      </p>
    </div>
  );
}
