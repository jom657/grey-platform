"use client";

import { useState, useTransition } from "react";
import { formatDistanceToNow } from "date-fns";
import { CommentWithAuthor } from "@/types";
import { createComment, deleteComment } from "@/actions/comments";
import { Button } from "@/components/ui/button";
import { UserAvatar } from "@/components/shared/user-avatar";
import { Loader2, Send, Trash2 } from "lucide-react";
import { useSession } from "next-auth/react";
import {
  MentionInput,
  renderCommentWithMentions,
  extractMentionedUserIds,
} from "./mention-input";
import { createMentionNotifications } from "@/actions/notifications";

interface ProjectMember {
  id: string;
  name: string | null;
  email: string;
  image: string | null;
}

interface CommentSectionProps {
  comments: CommentWithAuthor[];
  taskId: string;
  projectMembers: ProjectMember[];
  onCountChange?: (count: number) => void;
}

export function CommentSection({
  comments: initialComments,
  taskId,
  projectMembers,
  onCountChange,
}: CommentSectionProps) {
  const { data: session } = useSession();
  const [comments, setComments] = useState(initialComments);
  const [newComment, setNewComment] = useState("");
  const [isPending, startTransition] = useTransition();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newComment.trim()) return;

    startTransition(async () => {
      const result = await createComment(taskId, newComment);

      if (result.success && result.comment) {
        setComments((prev) => {
          const updated = [result.comment!, ...prev];
          onCountChange?.(updated.length);
          return updated;
        });

        const mentionedUserIds = extractMentionedUserIds(
          newComment,
          projectMembers
        );
        if (mentionedUserIds.length > 0) {
          await createMentionNotifications(taskId, mentionedUserIds);
        }
      }

      setNewComment("");
    });
  };

  const handleImagePaste = async (file: File): Promise<string | null> => {
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("taskId", taskId);
      formData.append("uploadType", "comment_image");

      const response = await fetch("/api/upload", {
        method: "POST",
        body: formData,
      });

      const data = await response.json();
      if (!response.ok || !data.file) return null;

      return data.file.url;
    } catch {
      return null;
    }
  };

  const handleDelete = (commentId: string) => {
    startTransition(async () => {
      const result = await deleteComment(commentId);
      if (result.success) {
        setComments((prev) => {
          const updated = prev.filter((c) => c.id !== commentId);
          onCountChange?.(updated.length);
          return updated;
        });
      }
    });
  };

  return (
    <div className="space-y-3">
      <h4 className="text-sm font-medium">Comments ({comments.length})</h4>

      <form onSubmit={handleSubmit} className="space-y-2">
        <MentionInput
          value={newComment}
          onChange={setNewComment}
          projectMembers={projectMembers}
          placeholder="Add a comment... Type @ to mention, paste images"
          disabled={isPending}
          rows={2}
          onImagePaste={handleImagePaste}
        />
        <div className="flex justify-end">
          <Button
            type="submit"
            size="sm"
            disabled={isPending || !newComment.trim()}
          >
            {isPending ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <Send className="mr-2 h-4 w-4" />
            )}
            Comment
          </Button>
        </div>
      </form>

      <div className="space-y-3">
        {comments.map((comment) => (
          <div key={comment.id} className="flex gap-2.5">
            <UserAvatar
              name={comment.author.name}
              image={comment.author.image}
              className="h-7 w-7 shrink-0 mt-0.5"
            />
            <div className="flex-1 min-w-0 overflow-hidden space-y-0.5">
              <div className="flex items-center justify-between gap-1">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-sm font-medium truncate">
                    {comment.author.name}
                  </span>
                  <span className="text-xs text-muted-foreground shrink-0">
                    {formatDistanceToNow(new Date(comment.createdAt), {
                      addSuffix: true,
                    })}
                  </span>
                </div>
                {session?.user?.id === comment.authorId && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7 shrink-0 text-muted-foreground hover:text-destructive"
                    onClick={() => handleDelete(comment.id)}
                    disabled={isPending}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                )}
              </div>
              <div className="text-sm leading-snug whitespace-pre-wrap break-words min-w-0 overflow-hidden">
                {renderCommentWithMentions(comment.content, projectMembers)}
              </div>
            </div>
          </div>
        ))}

        {comments.length === 0 && (
          <p className="text-center text-sm text-muted-foreground py-4">
            No comments yet. Be the first to comment!
          </p>
        )}
      </div>
    </div>
  );
}
