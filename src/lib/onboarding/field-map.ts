// Pure helper for the external forms-write path: map a flat { fieldKey: value }
// object (how an import file / agent supplies answers) onto the resolved
// onboarding steps, so the writer knows which step each field belongs to.
// No DB / server deps — kept dependency-free so it stays trivially unit-testable.

import type { StepDef } from "@/lib/onboarding/catalog";

export interface PartitionedFields {
  /** stepKey → { fieldKey: value } for every field that resolved to a step. */
  byStep: Record<string, Record<string, unknown>>;
  /** Incoming field keys that match no field in any resolved step. */
  unknown: string[];
}

/**
 * Partition a flat field→value map by the step that owns each field. A field
 * key is attributed to the FIRST resolved step that defines it (steps are
 * already de-duplicated by resolveSteps, so a shared section appears once).
 * Unknown keys are collected separately so the caller can reject the batch.
 */
export function partitionFieldsByStep(
  steps: StepDef[],
  fieldValues: Record<string, unknown>,
): PartitionedFields {
  const fieldToStep = new Map<string, string>();
  for (const step of steps) {
    for (const f of step.fields) {
      if (!fieldToStep.has(f.key)) fieldToStep.set(f.key, step.key);
    }
  }

  const byStep: Record<string, Record<string, unknown>> = {};
  const unknown: string[] = [];
  for (const [key, value] of Object.entries(fieldValues)) {
    const stepKey = fieldToStep.get(key);
    if (!stepKey) {
      unknown.push(key);
      continue;
    }
    (byStep[stepKey] ??= {})[key] = value;
  }
  return { byStep, unknown };
}
