"use client";

import { useEffect, useState } from "react";
import { listEmailTemplates } from "@/actions/email-templates";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { BookTemplate } from "lucide-react";

interface EmailTemplateSelectProps {
  /** Current `defaultEmailTemplateId` value (null = no default). */
  value: string | null;
  /** Called with the new id, or null when the user picks "None". */
  onChange: (next: string | null) => void;
  /** Render a `<Label>` above the select. Defaults to true. */
  showLabel?: boolean;
  /** Override the label text. Defaults to "Default email template". */
  labelText?: string;
  /** Compact 8px-height trigger to fit a properties grid. Defaults to true. */
  compact?: boolean;
  /** Pass through disabled state from the parent form. */
  disabled?: boolean;
  /**
   * Show enabled templates only (matches send-time filter). Defaults to false
   * to keep parity with current TaskModal behavior, which shows all so admins
   * can see legacy assignments to disabled templates.
   */
  onlyEnabled?: boolean;
}

export function EmailTemplateSelect({
  value,
  onChange,
  showLabel = true,
  labelText = "Default email template",
  compact = true,
  disabled = false,
  onlyEnabled = false,
}: EmailTemplateSelectProps) {
  const [templates, setTemplates] = useState<{ id: string; name: string }[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    void listEmailTemplates({ onlyEnabled })
      .then((rows) => {
        if (cancelled) return;
        setTemplates(rows.map((r) => ({ id: r.id, name: r.name })));
      })
      .catch(() => {
        if (cancelled) return;
        setTemplates([]);
      });
    return () => {
      cancelled = true;
    };
  }, [onlyEnabled]);

  if (templates === null) return null;

  const triggerHeight = compact ? "h-8 text-sm" : "";

  return (
    <div className="space-y-1.5">
      {showLabel && (
        <Label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <BookTemplate className="h-3.5 w-3.5" />
          {labelText}
        </Label>
      )}
      <Select
        value={value ?? "__none__"}
        onValueChange={(v) => onChange(v === "__none__" ? null : v)}
        disabled={disabled}
      >
        <SelectTrigger className={triggerHeight}>
          <SelectValue placeholder="None" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="__none__">None</SelectItem>
          {templates.map((t) => (
            <SelectItem key={t.id} value={t.id}>
              {t.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
