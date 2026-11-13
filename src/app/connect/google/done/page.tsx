// Public: where a sign-in link lands after Google.
import type { Metadata } from "next";
import { ConnectShell, type ConnectTone } from "../ConnectShell";

export const metadata: Metadata = { title: "Google account", robots: { index: false, follow: false } };

const RESULT: Record<string, { tone: ConnectTone; title: string; body: string }> = {
  connected: {
    tone: "done",
    title: "You're connected",
    body: "Thanks. Your Google account is linked, and you can close this tab.",
  },
  already: {
    tone: "done",
    title: "Already connected",
    body: "This Google login was already connected, so nothing changed. You can close this tab.",
  },
  expired: {
    tone: "problem",
    title: "This link no longer works",
    body: "It has expired, been used already, or been replaced by a newer one. Ask your contact for a new link.",
  },
  error: {
    tone: "problem",
    title: "Sign-in didn't finish",
    body: "Nothing was saved. Open the link again and try once more, or ask your contact for a new one.",
  },
};

export default async function ConnectGoogleDonePage({ searchParams }: { searchParams: Promise<{ r?: string }> }) {
  const { r } = await searchParams;
  const result = RESULT[r ?? ""] ?? RESULT.error;
  return (
    <ConnectShell tone={result.tone} title={result.title}>
      <p>{result.body}</p>
    </ConnectShell>
  );
}
