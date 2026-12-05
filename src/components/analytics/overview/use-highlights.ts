"use client";

// One client's Before vs after and Keyword rankings, loaded once per client id. A reply for a
// client that is no longer in view is ignored (pickForClient), and a failure (Forbidden
// included) reads as "no highlights", never an error on the page.
import { useEffect, useState } from "react";
import { getClientHighlights, type ClientHighlights } from "@/actions/analytics";

type State = { forId: string | null; result: ClientHighlights | null };

const NONE: ClientHighlights = { beforeAfter: null, rankings: null };

export function pickForClient(state: State, clientId: string | null): ClientHighlights | null {
  return clientId != null && state.forId === clientId ? state.result : null;
}

export function useHighlights(clientId: string | null): ClientHighlights | null {
  const [state, setState] = useState<State>({ forId: null, result: null });
  useEffect(() => {
    if (clientId == null) return;
    let cancelled = false;
    getClientHighlights(clientId)
      .then((result) => {
        if (!cancelled) setState({ forId: clientId, result });
      })
      .catch(() => {
        if (!cancelled) setState({ forId: clientId, result: NONE });
      });
    return () => {
      cancelled = true;
    };
  }, [clientId]);
  return pickForClient(state, clientId);
}
