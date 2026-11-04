"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Search, FileText, ListChecks } from "lucide-react";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";

export type ContentTab = "tracker" | "keywords" | "posts";

/** Lets a child (e.g. the Needs-you strip) switch the Tools → Content tab. */
export const CONTENT_TAB_EVENT = "content:tab";

export function ContentTabs({
  initialTab,
  tracker,
  keywords,
  posts,
  pendingKeywords,
}: {
  initialTab: ContentTab;
  tracker: ReactNode;
  keywords: ReactNode;
  posts: ReactNode;
  pendingKeywords: number;
}) {
  const [tab, setTab] = useState<ContentTab>(initialTab);
  const change = (v: string) => {
    setTab(v as ContentTab);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", v);
    window.history.replaceState(null, "", url);
  };
  useEffect(() => {
    const on = (e: Event) => change((e as CustomEvent<ContentTab>).detail);
    window.addEventListener(CONTENT_TAB_EVENT, on);
    return () => window.removeEventListener(CONTENT_TAB_EVENT, on);
  }, []);
  return (
    <Tabs
      value={tab}
      onValueChange={change}
      className="space-y-4"
    >
      <TabsList>
        <TabsTrigger value="tracker" className="gap-1.5">
          <ListChecks className="h-3.5 w-3.5" /> Tracker
        </TabsTrigger>
        <TabsTrigger value="keywords" className="gap-1.5">
          <Search className="h-3.5 w-3.5" /> Keywords
          {pendingKeywords > 0 && (
            <span className="rounded-full bg-amber-500/15 px-1.5 text-[10.5px] font-semibold tabular-nums text-amber-700 ring-1 ring-inset ring-amber-500/25 dark:text-amber-300">
              {pendingKeywords}
            </span>
          )}
        </TabsTrigger>
        <TabsTrigger value="posts" className="gap-1.5">
          <FileText className="h-3.5 w-3.5" /> Blog posts
        </TabsTrigger>
      </TabsList>
      <TabsContent value="tracker">{tracker}</TabsContent>
      <TabsContent value="keywords">{keywords}</TabsContent>
      <TabsContent value="posts">{posts}</TabsContent>
    </Tabs>
  );
}
