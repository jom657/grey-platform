"use client";

import { useState, useRef, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import {
  Pencil,
  Plus,
  Trash2,
  Eye,
  EyeOff,
  ExternalLink,
  Copy,
  Check,
  Loader2,
  Upload,
  FileText,
  X,
  Palette,
  KeyRound,
  ListChecks,
  Link2,
  FileStack,
  StickyNote,
  BookOpen,
} from "lucide-react";
import type { FullOverview } from "@/actions/overview";
import type {
  OverviewCredential,
  OverviewChecklistItem,
  OverviewLink,
  OverviewFile,
} from "@prisma/client";
import {
  updateOverviewFields,
  addCredential,
  deleteCredential,
  addChecklistItem,
  toggleChecklistItem,
  deleteChecklistItem,
  addLink,
  deleteLink,
  deleteOverviewFile,
} from "@/actions/overview";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type OverviewFileWithUploader = OverviewFile & {
  uploadedBy: { name: string | null; email: string };
};

interface ProjectOverviewProps {
  projectId: string;
  initialOverview: FullOverview | null;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function ensureHttps(url: string) {
  if (!url.startsWith("http://") && !url.startsWith("https://")) {
    return `https://${url}`;
  }
  return url;
}

// ---------------------------------------------------------------------------
// Shared sub-components
// ---------------------------------------------------------------------------

function SectionCard({
  icon: Icon,
  title,
  badge,
  action,
  children,
  className,
}: {
  icon: React.ElementType;
  title: string;
  badge?: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("rounded-xl border bg-card shadow-sm overflow-hidden", className)}>
      <div className="flex items-center justify-between px-5 py-3.5 border-b bg-muted/20">
        <div className="flex items-center gap-2.5">
          <div className="h-7 w-7 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
            <Icon className="h-3.5 w-3.5 text-primary" />
          </div>
          <span className="font-semibold text-sm tracking-tight">{title}</span>
          {badge}
        </div>
        {action}
      </div>
      <div className="p-5">{children}</div>
    </div>
  );
}

function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground mb-1.5">
      {children}
    </p>
  );
}

function EmptySlate({
  icon: Icon,
  message,
  hint,
}: {
  icon: React.ElementType;
  message: string;
  hint?: string;
}) {
  return (
    <div className="flex flex-col items-center justify-center py-8 text-center gap-2">
      <div className="h-10 w-10 rounded-full bg-muted flex items-center justify-center">
        <Icon className="h-5 w-5 text-muted-foreground/60" />
      </div>
      <p className="text-sm font-medium text-muted-foreground">{message}</p>
      {hint && <p className="text-xs text-muted-foreground/70">{hint}</p>}
    </div>
  );
}

function SaveCancelRow({
  onSave,
  onCancel,
  isPending,
}: {
  onSave: () => void;
  onCancel: () => void;
  isPending: boolean;
}) {
  return (
    <div className="flex gap-2 pt-1">
      <Button size="sm" onClick={onSave} disabled={isPending}>
        {isPending ? (
          <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
        ) : (
          <Check className="h-3.5 w-3.5 mr-1.5" />
        )}
        Save
      </Button>
      <Button size="sm" variant="ghost" onClick={onCancel} disabled={isPending}>
        Cancel
      </Button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Brand section
// ---------------------------------------------------------------------------

function BrandSection({
  projectId,
  brandColors,
  brandFonts,
  brandNotes,
  onChange,
}: {
  projectId: string;
  brandColors: string[];
  brandFonts: string;
  brandNotes: string;
  onChange: (patch: { brandColors?: string[]; brandFonts?: string; brandNotes?: string }) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [colors, setColors] = useState(brandColors);
  const [fonts, setFonts] = useState(brandFonts);
  const [notes, setNotes] = useState(brandNotes);
  const [isPending, startTransition] = useTransition();

  const handleSave = () => {
    startTransition(async () => {
      await updateOverviewFields(projectId, {
        brandColors: JSON.stringify(colors),
        brandFonts: fonts,
        brandNotes: notes,
      });
      onChange({ brandColors: colors, brandFonts: fonts, brandNotes: notes });
      setEditing(false);
    });
  };

  const handleCancel = () => {
    setColors(brandColors);
    setFonts(brandFonts);
    setNotes(brandNotes);
    setEditing(false);
  };

  const addColor = () => setColors((c) => [...c, "#6366f1"]);
  const removeColor = (i: number) => setColors((c) => c.filter((_, idx) => idx !== i));
  const updateColor = (i: number, v: string) =>
    setColors((c) => c.map((col, idx) => (idx === i ? v : col)));

  const isEmpty = brandColors.length === 0 && !brandFonts && !brandNotes;

  return (
    <SectionCard
      icon={Palette}
      title="Brand Guidelines"
      action={
        !editing ? (
          <Button variant="ghost" size="sm" className="h-8 text-xs" onClick={() => setEditing(true)}>
            <Pencil className="h-3 w-3 mr-1.5" />
            Edit
          </Button>
        ) : null
      }
    >
      {editing ? (
        <div className="space-y-4">
          <div className="space-y-2">
            <FieldLabel>Brand Colors</FieldLabel>
            <div className="flex flex-wrap gap-2 items-center">
              {colors.map((color, i) => (
                <div key={i} className="relative group flex flex-col items-center gap-1">
                  <div className="relative">
                    <input
                      type="color"
                      value={color}
                      onChange={(e) => updateColor(i, e.target.value)}
                      className="w-10 h-10 rounded-lg cursor-pointer border border-border p-0.5 bg-transparent"
                    />
                    <button
                      onClick={() => removeColor(i)}
                      className="absolute -top-1.5 -right-1.5 hidden group-hover:flex h-4 w-4 rounded-full bg-destructive text-white items-center justify-center shadow-sm"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </div>
                  <span className="text-[9px] font-mono text-muted-foreground uppercase">{color}</span>
                </div>
              ))}
              <Button variant="outline" size="sm" onClick={addColor} className="h-10 text-xs">
                <Plus className="h-3.5 w-3.5 mr-1" />
                Add color
              </Button>
            </div>
          </div>
          <div className="space-y-1.5">
            <FieldLabel>Fonts</FieldLabel>
            <Input
              value={fonts}
              onChange={(e) => setFonts(e.target.value)}
              placeholder="e.g. Montserrat, Open Sans"
            />
          </div>
          <div className="space-y-1.5">
            <FieldLabel>Notes</FieldLabel>
            <Textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Brand voice, style guidelines..."
              rows={3}
            />
          </div>
          <SaveCancelRow onSave={handleSave} onCancel={handleCancel} isPending={isPending} />
        </div>
      ) : isEmpty ? (
        <EmptySlate
          icon={Palette}
          message="No brand guidelines yet"
          hint="Add colors, fonts, and style notes to keep the brand consistent."
        />
      ) : (
        <div className="space-y-5">
          {brandColors.length > 0 && (
            <div>
              <FieldLabel>Colors</FieldLabel>
              <div className="flex flex-wrap gap-4">
                {brandColors.map((color, i) => (
                  <div key={i} className="flex flex-col items-center gap-1.5">
                    <div
                      className="w-12 h-12 rounded-xl shadow-sm ring-1 ring-black/10"
                      style={{ backgroundColor: color }}
                      title={color}
                    />
                    <span className="text-[10px] font-mono text-muted-foreground">{color}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
          {brandFonts && (
            <div>
              <FieldLabel>Fonts</FieldLabel>
              <p className="text-sm font-medium">{brandFonts}</p>
            </div>
          )}
          {brandNotes && (
            <div>
              <FieldLabel>Notes</FieldLabel>
              <p className="text-sm text-muted-foreground whitespace-pre-wrap leading-relaxed">{brandNotes}</p>
            </div>
          )}
        </div>
      )}
    </SectionCard>
  );
}

// ---------------------------------------------------------------------------
// Checklist section
// ---------------------------------------------------------------------------

function ChecklistSection({
  overviewId,
  items,
  onChange,
}: {
  overviewId: string;
  items: OverviewChecklistItem[];
  onChange: (items: OverviewChecklistItem[]) => void;
}) {
  const [newTitle, setNewTitle] = useState("");
  const [isPending, startTransition] = useTransition();

  const completedCount = items.filter((i) => i.completed).length;
  const pct = items.length > 0 ? Math.round((completedCount / items.length) * 100) : 0;

  const handleAdd = () => {
    if (!newTitle.trim()) return;
    startTransition(async () => {
      const result = await addChecklistItem(overviewId, newTitle);
      if (result.success && result.item) {
        onChange([...items, result.item]);
        setNewTitle("");
      }
    });
  };

  const handleToggle = (id: string, completed: boolean) => {
    startTransition(async () => {
      await toggleChecklistItem(id, completed);
      onChange(items.map((i) => (i.id === id ? { ...i, completed } : i)));
    });
  };

  const handleDelete = (id: string) => {
    startTransition(async () => {
      await deleteChecklistItem(id);
      onChange(items.filter((i) => i.id !== id));
    });
  };

  return (
    <SectionCard
      icon={ListChecks}
      title="Onboarding Checklist"
      badge={
        items.length > 0 ? (
          <span className="ml-1 text-xs text-muted-foreground font-normal">
            {completedCount}/{items.length}
          </span>
        ) : null
      }
    >
      {/* Progress bar */}
      {items.length > 0 && (
        <div className="mb-4">
          <div className="flex justify-between items-center mb-1.5">
            <span className="text-xs text-muted-foreground">{pct}% complete</span>
            {pct === 100 && (
              <span className="text-xs font-medium text-green-600 flex items-center gap-1">
                <Check className="h-3 w-3" />
                All done
              </span>
            )}
          </div>
          <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
            <div
              className="h-full rounded-full bg-primary transition-all duration-300"
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>
      )}

      {items.length === 0 ? (
        <EmptySlate
          icon={ListChecks}
          message="No checklist items yet"
          hint="Track onboarding steps and mark them off as you go."
        />
      ) : (
        <ul className="space-y-1 mb-4">
          {items.map((item) => (
            <li
              key={item.id}
              className="flex items-center gap-3 px-2 py-1.5 rounded-lg group hover:bg-muted/40 transition-colors"
            >
              <Checkbox
                checked={item.completed}
                onCheckedChange={(checked) => handleToggle(item.id, !!checked)}
                disabled={isPending}
              />
              <span
                className={cn(
                  "flex-1 text-sm transition-colors",
                  item.completed ? "line-through text-muted-foreground" : "text-foreground"
                )}
              >
                {item.title}
              </span>
              <button
                onClick={() => handleDelete(item.id)}
                disabled={isPending}
                className="opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-destructive transition-all"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="flex gap-2 mt-2">
        <Input
          value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)}
          placeholder="Add a checklist item..."
          onKeyDown={(e) => e.key === "Enter" && handleAdd()}
          disabled={isPending}
          className="flex-1 h-8 text-sm"
        />
        <Button size="sm" onClick={handleAdd} disabled={isPending || !newTitle.trim()} className="h-8">
          {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
        </Button>
      </div>
    </SectionCard>
  );
}

// ---------------------------------------------------------------------------
// Credential row
// ---------------------------------------------------------------------------

function CredentialRow({
  cred,
  onDelete,
}: {
  cred: OverviewCredential;
  onDelete: (id: string) => void;
}) {
  const [showPassword, setShowPassword] = useState(false);
  const [copied, setCopied] = useState<"username" | "password" | null>(null);
  const [isPending, startTransition] = useTransition();

  const copy = (text: string, field: "username" | "password") => {
    navigator.clipboard.writeText(text).then(() => {
      setCopied(field);
      setTimeout(() => setCopied(null), 1500);
    });
  };

  const handleDelete = () => {
    startTransition(async () => {
      await deleteCredential(cred.id);
      onDelete(cred.id);
    });
  };

  return (
    <div className="group grid grid-cols-[1fr_1fr_1fr_auto] gap-3 items-center px-3 py-3 rounded-lg hover:bg-muted/40 transition-colors text-sm">
      <div className="min-w-0">
        <p className="font-medium truncate">{cred.label}</p>
        {cred.url && (
          <a
            href={ensureHttps(cred.url)}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs text-muted-foreground hover:text-primary inline-flex items-center gap-1 transition-colors"
          >
            <span className="truncate max-w-[120px]">
              {cred.url.replace(/^https?:\/\//, "").split("/")[0]}
            </span>
            <ExternalLink className="h-3 w-3 shrink-0" />
          </a>
        )}
        {cred.notes && <p className="text-xs text-muted-foreground mt-0.5 truncate">{cred.notes}</p>}
      </div>

      <div className="flex items-center gap-1.5 min-w-0">
        {cred.username ? (
          <>
            <span className="truncate font-mono text-xs text-muted-foreground">{cred.username}</span>
            <button
              onClick={() => copy(cred.username!, "username")}
              className="shrink-0 text-muted-foreground hover:text-foreground transition-colors"
              title="Copy username"
            >
              {copied === "username" ? (
                <Check className="h-3.5 w-3.5 text-green-600" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
            </button>
          </>
        ) : (
          <span className="text-muted-foreground/40 text-xs">—</span>
        )}
      </div>

      <div className="flex items-center gap-1.5 min-w-0">
        {cred.password ? (
          <>
            <span className="font-mono text-xs text-muted-foreground">
              {showPassword ? cred.password : "••••••••"}
            </span>
            <button
              onClick={() => setShowPassword((v) => !v)}
              className="shrink-0 text-muted-foreground hover:text-foreground transition-colors"
              title={showPassword ? "Hide" : "Show"}
            >
              {showPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            </button>
            <button
              onClick={() => copy(cred.password!, "password")}
              className="shrink-0 text-muted-foreground hover:text-foreground transition-colors"
              title="Copy password"
            >
              {copied === "password" ? (
                <Check className="h-3.5 w-3.5 text-green-600" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
            </button>
          </>
        ) : (
          <span className="text-muted-foreground/40 text-xs">—</span>
        )}
      </div>

      <button
        onClick={handleDelete}
        disabled={isPending}
        className="opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-destructive transition-all"
      >
        {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Credentials section
// ---------------------------------------------------------------------------

const PRESET_SECTIONS = ["Website & Hosting", "Social Media", "Email & Marketing", "Other"];

function CredentialsSection({
  overviewId,
  credentials,
  onChange,
}: {
  overviewId: string;
  credentials: OverviewCredential[];
  onChange: (creds: OverviewCredential[]) => void;
}) {
  const [showForm, setShowForm] = useState(false);
  const [section, setSection] = useState("Website & Hosting");
  const [label, setLabel] = useState("");
  const [url, setUrl] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [notes, setNotes] = useState("");
  const [isPending, startTransition] = useTransition();

  const existingSections = Array.from(new Set(credentials.map((c) => c.section)));
  const allSections = Array.from(new Set([...PRESET_SECTIONS, ...existingSections]));

  const grouped = credentials.reduce<Record<string, OverviewCredential[]>>((acc, c) => {
    if (!acc[c.section]) acc[c.section] = [];
    acc[c.section].push(c);
    return acc;
  }, {});

  const handleAdd = () => {
    if (!label.trim()) return;
    startTransition(async () => {
      const result = await addCredential(overviewId, {
        section,
        label,
        url: url || undefined,
        username: username || undefined,
        password: password || undefined,
        notes: notes || undefined,
      });
      if (result.success && result.credential) {
        onChange([...credentials, result.credential]);
        setLabel("");
        setUrl("");
        setUsername("");
        setPassword("");
        setNotes("");
        setShowForm(false);
      }
    });
  };

  const handleDelete = (id: string) => {
    onChange(credentials.filter((c) => c.id !== id));
  };

  return (
    <SectionCard
      icon={KeyRound}
      title="Credentials & Logins"
      action={
        <Button
          variant="ghost"
          size="sm"
          className="h-8 text-xs"
          onClick={() => setShowForm((v) => !v)}
        >
          {showForm ? (
            <><X className="h-3 w-3 mr-1.5" />Cancel</>
          ) : (
            <><Plus className="h-3 w-3 mr-1.5" />Add</>
          )}
        </Button>
      }
    >
      {/* Add form */}
      {showForm && (
        <div className="rounded-lg border bg-muted/20 p-4 space-y-3 mb-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <FieldLabel>Section</FieldLabel>
              <Input
                list="sections-list"
                value={section}
                onChange={(e) => setSection(e.target.value)}
                placeholder="Section"
                className="h-8 text-sm"
              />
              <datalist id="sections-list">
                {allSections.map((s) => <option key={s} value={s} />)}
              </datalist>
            </div>
            <div className="space-y-1">
              <FieldLabel>Label *</FieldLabel>
              <Input
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="e.g. WordPress Admin"
                className="h-8 text-sm"
              />
            </div>
          </div>
          <div className="space-y-1">
            <FieldLabel>URL</FieldLabel>
            <Input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://example.com/wp-admin"
              className="h-8 text-sm"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <FieldLabel>Username / Email</FieldLabel>
              <Input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="username@example.com"
                className="h-8 text-sm"
              />
            </div>
            <div className="space-y-1">
              <FieldLabel>Password</FieldLabel>
              <Input
                type="text"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="password"
                className="h-8 text-sm"
              />
            </div>
          </div>
          <div className="space-y-1">
            <FieldLabel>Notes</FieldLabel>
            <Input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Additional notes"
              className="h-8 text-sm"
            />
          </div>
          <Button size="sm" onClick={handleAdd} disabled={isPending || !label.trim()}>
            {isPending ? (
              <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
            ) : (
              <Plus className="h-3.5 w-3.5 mr-1.5" />
            )}
            Add Credential
          </Button>
        </div>
      )}

      {credentials.length === 0 && !showForm ? (
        <EmptySlate
          icon={KeyRound}
          message="No credentials stored"
          hint="Keep all your logins in one secure place."
        />
      ) : credentials.length > 0 ? (
        <div>
          {/* Column header */}
          <div className="grid grid-cols-[1fr_1fr_1fr_auto] gap-3 px-3 pb-2 border-b">
            {["Label / URL", "Username", "Password", ""].map((h, i) => (
              <span key={i} className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
                {h}
              </span>
            ))}
          </div>

          {Object.entries(grouped).map(([sectionName, creds]) => (
            <div key={sectionName} className="mt-3">
              <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground/60 px-3 mb-1">
                {sectionName}
              </p>
              {creds.map((cred) => (
                <CredentialRow key={cred.id} cred={cred} onDelete={handleDelete} />
              ))}
            </div>
          ))}
        </div>
      ) : null}
    </SectionCard>
  );
}

// ---------------------------------------------------------------------------
// Notes section (generic)
// ---------------------------------------------------------------------------

function NotesSection({
  icon,
  title,
  value,
  placeholder,
  onSave,
}: {
  icon: React.ElementType;
  title: string;
  value: string;
  placeholder: string;
  onSave: (text: string) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(value);
  const [isPending, startTransition] = useTransition();

  const handleSave = () => {
    startTransition(async () => {
      await onSave(text);
      setEditing(false);
    });
  };

  const handleCancel = () => {
    setText(value);
    setEditing(false);
  };

  return (
    <SectionCard
      icon={icon}
      title={title}
      action={
        !editing ? (
          <Button variant="ghost" size="sm" className="h-8 text-xs" onClick={() => setEditing(true)}>
            <Pencil className="h-3 w-3 mr-1.5" />
            Edit
          </Button>
        ) : null
      }
    >
      {editing ? (
        <div className="space-y-3">
          <Textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={placeholder}
            rows={5}
            className="text-sm resize-none"
          />
          <SaveCancelRow onSave={handleSave} onCancel={handleCancel} isPending={isPending} />
        </div>
      ) : value ? (
        <p className="text-sm text-foreground/80 whitespace-pre-wrap leading-relaxed">{value}</p>
      ) : (
        <EmptySlate icon={icon} message={`No ${title.toLowerCase()} added yet`} hint={placeholder} />
      )}
    </SectionCard>
  );
}

// ---------------------------------------------------------------------------
// Links section
// ---------------------------------------------------------------------------

function LinksSection({
  overviewId,
  links,
  onChange,
}: {
  overviewId: string;
  links: OverviewLink[];
  onChange: (links: OverviewLink[]) => void;
}) {
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [isPending, startTransition] = useTransition();

  const handleAdd = () => {
    if (!url.trim()) return;
    startTransition(async () => {
      const result = await addLink(overviewId, url, title || undefined);
      if (result.success && result.link) {
        onChange([...links, result.link]);
        setUrl("");
        setTitle("");
        setShowForm(false);
      }
    });
  };

  const handleDelete = (id: string) => {
    startTransition(async () => {
      await deleteLink(id);
      onChange(links.filter((l) => l.id !== id));
    });
  };

  return (
    <SectionCard
      icon={Link2}
      title="Links"
      action={
        <Button
          variant="ghost"
          size="sm"
          className="h-8 text-xs"
          onClick={() => setShowForm((v) => !v)}
        >
          {showForm ? (
            <><X className="h-3 w-3 mr-1.5" />Cancel</>
          ) : (
            <><Plus className="h-3 w-3 mr-1.5" />Add</>
          )}
        </Button>
      }
    >
      {showForm && (
        <div className="flex gap-2 flex-wrap mb-4">
          <Input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Label (optional)"
            className="flex-1 min-w-[140px] h-8 text-sm"
          />
          <Input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://..."
            className="flex-[2] min-w-[200px] h-8 text-sm"
            onKeyDown={(e) => e.key === "Enter" && handleAdd()}
          />
          <Button size="sm" className="h-8" onClick={handleAdd} disabled={isPending || !url.trim()}>
            {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
          </Button>
        </div>
      )}

      {links.length === 0 ? (
        <EmptySlate
          icon={Link2}
          message="No links saved"
          hint="Add quick-access links for assets, docs, or external tools."
        />
      ) : (
        <ul className="space-y-1">
          {links.map((link) => (
            <li
              key={link.id}
              className="group flex items-center gap-3 px-3 py-2.5 rounded-lg hover:bg-muted/40 border border-transparent hover:border-border/50 transition-all"
            >
              <div className="h-7 w-7 rounded-md bg-muted flex items-center justify-center shrink-0">
                <ExternalLink className="h-3.5 w-3.5 text-muted-foreground" />
              </div>
              <a
                href={ensureHttps(link.url)}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 min-w-0"
              >
                <p className="text-sm font-medium truncate hover:text-primary transition-colors">
                  {link.title || link.url}
                </p>
                {link.title && (
                  <p className="text-xs text-muted-foreground truncate">{link.url}</p>
                )}
              </a>
              <button
                onClick={() => handleDelete(link.id)}
                disabled={isPending}
                className="opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-destructive transition-all shrink-0"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

// ---------------------------------------------------------------------------
// Files section
// ---------------------------------------------------------------------------

function FilesSection({
  overviewId,
  files,
  onChange,
}: {
  overviewId: string;
  files: OverviewFileWithUploader[];
  onChange: (files: OverviewFileWithUploader[]) => void;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [isPending, startTransition] = useTransition();

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("overviewId", overviewId);

      const res = await fetch("/api/upload/overview", {
        method: "POST",
        body: formData,
      });
      const data = await res.json();
      if (res.ok && data.file) {
        onChange([...files, data.file]);
      }
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleDelete = (id: string) => {
    startTransition(async () => {
      await deleteOverviewFile(id);
      onChange(files.filter((f) => f.id !== id));
    });
  };

  return (
    <SectionCard
      icon={FileStack}
      title="Files & Screenshots"
      action={
        files.length > 0 ? (
          <Button
            variant="ghost"
            size="sm"
            className="h-8 text-xs"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
          >
            {uploading ? (
              <Loader2 className="h-3 w-3 mr-1.5 animate-spin" />
            ) : (
              <Upload className="h-3 w-3 mr-1.5" />
            )}
            Upload
          </Button>
        ) : null
      }
    >
      <input
        ref={fileInputRef}
        type="file"
        className="hidden"
        onChange={handleUpload}
        accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.txt,.csv"
      />

      {files.length === 0 ? (
        <div
          className="border-2 border-dashed rounded-xl p-10 text-center cursor-pointer hover:border-primary/40 hover:bg-muted/20 transition-all group"
          onClick={() => fileInputRef.current?.click()}
        >
          {uploading ? (
            <Loader2 className="h-8 w-8 mx-auto mb-3 text-muted-foreground animate-spin" />
          ) : (
            <Upload className="h-8 w-8 mx-auto mb-3 text-muted-foreground/50 group-hover:text-primary/60 transition-colors" />
          )}
          <p className="text-sm font-medium text-muted-foreground">Drop files here or click to upload</p>
          <p className="text-xs text-muted-foreground/60 mt-1">Images, PDFs, Word docs — up to 20 MB</p>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
          {files.map((file) => {
            const isImage = file.mimeType.startsWith("image/");
            return (
              <div
                key={file.id}
                className="group relative rounded-xl border overflow-hidden bg-muted/10 hover:shadow-md transition-all"
              >
                <a href={file.url} target="_blank" rel="noopener noreferrer" className="block">
                  {isImage ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={file.url}
                      alt={file.originalName}
                      className="w-full h-28 object-cover"
                    />
                  ) : (
                    <div className="w-full h-28 flex flex-col items-center justify-center gap-2 bg-muted/30">
                      <FileText className="h-8 w-8 text-muted-foreground/60" />
                      <span className="text-xs text-muted-foreground text-center px-2 break-all line-clamp-2">
                        {file.originalName}
                      </span>
                    </div>
                  )}
                </a>
                <button
                  onClick={() => handleDelete(file.id)}
                  disabled={isPending}
                  className="absolute top-2 right-2 h-6 w-6 rounded-full bg-black/60 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity hover:bg-destructive"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
                <div className="px-2.5 py-2 border-t bg-card">
                  <p className="text-xs font-medium truncate" title={file.originalName}>
                    {file.originalName}
                  </p>
                  <p className="text-[10px] text-muted-foreground">{formatBytes(file.size)}</p>
                </div>
              </div>
            );
          })}

          {/* Upload more tile */}
          <div
            className="rounded-xl border-2 border-dashed flex flex-col items-center justify-center min-h-[120px] cursor-pointer hover:border-primary/40 hover:bg-muted/20 transition-all group"
            onClick={() => fileInputRef.current?.click()}
          >
            {uploading ? (
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            ) : (
              <>
                <Plus className="h-5 w-5 text-muted-foreground/50 group-hover:text-primary/60 transition-colors mb-1" />
                <span className="text-xs text-muted-foreground/60">Add file</span>
              </>
            )}
          </div>
        </div>
      )}
    </SectionCard>
  );
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export function ProjectOverview({ projectId, initialOverview }: ProjectOverviewProps) {
  const [overview, setOverview] = useState<FullOverview | null>(initialOverview);

  const overviewId = overview?.id ?? "";

  const brandColors = overview?.brandColors ? (JSON.parse(overview.brandColors) as string[]) : [];
  const brandFonts = overview?.brandFonts ?? "";
  const brandNotes = overview?.brandNotes ?? "";

  const handleBrandChange = (patch: { brandColors?: string[]; brandFonts?: string; brandNotes?: string }) => {
    setOverview((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        brandColors: patch.brandColors ? JSON.stringify(patch.brandColors) : prev.brandColors,
        brandFonts: patch.brandFonts !== undefined ? patch.brandFonts : prev.brandFonts,
        brandNotes: patch.brandNotes !== undefined ? patch.brandNotes : prev.brandNotes,
      };
    });
  };

  const onboardingNotes = overview?.onboardingNotes ?? "";
  const handleOnboardingSave = async (text: string) => {
    await updateOverviewFields(projectId, { onboardingNotes: text });
    setOverview((prev) => (prev ? { ...prev, onboardingNotes: text } : prev));
  };

  const notes = overview?.notes ?? "";
  const handleNotesSave = async (text: string) => {
    await updateOverviewFields(projectId, { notes: text });
    setOverview((prev) => (prev ? { ...prev, notes: text } : prev));
  };

  const credentials = overview?.credentials ?? [];
  const handleCredentialsChange = (creds: OverviewCredential[]) => {
    setOverview((prev) => (prev ? { ...prev, credentials: creds } : prev));
  };

  const checklist = overview?.checklist ?? [];
  const handleChecklistChange = (items: OverviewChecklistItem[]) => {
    setOverview((prev) => (prev ? { ...prev, checklist: items } : prev));
  };

  const links = overview?.links ?? [];
  const handleLinksChange = (lnks: OverviewLink[]) => {
    setOverview((prev) => (prev ? { ...prev, links: lnks } : prev));
  };

  const files = (overview?.files ?? []) as OverviewFileWithUploader[];
  const handleFilesChange = (fs: OverviewFileWithUploader[]) => {
    setOverview((prev) => (prev ? { ...prev, files: fs } : prev));
  };

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-4">
      {/* Top row: Brand + Checklist side by side */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <BrandSection
          projectId={projectId}
          brandColors={brandColors}
          brandFonts={brandFonts}
          brandNotes={brandNotes}
          onChange={handleBrandChange}
        />
        <ChecklistSection
          overviewId={overviewId}
          items={checklist}
          onChange={handleChecklistChange}
        />
      </div>

      {/* Credentials — full width, needs horizontal space */}
      <CredentialsSection
        overviewId={overviewId}
        credentials={credentials}
        onChange={handleCredentialsChange}
      />

      {/* Notes row: two columns */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <NotesSection
          icon={BookOpen}
          title="Onboarding"
          value={onboardingNotes}
          placeholder="Add onboarding details, access instructions, client background..."
          onSave={handleOnboardingSave}
        />
        <NotesSection
          icon={StickyNote}
          title="Notes"
          value={notes}
          placeholder="General project notes, context, key contacts..."
          onSave={handleNotesSave}
        />
      </div>

      {/* Links */}
      <LinksSection
        overviewId={overviewId}
        links={links}
        onChange={handleLinksChange}
      />

      {/* Files */}
      <FilesSection
        overviewId={overviewId}
        files={files}
        onChange={handleFilesChange}
      />
    </div>
  );
}
