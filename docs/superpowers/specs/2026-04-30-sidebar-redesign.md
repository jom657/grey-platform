# Sidebar Redesign — Unified Grouped Navigation

**Date:** 2026-04-30  
**Status:** Approved

---

## Goal

Consolidate all navigation (PM tools, AI/Agents, Admin panel) into a single unified sidebar with clearly grouped sections. Remove the separate `AdminSidebar` and `AgentsNav` components in favour of the main sidebar handling all navigation.

---

## Visual Design Reference

Matches the reference image provided: dark background sidebar with small-caps section labels, pill-style active state, chevron indicators on expandable sections, badge counts, and a clean icon-only collapsed mode.

**Key visual details:**
- Section labels: `text-[10px] font-semibold uppercase tracking-widest text-muted-foreground/60`
- Active item: `bg-primary/10 text-primary rounded-md` pill
- Expandable parent: row with icon + label + `ChevronDown` (rotates when collapsed)
- Sub-items: indented (`pl-8`), same pill active state
- Dividers between groups: `h-px bg-border/50`
- Collapsed mode: `w-16`, icons centred, tooltips on hover

---

## Sidebar Structure

```
PROJECT MANAGEMENT                 (all roles)
  Dashboard      /dashboard
  My Tasks       /my-tasks
  Projects       /projects
  Templates      /templates        (admin/manager only)

AI                                 (admin/manager + NEXT_PUBLIC_AGENTS_ENABLED=true)
  ▾ Agents                         (collapsible, default open)
      Clients        /agents
      Skills         /agents/skills
      Tasks          /agents/tasks
      API Keys       /agents/settings/api-keys
      Documentation  /agents/help

SETTINGS                           (admin only, collapsible, default open)
  Users          /admin/users
  Departments    /admin/departments
  System         /admin/settings
  WhatsApp       /admin/whatsapp
  API Keys       /admin/api-keys
  API Docs       /admin/api-docs
```

**Removed:** Recent Projects section (removed entirely).

---

## Collapsed Mode (icon-only, w-16)

| Section | Collapsed representation |
|---|---|
| PM items | Each item shows its own icon + tooltip |
| AI group | Single **Bot** icon → navigates to `/agents`; highlighted if any `/agents/*` route is active |
| Settings group | Single **Settings** gear icon → navigates to `/admin/users`; highlighted if any `/admin/*` route is active |

---

## Expand/Collapse Behaviour

- Both AI and Settings sections are **collapsible** via clicking the section header (label + chevron).
- **Default state:** both open.
- **Auto-expand:** if `pathname.startsWith("/agents")` → AI section opens on mount; if `pathname.startsWith("/admin")` → Settings section opens on mount.
- Collapsed state is **not persisted** (resets to default open on page reload).
- The sidebar itself (icon-only toggle) persists in `sessionStorage` under key `"sidebar-collapsed"` (unchanged).

---

## Files Changed

### Modified
| File | Change |
|---|---|
| `src/components/shared/sidebar.tsx` | Full rewrite — grouped sections, collapsible AI + Settings, new collapsed-mode group icons |

### Simplified (remove their own nav elements)
| File | Change |
|---|---|
| `src/app/(dashboard)/admin/layout.tsx` | Remove `AdminSidebar` import and component; render `children` directly inside a `<main>` wrapper |
| `src/app/(dashboard)/agents/layout.tsx` | Remove `AgentsNav` component from the layout JSX; keep auth/role/feature-flag guards |

### Untouched
- `src/components/admin/admin-sidebar.tsx` — kept but no longer used (safe to delete later)
- `src/components/agents/AgentsNav.tsx` — kept but no longer used (safe to delete later)
- `src/app/(dashboard)/layout.tsx` — no changes needed; already passes `userRole` to `Sidebar`

---

## Component Architecture

```
Sidebar (client component)
├── TooltipProvider (desktop only)
├── Sheet (mobile drawer)
│   └── NavContent (mobile=true)
└── Desktop sidebar div
    └── NavContent (mobile=false)

NavContent (inline render function, not a separate component)
├── Section: PROJECT MANAGEMENT
│   └── NavItem × 3-4
├── Divider
├── Section: AI  (conditional)
│   └── CollapsibleAgents
│       ├── AgentsParentButton (toggle)
│       └── AgentChildren (NavItem × 5, indented)
├── Divider
└── Section: SETTINGS  (conditional)
    ├── SectionHeader (toggle button)
    └── NavItem × 6
```

`NavItem` is a small internal helper (not exported) that handles both collapsed (icon + tooltip) and expanded (icon + label) states.

---

## Role Gates

| Section | Condition |
|---|---|
| Templates | `userRole === "ADMIN" \|\| userRole === "MANAGER"` |
| AI group | Same as above **AND** `process.env.NEXT_PUBLIC_AGENTS_ENABLED === "true"` |
| Settings group | `userRole === "ADMIN"` only |

---

## Out of Scope

- Deleting unused `AdminSidebar` and `AgentsNav` files (cleanup PR later)
- Adding notification badge counts to sidebar items
- Persistent expand/collapse state for AI/Settings sections
