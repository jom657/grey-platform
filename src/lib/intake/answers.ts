import type { BasicForm } from "./basic-form";

// Checks a visitor's answers against the form they were shown (public intake).
// Only keys on the form survive, so a hidden field posted anyway is dropped.

export const MAX_ANSWER_CHARS = 5_000;
export const MAX_TOTAL_CHARS = 40_000;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type CheckAnswersResult =
  | { ok: true; answers: Record<string, unknown> }
  | { ok: false; fieldErrors: Record<string, string> };

export function checkAnswers(form: BasicForm, raw: Record<string, unknown>): CheckAnswersResult {
  const answers: Record<string, unknown> = {};
  const fieldErrors: Record<string, string> = {};

  for (const field of form.fields) {
    let v = raw[field.key];
    if (typeof v === "string") v = v.trim();
    const empty = v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);
    if (empty) {
      if (field.required) fieldErrors[field.key] = "Required";
      continue;
    }
    if (JSON.stringify(v).length > MAX_ANSWER_CHARS) {
      fieldErrors[field.key] = "Too long";
      continue;
    }
    // Every type but yes/no and pick-several is a single piece of text.
    if (field.type === "multiselect") {
      if (!Array.isArray(v) || !v.every((x) => typeof x === "string")) {
        fieldErrors[field.key] = "Pick from the list";
        continue;
      }
    } else if (field.type !== "boolean" && typeof v !== "string") {
      fieldErrors[field.key] = "Enter text";
      continue;
    }
    if (field.type === "select" && !(field.options ?? []).includes(v as string)) {
      fieldErrors[field.key] = "Pick one of the options";
      continue;
    }
    if (field.type === "boolean" && typeof v !== "boolean") {
      fieldErrors[field.key] = "Pick yes or no";
      continue;
    }
    if (field.key === "businessEmail" && (typeof v !== "string" || !EMAIL.test(v))) {
      fieldErrors[field.key] = "Enter a valid email";
      continue;
    }
    answers[field.key] = v;
  }

  if (JSON.stringify(answers).length > MAX_TOTAL_CHARS) fieldErrors._form = "Too long";
  if (Object.keys(fieldErrors).length > 0) return { ok: false, fieldErrors };
  return { ok: true, answers };
}

/** id + label of the form's custom questions, stored on the submission. */
export function questionSnapshot(form: BasicForm): { id: string; label: string }[] {
  return form.fields.filter((f) => f.custom).map((f) => ({ id: f.key, label: f.label }));
}

// ─── Approval: answers → client fields + Brain ──────────────────────────────

/** The Brain's custom section that holds every answer not mapped to a client field. */
export const START_FORM_SECTION = "Start form answers";

/** Answer key → ClientAccount field. businessDescription goes to the Brain snapshot instead. */
export const CLIENT_FIELD_MAP = {
  companyName: "businessName",
  clientName: "contactName",
  businessEmail: "contactEmail",
  businessPhone: "phone",
  website: "website",
  businessAddress: "address",
  serviceArea: "serviceArea",
} as const;

export type ApprovedClientFields = {
  businessName: string;
  contactName?: string;
  contactEmail?: string;
  phone?: string;
  website?: string;
  address?: string;
  serviceArea?: string;
};

/** One answer as text: arrays joined with ", ", booleans "Yes" / "No". */
export function renderAnswer(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (Array.isArray(v)) return v.map(renderAnswer).filter(Boolean).join(", ");
  if (typeof v === "object") return JSON.stringify(v);
  return String(v).trim();
}

/**
 * The answer keys in form order. Stored answers are jsonb, which does not keep
 * key order, so display and Brain lines follow `order` (see `answerOrder` in
 * submissions.ts); keys not in it come last, alphabetically.
 */
export function orderedAnswerKeys(answers: Record<string, unknown>, order: string[]): string[] {
  const rank = new Map<string, number>();
  order.forEach((k, i) => {
    if (!rank.has(k)) rank.set(k, i);
  });
  return Object.keys(answers).sort((a, b) => {
    const ra = rank.get(a);
    const rb = rank.get(b);
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return a < b ? -1 : a > b ? 1 : 0;
  });
}

export function splitApprovedAnswers(
  answers: Record<string, unknown>,
  labels: Record<string, string>,
  order: string[] = []
): { client: ApprovedClientFields; snapshot: string | null; lines: string[] } {
  const client: ApprovedClientFields = { businessName: "" };
  let snapshot: string | null = null;
  const lines: string[] = [];

  for (const key of orderedAnswerKeys(answers, order)) {
    const raw = answers[key];
    const value = renderAnswer(raw);
    if (!value) continue;
    const field = (CLIENT_FIELD_MAP as Record<string, keyof ApprovedClientFields>)[key];
    if (field) client[field] = value;
    else if (key === "businessDescription") snapshot = value;
    else lines.push(`${labels[key] || key}: ${value}`);
  }
  return { client, snapshot, lines };
}
