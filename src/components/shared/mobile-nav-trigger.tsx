"use client";

// Floating hamburger button — replaces the mobile-only trigger that
// used to live in the navbar. Visible below the md breakpoint only;
// hidden on desktop where the sidebar is permanently mounted.
//
// Clicking dispatches the same `toggle-mobile-sidebar` event the old
// navbar fired; the Sidebar component listens for it and opens the
// drawer.

import { Menu } from "lucide-react";
import { Button } from "@/components/ui/button";

export function MobileNavTrigger() {
  return (
    <div
      // Position is fixed at the top-left so it floats over the main
      // canvas without taking layout space. Touch-target stays at the
      // recommended 44px even though the icon is smaller.
      className="md:hidden fixed top-3 left-3 z-40"
    >
      <Button
        variant="ghost"
        size="icon"
        className="h-10 w-10 rounded-xl bg-card/80 backdrop-blur border border-border/60 shadow-sm hover:bg-card"
        onClick={() =>
          window.dispatchEvent(new Event("toggle-mobile-sidebar"))
        }
        aria-label="Open navigation"
      >
        <Menu className="h-5 w-5" />
      </Button>
    </div>
  );
}
