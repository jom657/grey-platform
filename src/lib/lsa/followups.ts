export type FollowupStep = { delayMinutes: number; template: string };

export function parseFollowups(raw: unknown): FollowupStep[] {
  if (!Array.isArray(raw)) return [];
  const out: FollowupStep[] = [];
  for (const item of raw) {
    if (
      item &&
      typeof item === "object" &&
      typeof (item as FollowupStep).delayMinutes === "number" &&
      Number.isFinite((item as FollowupStep).delayMinutes) &&
      typeof (item as FollowupStep).template === "string" &&
      (item as FollowupStep).template.length > 0
    ) {
      out.push({
        delayMinutes: (item as FollowupStep).delayMinutes,
        template: (item as FollowupStep).template,
      });
    }
  }
  return out;
}

function addMinutes(from: Date, minutes: number): Date {
  return new Date(from.getTime() + minutes * 60_000);
}

export function initialFollowupState(
  steps: FollowupStep[],
  from: Date
): { nextFollowupAt: Date | null; followupIndex: number; sequenceComplete: boolean } {
  if (steps.length === 0) {
    return { nextFollowupAt: null, followupIndex: 0, sequenceComplete: true };
  }
  return {
    nextFollowupAt: addMinutes(from, steps[0].delayMinutes),
    followupIndex: 0,
    sequenceComplete: false,
  };
}

export function advanceFollowup(
  steps: FollowupStep[],
  currentIndex: number,
  from: Date
): {
  templateToSend: string;
  followupIndex: number;
  nextFollowupAt: Date | null;
  sequenceComplete: boolean;
} {
  const templateToSend = steps[currentIndex]?.template ?? "";
  const nextIndex = currentIndex + 1;
  if (nextIndex >= steps.length) {
    return { templateToSend, followupIndex: nextIndex, nextFollowupAt: null, sequenceComplete: true };
  }
  return {
    templateToSend,
    followupIndex: nextIndex,
    nextFollowupAt: addMinutes(from, steps[nextIndex].delayMinutes),
    sequenceComplete: false,
  };
}
