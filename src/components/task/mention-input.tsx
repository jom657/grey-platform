"use client";

import {
  useState,
  useRef,
  useEffect,
  KeyboardEvent,
  ChangeEvent,
} from "react";
import { Textarea } from "@/components/ui/textarea";
import { UserAvatar } from "@/components/shared/user-avatar";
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
}

export function MentionInput({
  value,
  onChange,
  projectMembers,
  placeholder,
  disabled,
  rows = 3,
  className,
}: MentionInputProps) {
  const [showMentions, setShowMentions] = useState(false);
  const [mentionQuery, setMentionQuery] = useState("");
  const [mentionIndex, setMentionIndex] = useState(0);
  const [cursorPosition, setCursorPosition] = useState(0);
  const [dropdownPosition, setDropdownPosition] = useState({ top: 0, left: 0 });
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

        setDropdownPosition({
          top: (currentLine + 1) * lineHeight + 8,
          left: 0,
        });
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
    if (!showMentions || filteredMembers.length === 0) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setMentionIndex((prev) =>
        prev < filteredMembers.length - 1 ? prev + 1 : 0
      );
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setMentionIndex((prev) =>
        prev > 0 ? prev - 1 : filteredMembers.length - 1
      );
    } else if (e.key === "Enter" && showMentions) {
      e.preventDefault();
      insertMention(filteredMembers[mentionIndex]);
    } else if (e.key === "Escape") {
      setShowMentions(false);
    }
  };

  const handleBlur = () => {
    // Delay hiding to allow click on dropdown
    setTimeout(() => {
      setShowMentions(false);
    }, 200);
  };

  return (
    <div ref={containerRef} className="relative overflow-hidden">
      <Textarea
        ref={textareaRef}
        value={value}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        onBlur={handleBlur}
        placeholder={placeholder}
        disabled={disabled}
        rows={rows}
        className={cn("max-w-full [word-break:break-all] [field-sizing:normal]", className)}
      />

      {showMentions && filteredMembers.length > 0 && (
        <div
          className="absolute z-50 w-64 max-h-48 overflow-y-auto rounded-md border bg-popover p-1 shadow-md"
          style={{
            top: dropdownPosition.top,
            left: dropdownPosition.left,
          }}
        >
          {filteredMembers.map((member, index) => (
            <button
              key={member.id}
              type="button"
              className={cn(
                "flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-sm cursor-pointer",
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

// Utility to render comment content with highlighted mentions
export function renderCommentWithMentions(
  content: string,
  projectMembers: ProjectMember[]
): React.ReactNode {
  // Match @mentions - matches @Name or @"Name with spaces"
  const mentionRegex = /@(\w+(?:\s+\w+)*)/g;
  const parts: React.ReactNode[] = [];
  let lastIndex = 0;
  let match;
  let keyIndex = 0;

  while ((match = mentionRegex.exec(content)) !== null) {
    // Add text before mention
    if (match.index > lastIndex) {
      parts.push(
        <span key={`text-${keyIndex++}`}>
          {content.slice(lastIndex, match.index)}
        </span>
      );
    }

    const mentionName = match[1];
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
      // Keep as plain text if member not found
      parts.push(<span key={`text-${keyIndex++}`}>{match[0]}</span>);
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
