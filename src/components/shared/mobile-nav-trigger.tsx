"use client";

// Phone-only top bar (below md): the menu button and the brand name.
// It takes its own row above <main>, so it never covers a page's header
// (the old floating button sat over back links and titles).
//
// The button dispatches the `toggle-mobile-sidebar` event; the Sidebar
// component listens for it and opens the drawer.

import { Menu } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePlatformBrand } from "@/components/shared/brand-context";
import { BrandLogo } from "@/components/shared/brand-logo";

export function MobileNavTrigger() {
  const brand = usePlatformBrand();
  return (
    <div className="flex h-14 shrink-0 items-center gap-2 border-b border-sidebar-border bg-sidebar px-2 sidebar-panel md:hidden">
      <Button
        variant="ghost"
        size="icon"
        className="h-[44px] w-[44px] rounded-xl"
        onClick={() => window.dispatchEvent(new Event("toggle-mobile-sidebar"))}
        aria-label="Open navigation"
      >
        <Menu className="h-5 w-5" />
      </Button>
      {brand.lockup ? (
        <BrandLogo size="sm" onDark />
      ) : (
        <span className="truncate text-[15px] font-semibold text-sidebar-foreground">{brand.name}</span>
      )}
    </div>
  );
}
