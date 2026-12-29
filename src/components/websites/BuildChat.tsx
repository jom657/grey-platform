"use client";

// One website build: the chat with the website agent beside its stage, staging site and files. The page
// scrolls in the app's own <main> and the composer stays at the bottom of it.
import { useState, type KeyboardEvent } from "react";
import Link from "next/link";
import { ArrowLeft, Globe, Loader2, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { BuildView } from "@/lib/websites/read";
import { BuildMessage } from "./BuildMessage";
import { BuildPanel } from "./BuildPanel";
import { useKeepAtEnd } from "./use-keep-at-end";
import { useWebsiteBuild } from "./use-website-build";

const MAX_TEXT = 8_000;

export function BuildChat({ initial }: { initial: BuildView }) {
  const { view, live, lost, running, sending, stopping, send, stop } = useWebsiteBuild(initial);
  const { list, end, composer, panel, toEnd } = useKeepAtEnd();
  const [draft, setDraft] = useState("");
  const off = running || sending;
  // A sent message whose build hasn't been read again yet.
  const waiting = live !== null && !view.messages.some((m) => m.id === live.messageId);

  async function submit() {
    const text = draft.trim();
    if (!text || off) return;
    toEnd();
    if (await send(text)) setDraft("");
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submit();
    }
  }

  return (
    <div className="mx-auto flex min-h-full max-w-[1200px] flex-col px-4 pt-4 sm:px-6 sm:pt-6 lg:px-8 lg:pt-8">
      <Link
        href="/websites"
        className="inline-flex min-h-10 items-center gap-1.5 self-start rounded-md text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden /> All websites
      </Link>
      <h1 className="mt-1 break-words text-2xl font-semibold text-foreground">{view.clientName}</h1>
      <p className="mt-1 break-words text-sm text-muted-foreground">
        {view.agencyName} · {view.title}
      </p>

      <div className="mt-5 grid flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[auto_1fr] gap-4 lg:grid-cols-[minmax(0,1fr)_300px] lg:grid-rows-[1fr] lg:gap-6">
        <BuildPanel ref={panel} stage={view.stage} stagingUrl={view.stagingUrl} files={view.files} />

        <section aria-label="Chat with the website agent" className="flex min-w-0 flex-col">
          <div className="flex-1 pb-4">
            <div ref={list} className="space-y-5">
              {view.messages.length === 0 && !waiting && (
                <div className="flex flex-col items-center gap-2 py-16 text-center">
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary ring-1 ring-inset ring-primary/20">
                    <Globe className="h-5 w-5" aria-hidden />
                  </span>
                  <p className="text-sm font-semibold text-foreground">Tell the website agent what to build</p>
                  <p className="max-w-sm text-xs text-muted-foreground">
                    It reads this client&apos;s Brain first, asks what is missing and shows you designs before it builds.
                  </p>
                </div>
              )}
              {view.messages.map((m) => (
                <BuildMessage key={m.id} m={m} live={live?.messageId === m.id ? live : null} stopping={stopping} onStop={() => void stop()} />
              ))}
              {waiting && (
                <p className="flex items-center gap-2 px-1 text-xs text-muted-foreground">
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden /> Sent. Waiting for the website agent…
                </p>
              )}
            </div>
            <div ref={end} aria-hidden />
          </div>

          <div ref={composer} className="sticky bottom-0 z-10 -mx-4 border-t border-border bg-background/95 px-4 py-3 backdrop-blur sm:mx-0 sm:px-0">
            {lost ? (
              <p role="alert" className="text-sm text-muted-foreground">
                This build isn&apos;t available any more.
              </p>
            ) : (
              <div className="flex items-end gap-2">
                <Textarea
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={onKeyDown}
                  disabled={off}
                  maxLength={MAX_TEXT}
                  rows={2}
                  placeholder="Message the website agent…"
                  aria-label="Message the website agent"
                  className="max-h-48 min-h-[44px] resize-none"
                />
                <Button type="button" className="h-11 sm:h-9" onClick={() => void submit()} disabled={off || !draft.trim()} aria-label="Send">
                  {sending ? <Loader2 className="animate-spin" /> : <Send />}
                </Button>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
