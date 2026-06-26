import { create } from "zustand";

interface ClientTourStore {
  running: boolean;
  stepIndex: number;
  primaryProjectId: string | null;
  /** Visited-step history so Back undoes the last *forward* move (skip, enter,
   *  next, nav-click) rather than walking the raw index — otherwise Back after
   *  a "Skip section" would re-enter the skipped section's last child. */
  history: number[];
  start: () => void;
  stop: () => void;
  /** User-initiated forward move: records the current step before moving. */
  goTo: (i: number) => void;
  /** Programmatic move (auto-skip of an absent target): no history entry. */
  setStep: (i: number) => void;
  /** Undo the last forward move. */
  back: () => void;
  setPrimaryProject: (id: string | null) => void;
}

/** Run-state for the client guided tour. Lives outside React so the sidebar
 *  Help button and the home "Take a tour" badge can both start() it without
 *  prop-drilling, and so the route-aware renderer can read/advance it. */
export const useClientTour = create<ClientTourStore>((set) => ({
  running: false,
  stepIndex: 0,
  primaryProjectId: null,
  history: [],
  start: () => set({ running: true, stepIndex: 0, history: [] }),
  stop: () => set({ running: false, stepIndex: 0, history: [] }),
  goTo: (i) =>
    set((s) => ({ stepIndex: i, history: [...s.history, s.stepIndex] })),
  setStep: (i) => set({ stepIndex: i }),
  back: () =>
    set((s) => {
      if (s.history.length === 0) return {};
      const history = [...s.history];
      const prev = history.pop() as number;
      return { stepIndex: prev, history };
    }),
  setPrimaryProject: (id) => set({ primaryProjectId: id }),
}));
