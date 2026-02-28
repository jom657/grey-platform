"use client";

import { useState, useRef, useTransition } from "react";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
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

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between pb-3">
        <CardTitle className="text-base">Brand Guidelines</CardTitle>
        {!editing && (
          <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>
            <Pencil className="h-3.5 w-3.5 mr-1" />
            Edit
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        {editing ? (
          <>
            <div className="space-y-2">
              <p className="text-sm font-medium">Brand Colors</p>
              <div className="flex flex-wrap gap-2 items-center">
                {colors.map((color, i) => (
                  <div key={i} className="relative group">
                    <input
                      type="color"
                      value={color}
                      onChange={(e) => updateColor(i, e.target.value)}
                      className="w-10 h-10 rounded cursor-pointer border border-border p-0.5"
                    />
                    <button
                      onClick={() => removeColor(i)}
                      className="absolute -top-1.5 -right-1.5 hidden group-hover:flex h-4 w-4 rounded-full bg-destructive text-white items-center justify-center"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </div>
                ))}
                <Button variant="outline" size="sm" onClick={addColor} className="h-10">
                  <Plus className="h-3.5 w-3.5 mr-1" />
                  Add
                </Button>
              </div>
            </div>
            <div className="space-y-1.5">
              <p className="text-sm font-medium">Fonts</p>
              <Input
                value={fonts}
                onChange={(e) => setFonts(e.target.value)}
                placeholder="e.g. Montserrat, Open Sans"
              />
            </div>
            <div className="space-y-1.5">
              <p className="text-sm font-medium">Notes</p>
              <Textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Brand voice, style guidelines..."
                rows={3}
              />
            </div>
            <div className="flex gap-2">
              <Button size="sm" onClick={handleSave} disabled={isPending}>
                {isPending ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Check className="h-3.5 w-3.5 mr-1" />}
                Save
              </Button>
              <Button size="sm" variant="ghost" onClick={handleCancel} disabled={isPending}>
                Cancel
              </Button>
            </div>
          </>
        ) : brandColors.length === 0 && !brandFonts && !brandNotes ? (
          <p className="text-sm text-muted-foreground">No brand guidelines added yet. Click Edit to add colors, fonts, and notes.</p>
        ) : (
          <>
            {brandColors.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-xs text-muted-foreground font-medium uppercase tracking-wide">Colors</p>
                <div className="flex flex-wrap gap-2 items-center">
                  {brandColors.map((color, i) => (
                    <div key={i} className="flex items-center gap-1.5">
                      <div
                        className="w-8 h-8 rounded-full border border-border"
                        style={{ backgroundColor: color }}
                        title={color}
                      />
                      <span className="text-xs text-muted-foreground font-mono">{color}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {brandFonts && (
              <div className="space-y-1">
                <p className="text-xs text-muted-foreground font-medium uppercase tracking-wide">Fonts</p>
                <p className="text-sm">{brandFonts}</p>
              </div>
            )}
            {brandNotes && (
              <div className="space-y-1">
                <p className="text-xs text-muted-foreground font-medium uppercase tracking-wide">Notes</p>
                <p className="text-sm whitespace-pre-wrap">{brandNotes}</p>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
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
    <div className="grid grid-cols-[1fr_1fr_1fr_auto] gap-3 items-start py-2.5 border-b last:border-0 text-sm">
      <div className="space-y-0.5">
        <p className="font-medium">{cred.label}</p>
        {cred.url && (
          <a
            href={ensureHttps(cred.url)}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-1"
          >
            {cred.url.replace(/^https?:\/\//, "").split("/")[0]}
            <ExternalLink className="h-3 w-3" />
          </a>
        )}
        {cred.notes && <p className="text-xs text-muted-foreground">{cred.notes}</p>}
      </div>
      <div className="flex items-center gap-1.5 min-w-0">
        {cred.username ? (
          <>
            <span className="truncate font-mono text-xs">{cred.username}</span>
            <button
              onClick={() => copy(cred.username!, "username")}
              className="shrink-0 text-muted-foreground hover:text-foreground"
              title="Copy username"
            >
              {copied === "username" ? <Check className="h-3.5 w-3.5 text-green-600" /> : <Copy className="h-3.5 w-3.5" />}
            </button>
          </>
        ) : (
          <span className="text-muted-foreground text-xs">—</span>
        )}
      </div>
      <div className="flex items-center gap-1.5 min-w-0">
        {cred.password ? (
          <>
            <span className="font-mono text-xs">
              {showPassword ? cred.password : "••••••••"}
            </span>
            <button
              onClick={() => setShowPassword((v) => !v)}
              className="shrink-0 text-muted-foreground hover:text-foreground"
              title={showPassword ? "Hide password" : "Show password"}
            >
              {showPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            </button>
            <button
              onClick={() => copy(cred.password!, "password")}
              className="shrink-0 text-muted-foreground hover:text-foreground"
              title="Copy password"
            >
              {copied === "password" ? <Check className="h-3.5 w-3.5 text-green-600" /> : <Copy className="h-3.5 w-3.5" />}
            </button>
          </>
        ) : (
          <span className="text-muted-foreground text-xs">—</span>
        )}
      </div>
      <Button
        variant="ghost"
        size="icon"
        className="h-7 w-7 text-muted-foreground hover:text-destructive"
        onClick={handleDelete}
        disabled={isPending}
      >
        {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
      </Button>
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
    <Card>
      <CardHeader className="flex flex-row items-center justify-between pb-3">
        <CardTitle className="text-base">Credentials / Logins</CardTitle>
        <Button variant="ghost" size="sm" onClick={() => setShowForm((v) => !v)}>
          {showForm ? <X className="h-3.5 w-3.5 mr-1" /> : <Plus className="h-3.5 w-3.5 mr-1" />}
          {showForm ? "Cancel" : "Add"}
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Add form */}
        {showForm && (
          <div className="rounded-md border bg-muted/30 p-4 space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-medium">Section</label>
                <Input
                  list="sections-list"
                  value={section}
                  onChange={(e) => setSection(e.target.value)}
                  placeholder="Section"
                />
                <datalist id="sections-list">
                  {allSections.map((s) => <option key={s} value={s} />)}
                </datalist>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Label *</label>
                <Input
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder="e.g. WordPress Admin"
                />
              </div>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium">URL</label>
              <Input
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://example.com/wp-admin"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-medium">Username / Email</label>
                <Input
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="username@example.com"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Password</label>
                <Input
                  type="text"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="password"
                />
              </div>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium">Notes</label>
              <Input
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Additional notes"
              />
            </div>
            <Button size="sm" onClick={handleAdd} disabled={isPending || !label.trim()}>
              {isPending ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Plus className="h-3.5 w-3.5 mr-1" />}
              Add Credential
            </Button>
          </div>
        )}

        {/* Table header */}
        {credentials.length > 0 && (
          <div className="grid grid-cols-[1fr_1fr_1fr_auto] gap-3 text-xs font-medium text-muted-foreground uppercase tracking-wide pb-1">
            <span>Label / URL</span>
            <span>Username</span>
            <span>Password</span>
            <span className="w-7" />
          </div>
        )}

        {/* Grouped credentials */}
        {Object.entries(grouped).map(([sectionName, creds]) => (
          <div key={sectionName}>
            <p className="text-xs font-semibold text-muted-foreground mb-1">{sectionName}</p>
            {creds.map((cred) => (
              <CredentialRow key={cred.id} cred={cred} onDelete={handleDelete} />
            ))}
          </div>
        ))}

        {credentials.length === 0 && !showForm && (
          <p className="text-sm text-muted-foreground">No credentials added yet.</p>
        )}
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Notes section (generic)
// ---------------------------------------------------------------------------

function NotesSection({
  title,
  value,
  placeholder,
  onSave,
}: {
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
    <Card>
      <CardHeader className="flex flex-row items-center justify-between pb-3">
        <CardTitle className="text-base">{title}</CardTitle>
        {!editing && (
          <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>
            <Pencil className="h-3.5 w-3.5 mr-1" />
            Edit
          </Button>
        )}
      </CardHeader>
      <CardContent>
        {editing ? (
          <div className="space-y-3">
            <Textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={placeholder}
              rows={5}
            />
            <div className="flex gap-2">
              <Button size="sm" onClick={handleSave} disabled={isPending}>
                {isPending ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Check className="h-3.5 w-3.5 mr-1" />}
                Save
              </Button>
              <Button size="sm" variant="ghost" onClick={handleCancel} disabled={isPending}>
                Cancel
              </Button>
            </div>
          </div>
        ) : value ? (
          <p className="text-sm whitespace-pre-wrap">{value}</p>
        ) : (
          <p className="text-sm text-muted-foreground">{placeholder}</p>
        )}
      </CardContent>
    </Card>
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
    <Card>
      <CardHeader className="flex flex-row items-center justify-between pb-3">
        <CardTitle className="text-base">Links</CardTitle>
        <Button variant="ghost" size="sm" onClick={() => setShowForm((v) => !v)}>
          {showForm ? <X className="h-3.5 w-3.5 mr-1" /> : <Plus className="h-3.5 w-3.5 mr-1" />}
          {showForm ? "Cancel" : "Add"}
        </Button>
      </CardHeader>
      <CardContent className="space-y-3">
        {showForm && (
          <div className="flex gap-2 flex-wrap">
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Title (optional)"
              className="flex-1 min-w-[140px]"
            />
            <Input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://..."
              className="flex-[2] min-w-[200px]"
            />
            <Button size="sm" onClick={handleAdd} disabled={isPending || !url.trim()}>
              {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
            </Button>
          </div>
        )}

        {links.length === 0 ? (
          <p className="text-sm text-muted-foreground">No links added yet.</p>
        ) : (
          <ul className="space-y-2">
            {links.map((link) => (
              <li key={link.id} className="flex items-center gap-2 group">
                <a
                  href={ensureHttps(link.url)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 text-sm hover:underline inline-flex items-center gap-1.5 min-w-0"
                >
                  <ExternalLink className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate">{link.title || link.url}</span>
                </a>
                {link.title && (
                  <span className="text-xs text-muted-foreground truncate hidden group-hover:block">
                    {link.url}
                  </span>
                )}
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 shrink-0 opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-destructive"
                  onClick={() => handleDelete(link.id)}
                  disabled={isPending}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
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
    <Card>
      <CardHeader className="flex flex-row items-center justify-between pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          Onboarding Checklist
          {items.length > 0 && (
            <Badge variant="secondary" className="text-xs font-normal">
              {completedCount}/{items.length}
            </Badge>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {items.length === 0 ? (
          <p className="text-sm text-muted-foreground">No checklist items yet.</p>
        ) : (
          <ul className="space-y-2">
            {items.map((item) => (
              <li key={item.id} className="flex items-center gap-2 group">
                <Checkbox
                  checked={item.completed}
                  onCheckedChange={(checked) => handleToggle(item.id, !!checked)}
                  disabled={isPending}
                />
                <span
                  className={`flex-1 text-sm ${item.completed ? "line-through text-muted-foreground" : ""}`}
                >
                  {item.title}
                </span>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 shrink-0 opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-destructive"
                  onClick={() => handleDelete(item.id)}
                  disabled={isPending}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </li>
            ))}
          </ul>
        )}

        <div className="flex gap-2 mt-2">
          <Input
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="Add checklist item..."
            onKeyDown={(e) => e.key === "Enter" && handleAdd()}
            disabled={isPending}
            className="flex-1"
          />
          <Button size="sm" onClick={handleAdd} disabled={isPending || !newTitle.trim()}>
            {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
          </Button>
        </div>
      </CardContent>
    </Card>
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
    <Card>
      <CardHeader className="flex flex-row items-center justify-between pb-3">
        <CardTitle className="text-base">Files & Screenshots</CardTitle>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => fileInputRef.current?.click()}
          disabled={uploading}
        >
          {uploading ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Upload className="h-3.5 w-3.5 mr-1" />}
          Upload
        </Button>
        <input
          ref={fileInputRef}
          type="file"
          className="hidden"
          onChange={handleUpload}
          accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.txt,.csv"
        />
      </CardHeader>
      <CardContent>
        {files.length === 0 ? (
          <div
            className="border-2 border-dashed rounded-lg p-8 text-center cursor-pointer hover:border-primary/50 transition-colors"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload className="h-8 w-8 mx-auto mb-2 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">
              Click to upload files or screenshots
            </p>
            <p className="text-xs text-muted-foreground mt-1">Images, PDFs, Word docs, up to 20MB</p>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
            {files.map((file) => {
              const isImage = file.mimeType.startsWith("image/");
              return (
                <div
                  key={file.id}
                  className="group relative rounded-lg border overflow-hidden bg-muted/20 hover:bg-muted/40 transition-colors"
                >
                  {/* Preview */}
                  <a
                    href={file.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block"
                  >
                    {isImage ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={file.url}
                        alt={file.originalName}
                        className="w-full h-28 object-cover"
                      />
                    ) : (
                      <div className="w-full h-28 flex flex-col items-center justify-center gap-1">
                        <FileText className="h-8 w-8 text-muted-foreground" />
                        <span className="text-xs text-muted-foreground text-center px-1 break-all line-clamp-2">
                          {file.originalName}
                        </span>
                      </div>
                    )}
                  </a>

                  {/* Delete button */}
                  <Button
                    variant="destructive"
                    size="icon"
                    className="absolute top-1.5 right-1.5 h-6 w-6 opacity-0 group-hover:opacity-100 transition-opacity"
                    onClick={() => handleDelete(file.id)}
                    disabled={isPending}
                  >
                    <Trash2 className="h-3 w-3" />
                  </Button>

                  {/* Footer */}
                  <div className="p-2 space-y-0.5">
                    <p className="text-xs font-medium truncate" title={file.originalName}>
                      {file.originalName}
                    </p>
                    <p className="text-xs text-muted-foreground">{formatBytes(file.size)}</p>
                  </div>
                </div>
              );
            })}

            {/* Add more */}
            <div
              className="rounded-lg border-2 border-dashed flex flex-col items-center justify-center h-full min-h-[120px] cursor-pointer hover:border-primary/50 transition-colors"
              onClick={() => fileInputRef.current?.click()}
            >
              {uploading ? (
                <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
              ) : (
                <>
                  <Plus className="h-6 w-6 text-muted-foreground mb-1" />
                  <span className="text-xs text-muted-foreground">Add file</span>
                </>
              )}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export function ProjectOverview({ projectId, initialOverview }: ProjectOverviewProps) {
  const [overview, setOverview] = useState<FullOverview | null>(initialOverview);

  // getProjectOverview always upserts, so overview is always non-null after first page load
  const overviewId = overview?.id ?? "";

  // --- Brand ---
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

  // --- Onboarding notes ---
  const onboardingNotes = overview?.onboardingNotes ?? "";
  const handleOnboardingSave = async (text: string) => {
    await updateOverviewFields(projectId, { onboardingNotes: text });
    setOverview((prev) => prev ? { ...prev, onboardingNotes: text } : prev);
  };

  // --- Notes ---
  const notes = overview?.notes ?? "";
  const handleNotesSave = async (text: string) => {
    await updateOverviewFields(projectId, { notes: text });
    setOverview((prev) => prev ? { ...prev, notes: text } : prev);
  };

  // --- Credentials ---
  const credentials = overview?.credentials ?? [];
  const handleCredentialsChange = (creds: OverviewCredential[]) => {
    setOverview((prev) => prev ? { ...prev, credentials: creds } : prev);
  };

  // --- Checklist ---
  const checklist = overview?.checklist ?? [];
  const handleChecklistChange = (items: OverviewChecklistItem[]) => {
    setOverview((prev) => prev ? { ...prev, checklist: items } : prev);
  };

  // --- Links ---
  const links = overview?.links ?? [];
  const handleLinksChange = (lnks: OverviewLink[]) => {
    setOverview((prev) => prev ? { ...prev, links: lnks } : prev);
  };

  // --- Files ---
  const files = (overview?.files ?? []) as OverviewFileWithUploader[];
  const handleFilesChange = (fs: OverviewFileWithUploader[]) => {
    setOverview((prev) => prev ? { ...prev, files: fs } : prev);
  };

  return (
    <div className="p-6 space-y-4 max-w-5xl mx-auto">
      <BrandSection
        projectId={projectId}
        brandColors={brandColors}
        brandFonts={brandFonts}
        brandNotes={brandNotes}
        onChange={handleBrandChange}
      />

      <CredentialsSection
        overviewId={overviewId}
        credentials={credentials}
        onChange={handleCredentialsChange}
      />

      <NotesSection
        title="Onboarding"
        value={onboardingNotes}
        placeholder="Add onboarding details, access instructions, client background..."
        onSave={handleOnboardingSave}
      />

      <NotesSection
        title="Notes"
        value={notes}
        placeholder="General project notes, context, key contacts..."
        onSave={handleNotesSave}
      />

      <LinksSection
        overviewId={overviewId}
        links={links}
        onChange={handleLinksChange}
      />

      <ChecklistSection
        overviewId={overviewId}
        items={checklist}
        onChange={handleChecklistChange}
      />

      <FilesSection
        overviewId={overviewId}
        files={files}
        onChange={handleFilesChange}
      />
    </div>
  );
}
