"use client";

import Link from "next/link";
import { ArrowLeft, Check, ChevronsUpDown } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

// The top of a sub-project's board, shared by the team (/projects/[id]/[sub]) and the portal
// (/portal/projects/[clientId]?sp=): a way back to the project's sub-project overview, and the
// sub-project's name as a switcher to jump to another board.

export function BoardBackLink({ href, label }: { href: string; label: string }) {
  return (
    <Link
      href={href}
      className="-ml-2 inline-flex min-h-[44px] max-w-full items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary/60"
    >
      <ArrowLeft className="h-4 w-4 shrink-0" />
      <span className="truncate">{label}</span>
    </Link>
  );
}

export function SubprojectSwitcher({
  items,
  selectedId,
  overviewHref,
}: {
  items: { id: string; name: string; href: string }[];
  selectedId: string;
  overviewHref: string;
}) {
  const current = items.find((i) => i.id === selectedId);
  const title = "min-w-0 text-xl font-bold tracking-tight text-foreground md:text-2xl";
  if (items.length < 2) return <h1 className={`${title} truncate`}>{current?.name}</h1>;
  return (
    <DropdownMenu>
      <h1 className={title}>
        <DropdownMenuTrigger
          title="Switch sub-project"
          className="-ml-2 inline-flex min-h-[44px] max-w-full items-center gap-2 rounded-xl px-2 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-primary/60"
        >
          <span className="min-w-0 truncate">{current?.name}</span>
          <ChevronsUpDown aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
          <span className="sr-only">, switch sub-project</span>
        </DropdownMenuTrigger>
      </h1>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Sub-projects</DropdownMenuLabel>
        {items.map((t) => (
          <DropdownMenuItem key={t.id} asChild className="min-h-[40px]">
            <Link href={t.href} aria-current={t.id === selectedId ? "page" : undefined}>
              <span className="min-w-0 flex-1 truncate">{t.name}</span>
              {t.id === selectedId && <Check className="h-4 w-4 text-primary" />}
            </Link>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild className="min-h-[40px]">
          <Link href={overviewHref}>All sub-projects</Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
