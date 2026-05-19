"use server";

import { requireAdminOrManager } from "@/lib/agents/auth";
import {
  fetchAccountReport,
  fetchSmsLeadCount,
  intOrZero,
  moneyToNumber,
} from "@/lib/lsa/api";
import { isLsaConfigured } from "@/lib/lsa/oauth";
import { fetchLsaSubsectionsForRange } from "@/lib/magnet/detailed-queries";
import type { LsaSection } from "@/lib/magnet/detailed-types";
import {
  LsaApiError,
  type LsaKpis,
  type LsaPerAccountReport,
  type LsaAccountError,
} from "@/lib/lsa/types";

export type LsaKpisResult =
  | {
      configured: false;
      reason: "env-vars-missing";
    }
  | {
      configured: true;
      mode: "all" | string; // string = a specific customerId
      windowLabel: string;
      kpis: LsaKpis;
      perAccount: LsaPerAccountReport[];
      errors: LsaAccountError[];
    };

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function emptyKpis(): LsaKpis {
  return {
    currencyCode: "USD",
    chargedLeads: 0,
    totalCost: 0,
    phoneCalls: 0,
    connectedCalls: 0,
    missedCalls: 0,
    costPerLead: 0,
    smsMessages: 0,
    totalReviews: 0,
    averageRating: 0,
    prior: {
      chargedLeads: 0,
      totalCost: 0,
      phoneCalls: 0,
      connectedCalls: 0,
      missedCalls: 0,
      costPerLead: 0,
      smsMessages: 0,
    },
  };
}

async function loadAccount(
  customerId: string,
  startDate: string,
  endDate: string,
  bypassCache: boolean
): Promise<LsaPerAccountReport> {
  const [report, smsCount] = await Promise.all([
    fetchAccountReport(customerId, startDate, endDate, { bypassCache }),
    fetchSmsLeadCount(customerId, startDate, endDate, { bypassCache }),
  ]);

  const chargedLeads = intOrZero(report?.currentPeriodChargedLeads);
  const totalCost = moneyToNumber(report?.currentPeriodTotalCost);
  const phoneCalls = intOrZero(report?.currentPeriodPhoneCalls);
  const connectedCalls = intOrZero(report?.currentPeriodConnectedPhoneCalls);
  const missedCalls = Math.max(0, phoneCalls - connectedCalls);
  const costPerLead = chargedLeads > 0 ? totalCost / chargedLeads : 0;

  const priorCharged = intOrZero(report?.previousPeriodChargedLeads);
  const priorCost = moneyToNumber(report?.previousPeriodTotalCost);
  const priorPhone = intOrZero(report?.previousPeriodPhoneCalls);
  const priorConnected = intOrZero(report?.previousPeriodConnectedPhoneCalls);
  const priorMissed = Math.max(0, priorPhone - priorConnected);
  const priorCpl = priorCharged > 0 ? priorCost / priorCharged : 0;

  return {
    customerId,
    businessName: report?.businessName ?? null,
    currencyCode:
      report?.currencyCode ??
      (typeof report?.currentPeriodTotalCost === "object" &&
      report?.currentPeriodTotalCost !== null
        ? report.currentPeriodTotalCost.currencyCode
        : undefined) ??
      "USD",
    chargedLeads,
    totalCost,
    phoneCalls,
    connectedCalls,
    missedCalls,
    costPerLead,
    smsMessages: smsCount,
    totalReviews: report?.totalReview ?? 0,
    averageRating: report?.averageFiveStarRating ?? 0,
    prior: {
      chargedLeads: priorCharged,
      totalCost: priorCost,
      phoneCalls: priorPhone,
      connectedCalls: priorConnected,
      missedCalls: priorMissed,
      costPerLead: priorCpl,
      // SMS prior period isn't returned by the API; leave 0 (Messages tile
      // simply doesn't show a delta arrow).
      smsMessages: 0,
    },
  };
}

function aggregate(accounts: LsaPerAccountReport[]): LsaKpis {
  if (accounts.length === 0) return emptyKpis();
  const currencyCode =
    accounts.find((a) => a.currencyCode)?.currencyCode ?? "USD";

  const totals = accounts.reduce(
    (acc, a) => {
      acc.chargedLeads += a.chargedLeads;
      acc.totalCost += a.totalCost;
      acc.phoneCalls += a.phoneCalls;
      acc.connectedCalls += a.connectedCalls;
      acc.missedCalls += a.missedCalls;
      acc.smsMessages += a.smsMessages;
      acc.totalReviews += a.totalReviews;
      // weighted-avg numerator/denominator
      acc.ratingWeighted += a.averageRating * a.totalReviews;
      acc.ratingDenominator += a.totalReviews;

      acc.prior.chargedLeads += a.prior.chargedLeads;
      acc.prior.totalCost += a.prior.totalCost;
      acc.prior.phoneCalls += a.prior.phoneCalls;
      acc.prior.connectedCalls += a.prior.connectedCalls;
      acc.prior.missedCalls += a.prior.missedCalls;
      acc.prior.smsMessages += a.prior.smsMessages;
      return acc;
    },
    {
      chargedLeads: 0,
      totalCost: 0,
      phoneCalls: 0,
      connectedCalls: 0,
      missedCalls: 0,
      smsMessages: 0,
      totalReviews: 0,
      ratingWeighted: 0,
      ratingDenominator: 0,
      prior: {
        chargedLeads: 0,
        totalCost: 0,
        phoneCalls: 0,
        connectedCalls: 0,
        missedCalls: 0,
        smsMessages: 0,
      },
    }
  );

  const costPerLead =
    totals.chargedLeads > 0 ? totals.totalCost / totals.chargedLeads : 0;
  const priorCpl =
    totals.prior.chargedLeads > 0
      ? totals.prior.totalCost / totals.prior.chargedLeads
      : 0;
  const averageRating =
    totals.ratingDenominator > 0
      ? totals.ratingWeighted / totals.ratingDenominator
      : 0;

  return {
    currencyCode,
    chargedLeads: totals.chargedLeads,
    totalCost: totals.totalCost,
    phoneCalls: totals.phoneCalls,
    connectedCalls: totals.connectedCalls,
    missedCalls: totals.missedCalls,
    costPerLead,
    smsMessages: totals.smsMessages,
    totalReviews: totals.totalReviews,
    averageRating,
    prior: {
      chargedLeads: totals.prior.chargedLeads,
      totalCost: totals.prior.totalCost,
      phoneCalls: totals.prior.phoneCalls,
      connectedCalls: totals.prior.connectedCalls,
      missedCalls: totals.prior.missedCalls,
      costPerLead: priorCpl,
      smsMessages: totals.prior.smsMessages,
    },
  };
}

/**
 * Magnet-DB sub-sections for the LSA card (daily leads, breakdowns,
 * recent messages, summary) — re-fetched whenever the user changes the
 * date range in the panel. Returns the same shape the section UI
 * consumes, minus `priorSummary` / `dailyPrior` / `customerIds`
 * (those are SSR-only fields).
 */
export type LsaSubsectionsResult = Omit<
  LsaSection,
  "customerIds" | "priorSummary" | "dailyPrior"
>;

export async function getLsaSubsections(input: {
  customerIds: string[];
  startDate: string; // YYYY-MM-DD inclusive
  endDate: string; // YYYY-MM-DD inclusive
}): Promise<LsaSubsectionsResult> {
  await requireAdminOrManager();

  if (!ISO_DATE.test(input.startDate) || !ISO_DATE.test(input.endDate)) {
    throw new Error("startDate / endDate must be YYYY-MM-DD");
  }
  if (input.endDate < input.startDate) {
    throw new Error("endDate must be on or after startDate");
  }

  // Magnet DB queries use timestamp half-open intervals [start, end). To
  // include the user's selected end date in the results, bump end by 1 day.
  const endPlusOne = isoPlusOneDay(input.endDate);

  return fetchLsaSubsectionsForRange(
    input.customerIds.filter((id) => id && id.trim().length > 0),
    input.startDate,
    endPlusOne
  );
}

function isoPlusOneDay(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

export async function getLsaKpis(input: {
  customerIds: string[];
  startDate: string; // YYYY-MM-DD inclusive
  endDate: string; // YYYY-MM-DD inclusive
  mode: "all" | string; // "all" or a specific customer ID
  bypassCache?: boolean;
}): Promise<LsaKpisResult> {
  await requireAdminOrManager();

  if (!isLsaConfigured()) {
    return { configured: false, reason: "env-vars-missing" };
  }

  if (!ISO_DATE.test(input.startDate) || !ISO_DATE.test(input.endDate)) {
    throw new Error("startDate / endDate must be YYYY-MM-DD");
  }
  if (input.endDate < input.startDate) {
    throw new Error("endDate must be on or after startDate");
  }

  const ids = input.customerIds.filter((id) => id && id.trim().length > 0);
  const targetIds =
    input.mode === "all" ? ids : ids.filter((id) => id === input.mode);

  const settled = await Promise.allSettled(
    targetIds.map((id) =>
      loadAccount(id, input.startDate, input.endDate, !!input.bypassCache)
    )
  );

  const perAccount: LsaPerAccountReport[] = [];
  const errors: LsaAccountError[] = [];
  settled.forEach((r, i) => {
    if (r.status === "fulfilled") {
      perAccount.push(r.value);
    } else {
      const id = targetIds[i];
      const message =
        r.reason instanceof LsaApiError
          ? r.reason.message
          : r.reason instanceof Error
            ? r.reason.message
            : "Unknown error";
      errors.push({ customerId: id, message });
    }
  });

  const kpis = aggregate(perAccount);
  const windowLabel = `${input.startDate} → ${input.endDate}`;

  return {
    configured: true,
    mode: input.mode,
    windowLabel,
    kpis,
    perAccount,
    errors,
  };
}
