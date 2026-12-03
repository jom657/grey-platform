import Link from "next/link";
import type { AgencyHealthRow } from "@/lib/platform-health/read";

const OK = <span className="text-emerald-700 dark:text-emerald-400">OK</span>;
const problems = (n: number) => (n === 0 ? OK : <span className="font-medium text-amber-700 dark:text-amber-400">{n} ⚠</span>);
const NOT_SET_UP = <span className="text-muted-foreground">Not set up</span>;

function noticeDay(d: Date): string {
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}

function emailCell(a: AgencyHealthRow) {
  if (a.clientEmail === "ON") return <span className="text-emerald-700 dark:text-emerald-400">On</span>;
  if (a.clientEmail === "NOTICE")
    return <span className="text-foreground">On (notice ends {a.noticeEndsAt ? noticeDay(a.noticeEndsAt) : "soon"})</span>;
  return (
    <span className="font-medium text-amber-700 dark:text-amber-400">
      Off
      {a.clientEmailReason && <span className="block text-xs font-normal text-muted-foreground">{a.clientEmailReason}</span>}
    </span>
  );
}

export function AgenciesHealthTable({ agencies }: { agencies: AgencyHealthRow[] }) {
  return (
    <section aria-labelledby="agencies" className="space-y-3">
      <h2 id="agencies" className="text-lg font-semibold text-foreground">Agencies</h2>
      <div className="overflow-x-auto rounded-lg border border-border bg-card">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left text-xs text-muted-foreground">
              <th className="px-4 py-2 font-medium">Agency</th>
              <th className="px-4 py-2 font-medium">Clients</th>
              <th className="px-4 py-2 font-medium">Logins</th>
              <th className="px-4 py-2 font-medium">Analytics</th>
              <th className="px-4 py-2 font-medium">Automations</th>
              <th className="px-4 py-2 font-medium">Client email</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {agencies.length === 0 && (
              <tr><td colSpan={6} className="px-4 py-3 text-muted-foreground">No agencies yet.</td></tr>
            )}
            {agencies.map((a) => (
              <tr key={a.id}>
                <td className="px-4 py-2.5">
                  <Link href={`/admin/agencies/${a.id}`} className="font-medium text-foreground hover:underline">{a.name}</Link>
                </td>
                <td className="px-4 py-2.5 text-foreground">{a.clients}</td>
                <td className="px-4 py-2.5">{a.setUp ? problems(a.logins) : NOT_SET_UP}</td>
                <td className="px-4 py-2.5">{a.setUp ? problems(a.analytics) : NOT_SET_UP}</td>
                <td className="px-4 py-2.5">{a.setUp ? problems(a.automations) : NOT_SET_UP}</td>
                <td className="px-4 py-2.5">{emailCell(a)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
