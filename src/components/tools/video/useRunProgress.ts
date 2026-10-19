"use client";

import { useEffect, useState } from "react";
import { condenseFrame } from "@/lib/video-editor/progress";

type Progress = { runId: string; line: string | null; log: string[] };

/** Live status of a running video editor turn: the latest human line + a short raw log. */
export function useRunProgress(runId: string | null): { line: string | null; log: string[] } {
  const [state, setState] = useState<Progress | null>(null);

  useEffect(() => {
    if (!runId) return;
    const es = new EventSource(`/api/video/runs/${runId}/events`);
    es.onmessage = (e) => {
      try {
        const l = condenseFrame(JSON.parse(e.data) as object);
        if (!l) return;
        setState((prev) => {
          const log = prev?.runId === runId ? prev.log : [];
          return { runId, line: l, log: log[log.length - 1] === l ? log : [...log.slice(-49), l] };
        });
      } catch {
        /* ignore */
      }
    };
    return () => es.close();
  }, [runId]);

  // State from a previous run never leaks into the current one.
  return state && state.runId === runId ? { line: state.line, log: state.log } : { line: null, log: [] };
}
