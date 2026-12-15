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
    if (field.type === "select" && (typeof v !== "string" || !(field.options ?? []).includes(v))) {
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
