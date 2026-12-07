// One line under the client header: setup progress, each step a link to the Setup tab until it is done.
import Link from "next/link";
import { Check } from "lucide-react";
import type { SetupStep } from "@/lib/agency-workspace/client-setup";

const box = "mt-5 flex flex-wrap items-center gap-x-5 gap-y-1 rounded-2xl border border-border bg-card px-4 py-2";

export function SetupChecklist({ steps, setupHref }: { steps: SetupStep[]; setupHref: string }) {
  const done = steps.filter((s) => s.done).length;
  if (steps.length > 0 && done === steps.length) {
    return (
      <div className={box} aria-label="Setup">
        <Link href={setupHref} className="inline-flex min-h-[44px] items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
          <span className="grid h-[18px] w-[18px] place-items-center rounded-full bg-emerald-600 text-white" aria-hidden>
            <Check className="h-3 w-3" />
          </span>
          Setup complete
        </Link>
      </div>
    );
  }
  return (
    <div className={box} aria-label="Setup">
      <b className="text-sm font-semibold text-foreground">
        Setup {done} of {steps.length}
      </b>
      {steps.map((s) =>
        s.done ? (
          <span key={s.key} className="inline-flex min-h-[44px] items-center gap-2 text-sm text-muted-foreground">
            <span className="grid h-[18px] w-[18px] place-items-center rounded-full bg-emerald-600 text-white" aria-hidden>
              <Check className="h-3 w-3" />
            </span>
            {s.label}
          </span>
        ) : (
          <Link key={s.key} href={setupHref} className="inline-flex min-h-[44px] items-center gap-2 text-sm text-foreground hover:underline hover:decoration-primary">
            <span className="h-[18px] w-[18px] rounded-full border-[1.5px] border-dashed border-primary" aria-hidden />
            {s.label}
          </Link>
        ),
      )}
    </div>
  );
}
