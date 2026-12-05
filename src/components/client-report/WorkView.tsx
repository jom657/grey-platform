import { ComingUp } from "./ComingUp";
import { UpdateNotes } from "./UpdateNotes";
import { WorkDone } from "./WorkDone";
import { monthName } from "./format";
import type { ClientReport } from "@/lib/reports/client-report";

/** Work done, what's coming up and the notes. Goals join it in a later task. */
export function WorkView({ report }: { report: ClientReport }) {
  const { live, liveFallback } = report;
  const subtitle = live || liveFallback ? "So far this month" : `In ${monthName(report.month)}`;
  return (
    <>
      <WorkDone workDone={report.workDone} subtitle={subtitle} />
      {(live || liveFallback) && <ComingUp plan={report.plan} />}
      <UpdateNotes report={report} />
    </>
  );
}
