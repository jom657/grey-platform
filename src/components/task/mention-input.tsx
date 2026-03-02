"use client";

import {
  useState,
  useRef,
  useEffect,
  KeyboardEvent,
  ChangeEvent,
  ClipboardEvent,
  CSSProperties,
} from "react";
import { Textarea } from "@/components/ui/textarea";
import { UserAvatar } from "@/components/shared/user-avatar";
import { Loader2, ImageIcon, X } from "lucide-react";
import { cn } from "@/lib/utils";

interface ProjectMember {
  id: string;
  name: string | null;
  email: string;
  image: string | null;
}

interface MentionInputProps {
  value: string;
  onChange: (value: string) => void;
  projectMembers: ProjectMember[];
  placeholder?: string;
  disabled?: boolean;
  rows?: number;
  className?: string;
  onImagePaste?: (file: File) => Promise<string | null>;
  onKeyDown?: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
  /** When true the dropdown opens upward using fixed positioning, escaping overflow-hidden parents */
  dropUp?: boolean;
}

export function MentionInput({
  value,
  onChange,
  projectMembers,
  placeholder,
  disabled,
  rows = 3,
  className,
  onImagePaste,
  onKeyDown: externalOnKeyDown,
  dropUp = false,
}: MentionInputProps) {
  const [isUploadingImage, setIsUploadingImage] = useState(false);

  // Extract image URLs from the current value for preview
  const imageMatches = value.match(/!\[[^\]]*\]\(([^)]+)\)/g) || [];
  const imageUrls = imageMatches.map((m) => {
    const urlMatch = m.match(/!\[[^\]]*\]\(([^)]+)\)/);
    return urlMatch ? urlMatch[1] : "";
  }).filter(Boolean);

  const removeImage = (url: string) => {
    // Remove the markdown image for this URL from the text
    const escaped = url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(`\\n?!\\[[^\\]]*\\]\\(${escaped}\\)\\n?`, "g");
    onChange(value.replace(regex, "\n").trim());
  };

  const [showMentions, setShowMentions] = useState(false);
  const [mentionQuery, setMentionQuery] = useState("");
  const [mentionIndex, setMentionIndex] = useState(0);
  const [cursorPosition, setCursorPosition] = useState(0);
  const [dropdownPosition, setDropdownPosition] = useState({ top: 0, left: 0 });
  // Used when dropUp=true: fixed-position coords relative to viewport
  const [fixedDropdownStyle, setFixedDropdownStyle] = useState<CSSProperties>({});
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const filteredMembers = projectMembers.filter((member) => {
    const searchTerm = mentionQuery.toLowerCase();
    const name = member.name?.toLowerCase() || "";
    const email = member.email.toLowerCase();
    return name.includes(searchTerm) || email.includes(searchTerm);
  });

  useEffect(() => {
    setMentionIndex(0);
  }, [mentionQuery]);

  const findMentionStart = (text: string, position: number): number => {
    for (let i = position - 1; i >= 0; i--) {
      if (text[i] === "@") {
        // Check if @ is at start or preceded by whitespace
        if (i === 0 || /\s/.test(text[i - 1])) {
          return i;
        }
      }
      if (/\s/.test(text[i])) {
        return -1;
      }
    }
    return -1;
  };

  const handleChange = (e: ChangeEvent<HTMLTextAreaElement>) => {
    const newValue = e.target.value;
    const newPosition = e.target.selectionStart || 0;

    onChange(newValue);
    setCursorPosition(newPosition);

    // Check for @ mention
    const mentionStart = findMentionStart(newValue, newPosition);

    if (mentionStart !== -1) {
      const query = newValue.slice(mentionStart + 1, newPosition);
      setMentionQuery(query);
      setShowMentions(true);

      // Calculate dropdown position
      if (textareaRef.current && containerRef.current) {
        const textarea = textareaRef.current;
        const lineHeight = parseInt(getComputedStyle(textarea).lineHeight) || 20;
        const textBeforeCursor = newValue.slice(0, mentionStart);
        const lines = textBeforeCursor.split("\n");
        const currentLine = lines.length - 1;

        if (dropUp) {
          // Use fixed positioning so the dropdown escapes overflow-hidden parents.
          // Anchor the dropdown's bottom edge just above the textarea's top edge.
          const rect = textarea.getBoundingClientRect();
          setFixedDropdownStyle({
            position: "fixed",
            bottom: window.innerHeight - rect.top + 4,
            left: rect.left,
            width: rect.width,
          });
        } else {
          setDropdownPosition({
            top: (currentLine + 1) * lineHeight + 8,
            left: 0,
          });
        }
      }
    } else {
      setShowMentions(false);
      setMentionQuery("");
    }
  };

  const insertMention = (member: ProjectMember) => {
    const mentionStart = findMentionStart(value, cursorPosition);
    if (mentionStart === -1) return;

    const displayName = member.name || member.email;
    const mention = `@${displayName} `;

    const newValue =
      value.slice(0, mentionStart) +
      mention +
      value.slice(cursorPosition);

    onChange(newValue);
    setShowMentions(false);
    setMentionQuery("");

    // Focus back on textarea and set cursor position after mention
    setTimeout(() => {
      if (textareaRef.current) {
        const newPosition = mentionStart + mention.length;
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(newPosition, newPosition);
      }
    }, 0);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (showMentions && filteredMembers.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setMentionIndex((prev) =>
          prev < filteredMembers.length - 1 ? prev + 1 : 0
        );
        return;
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setMentionIndex((prev) =>
          prev > 0 ? prev - 1 : filteredMembers.length - 1
        );
        return;
      } else if (e.key === "Enter") {
        e.preventDefault();
        insertMention(filteredMembers[mentionIndex]);
        return;
      } else if (e.key === "Escape") {
        setShowMentions(false);
        return;
      }
    }
    externalOnKeyDown?.(e);
  };

  const handlePaste = async (e: ClipboardEvent<HTMLTextAreaElement>) => {
    if (!onImagePaste) return;

    const items = e.clipboardData?.items;
    if (!items) return;

    for (const item of Array.from(items)) {
      if (item.type.startsWith("image/")) {
        e.preventDefault();
        const file = item.getAsFile();
        if (!file) return;

        setIsUploadingImage(true);
        try {
          const url = await onImagePaste(file);
          if (url) {
            const imageMarkdown = `![image](${url})`;
            const pos = textareaRef.current?.selectionStart ?? value.length;
            const before = value.slice(0, pos);
            const after = value.slice(pos);
            const separator = before.length > 0 && !before.endsWith("\n") ? "\n" : "";
            onChange(before + separator + imageMarkdown + "\n" + after);
          }
        } finally {
          setIsUploadingImage(false);
        }
        return;
      }
    }
  };

  const handleBlur = () => {
    // Delay hiding to allow click on dropdown
    setTimeout(() => {
      setShowMentions(false);
    }, 200);
  };

  return (
    <div ref={containerRef} className="relative">
      <Textarea
        ref={textareaRef}
        value={value}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        onBlur={handleBlur}
        onPaste={handlePaste}
        placeholder={placeholder}
        disabled={disabled || isUploadingImage}
        rows={rows}
        className={cn("max-w-full [overflow-wrap:break-word] [field-sizing:normal]", className)}
      />
      {isUploadingImage && (
        <div className="flex items-center gap-2 mt-1.5 text-xs text-muted-foreground">
          <Loader2 className="h-3 w-3 animate-spin" />
          <ImageIcon className="h-3 w-3" />
          Uploading image...
        </div>
      )}
      {imageUrls.length > 0 && (
        <div className="flex flex-wrap gap-2 mt-2">
          {imageUrls.map((url, i) => (
            <div key={i} className="relative group">
              <img
                src={url}
                alt="Pasted"
                className="h-16 w-16 rounded-md border object-cover"
              />
              <button
                type="button"
                onClick={() => removeImage(url)}
                className="absolute -top-1.5 -right-1.5 hidden group-hover:flex h-4 w-4 items-center justify-center rounded-full bg-destructive text-destructive-foreground"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          ))}
        </div>
      )}

      {showMentions && filteredMembers.length > 0 && (
        <div
          className={cn(
            "z-50 w-80 max-h-64 overflow-y-auto rounded-md border bg-popover p-1 shadow-md",
            dropUp ? "" : "absolute"
          )}
          style={
            dropUp
              ? fixedDropdownStyle
              : { top: dropdownPosition.top, left: dropdownPosition.left }
          }
        >
          {filteredMembers.map((member, index) => (
            <button
              key={member.id}
              type="button"
              className={cn(
                "flex w-full items-center gap-2 rounded-sm px-2 py-2 text-sm cursor-pointer",
                index === mentionIndex
                  ? "bg-accent text-accent-foreground"
                  : "hover:bg-accent hover:text-accent-foreground"
              )}
              onClick={() => insertMention(member)}
              onMouseEnter={() => setMentionIndex(index)}
            >
              <UserAvatar
                name={member.name}
                image={member.image}
                className="h-6 w-6"
              />
              <div className="flex flex-col items-start">
                <span className="font-medium">
                  {member.name || "Unknown"}
                </span>
                <span className="text-xs text-muted-foreground">
                  {member.email}
                </span>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// Utility to render comment content with highlighted mentions and embedded images
export function renderCommentWithMentions(
  content: string,
  projectMembers: ProjectMember[]
): React.ReactNode {
  // Combined regex: match ![alt](url) images OR @mentions
  const combinedRegex = /!\[([^\]]*)\]\(([^)]+)\)|@(\w+(?:\s+\w+)*)/g;
  const parts: React.ReactNode[] = [];
  let lastIndex = 0;
  let match;
  let keyIndex = 0;

  while ((match = combinedRegex.exec(content)) !== null) {
    // Add text before this match
    if (match.index > lastIndex) {
      parts.push(
        <span key={`text-${keyIndex++}`}>
          {content.slice(lastIndex, match.index)}
        </span>
      );
    }

    if (match[2]) {
      // Image match: ![alt](url)
      const alt = match[1] || "image";
      const url = match[2];
      parts.push(
        <a key={`img-${keyIndex++}`} href={url} target="_blank" rel="noopener noreferrer" className="block my-1">
          <img
            src={url}
            alt={alt}
            className="max-w-full max-h-48 rounded-md border object-contain"
          />
        </a>
      );
    } else if (match[3]) {
      // Mention match: @Name
      const mentionName = match[3];
      const mentionedMember = projectMembers.find(
        (m) =>
          m.name?.toLowerCase() === mentionName.toLowerCase() ||
          m.email.split("@")[0].toLowerCase() === mentionName.toLowerCase()
      );

      if (mentionedMember) {
        parts.push(
          <span
            key={`mention-${keyIndex++}`}
            className="inline-flex items-center gap-1 rounded bg-primary/10 px-1.5 py-0.5 text-primary font-medium"
          >
            @{mentionedMember.name || mentionedMember.email.split("@")[0]}
          </span>
        );
      } else {
        parts.push(<span key={`text-${keyIndex++}`}>{match[0]}</span>);
      }
    }

    lastIndex = match.index + match[0].length;
  }

  // Add remaining text
  if (lastIndex < content.length) {
    parts.push(
      <span key={`text-${keyIndex++}`}>{content.slice(lastIndex)}</span>
    );
  }

  if (parts.length === 0) {
    return content;
  }

  return <>{parts}</>;
}

// Extract mentioned user IDs from content
export function extractMentionedUserIds(
  content: string,
  projectMembers: ProjectMember[]
): string[] {
  const mentionRegex = /@(\w+(?:\s+\w+)*)/g;
  const mentionedIds: string[] = [];
  let match;

  while ((match = mentionRegex.exec(content)) !== null) {
    const mentionName = match[1];
    const mentionedMember = projectMembers.find(
      (m) =>
        m.name?.toLowerCase() === mentionName.toLowerCase() ||
        m.email.split("@")[0].toLowerCase() === mentionName.toLowerCase()
    );

    if (mentionedMember && !mentionedIds.includes(mentionedMember.id)) {
      mentionedIds.push(mentionedMember.id);
    }
  }

  return mentionedIds;
}
