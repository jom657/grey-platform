import type { PostContentProvider } from "./types";
import { profileAnglesProvider } from "./profile-angles";
import { topicCalendarProvider } from "./topic-calendar";
import { signalDrivenProvider } from "./signal-driven";
import { kbGroundedProvider } from "./kb-grounded";

const PROVIDERS: Record<string, PostContentProvider> = {
  PROFILE_ANGLES: profileAnglesProvider,
  TOPIC_CALENDAR: topicCalendarProvider,
  SIGNAL_DRIVEN: signalDrivenProvider,
  KB_GROUNDED: kbGroundedProvider,
};

/** Resolve a client's configured strategy to its provider (defaults to profile-angles). */
export function getPostProvider(strategy: string): PostContentProvider {
  return PROVIDERS[strategy] ?? profileAnglesProvider;
}

export type { PostContentProvider, PostContext, DraftedPost } from "./types";
