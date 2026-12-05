// Emails a published monthly report to the client with a fresh link, in the agency's name.
// Order: validate → issue a new link → sendEmail (context = the client) → on success the old links
// stop working in 30 days and the report records who got it; on a refusal the new link is revoked
// and the reason is stored, so a refused send leaves everything as it was.
import { sendEmail } from "@/lib/email";
import { MonthlyReportEmail, monthlyReportText } from "@/lib/email-templates/monthly-report";
import { OutboundBlockedError } from "@/lib/platform/outbound";
import { brandForContext } from "@/lib/platform/agency-brand";
import { NO_REPLY_TO_REASON } from "@/lib/agencies/client-email-notice";
import { tenantDb } from "@/lib/tenant/db";
import { expireOtherLinks, issueReportLink, revokeReportLinkById } from "@/lib/reports/links";
import { monthName } from "@/components/client-report/format";
import { getMonthlyReport, markSendError, markSent } from "./store";

export type SendReportResult = { ok: true; to: string[] } | { ok: false; reason: string };

export const NO_CONTACT_EMAIL_REASON = "Add the client's email on the Clients page";
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function monD(iso: string): string | null {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : `${MON[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

/** Maps what sendEmail reported to the copy the agency reads. */
export function refusalReason(r: { error?: string; blocked?: boolean; noSender?: boolean }): string {
  if (r.noSender) return "Your agency's email isn't set up yet";
  if (r.blocked) return "This email address can't receive this agency's mail";
  const startsOn = /starts on (\S+)$/.exec(r.error ?? "")?.[1];
  const date = startsOn ? monD(startsOn) : null;
  if (date) return `Your agency's email starts on ${date}`;
  if (r.error === NO_REPLY_TO_REASON) return "Your agency's email isn't set up yet";
  return "Couldn't send the email";
}

export async function sendMonthlyReport(
  agencyId: string,
  clientAccountId: string,
  reportId: string,
  userId: string,
  now: Date = new Date(),
): Promise<SendReportResult> {
  const db = tenantDb(agencyId);
  const client = await db.clientAccount.findFirst({ where: { id: clientAccountId }, select: { id: true, contactEmail: true, ccEmails: true } });
  if (!client) throw new Error("Forbidden");
  const found = await db.clientMonthlyReport.findFirst({ where: { id: reportId, clientAccountId }, select: { month: true } });
  if (!found) throw new Error("Forbidden");
  const report = await getMonthlyReport(agencyId, clientAccountId, found.month);
  if (!report) throw new Error("Forbidden");

  if (report.status !== "PUBLISHED") return { ok: false, reason: "Publish the report first" };
  if (report.sentAt) return { ok: false, reason: "This report was already emailed to the client" };
  const contact = client.contactEmail?.trim();
  if (!contact) return { ok: false, reason: NO_CONTACT_EMAIL_REASON };
  const cc = (client.ccEmails ?? []).map((e: string) => e.trim()).filter((e: string) => e && e.toLowerCase() !== contact.toLowerCase());

  const context = { clientAccountId };
  const link = await issueReportLink(clientAccountId, agencyId, userId);
  const fail = async (reason: string): Promise<SendReportResult> => {
    try {
      await revokeReportLinkById(link.id, now);
      await markSendError(agencyId, report.id, reason);
    } catch (e) {
      console.error("[monthly-report] could not record a refused send:", e instanceof Error ? e.message : e);
    }
    return { ok: false, reason };
  };

  let result;
  try {
    const brand = await brandForContext(context);
    const props = {
      brand,
      month: report.month,
      verdict: report.content.verdict,
      headline: report.content.headline.filter((h) => h.shown).map((h) => ({ label: h.label, value: h.value, prev: h.prev })),
      work: report.content.work.filter((w) => !w.hidden).slice(0, 5).map((w) => w.title),
      url: link.url,
    };
    result = await sendEmail({
      to: contact,
      cc: cc.length ? cc : undefined,
      subject: `Your ${monthName(report.month)} report from ${brand.name}`,
      react: MonthlyReportEmail(props),
      text: monthlyReportText(props),
      context,
    });
  } catch (e) {
    if (e instanceof OutboundBlockedError) return fail("Email is off on this server");
    console.error("[monthly-report] send failed:", e instanceof Error ? e.message : e);
    return fail("Couldn't send the email");
  }
  if (!result.success) return fail(refusalReason(result));

  const to = [contact, ...cc];
  try {
    await expireOtherLinks(agencyId, clientAccountId, link.id, now);
    await markSent(agencyId, report.id, to);
  } catch (e) {
    // The email is out: don't report a failure the client has already received.
    console.error("[monthly-report] sent, but could not record it:", e instanceof Error ? e.message : e);
  }
  return { ok: true, to };
}
