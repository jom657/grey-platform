"use client";

import { useEffect, useState, useTransition } from "react";
import { getClientTask } from "@/actions/client";
import { createComment } from "@/actions/comments";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { UserAvatar } from "@/components/shared/user-avatar";
import { toast } from "sonner";
import {
  Calendar,
  CheckSquare,
  MessageSquare,
  Paperclip,
  Download,
  FileText,
  Image,
  File,
  Loader2,
  Send,
  AlertTriangle,
} from "lucide-react";
import { format, formatDistanceToNow } from "date-fns";

interface ProjectMember {
  id: string;
  name: string | null;
  email: string;
  image: string | null;
}

interface ClientTaskModalProps {
  taskId: string | null;
  projectId: string;
  projectMembers: ProjectMember[];
  open: boolean;
  onClose: () => void;
}

const priorityColors = {
  LOW: "bg-slate-500/10 text-slate-600 dark:text-slate-400",
  MEDIUM: "bg-blue-500/10 text-blue-600 dark:text-blue-400",
  HIGH: "bg-orange-500/10 text-orange-600 dark:text-orange-400",
  URGENT: "bg-red-500/10 text-red-600 dark:text-red-400",
};

const getFileIcon = (mimeType: string) => {
  if (mimeType.startsWith("image/")) {
    return <Image className="h-4 w-4" />;
  } else if (mimeType === "application/pdf") {
    return <FileText className="h-4 w-4" />;
  }
  return <File className="h-4 w-4" />;
};

const formatFileSize = (bytes: number) => {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / (1024 * 1024)).toFixed(1) + " MB";
};

export function ClientTaskModal({
  taskId,
  projectId,
  projectMembers,
  open,
  onClose,
}: ClientTaskModalProps) {
  const [task, setTask] = useState<Awaited<ReturnType<typeof getClientTask>> | null>(null);
  const [loading, setLoading] = useState(false);
  const [newComment, setNewComment] = useState("");
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    if (taskId && open) {
      setLoading(true);
      getClientTask(taskId)
        .then(setTask)
        .catch((err) => {
          console.error(err);
          toast.error("Failed to load task details");
          onClose();
        })
        .finally(() => setLoading(false));
    } else {
      setTask(null);
    }
  }, [taskId, open, onClose]);

  const handleAddComment = () => {
    if (!newComment.trim() || !taskId) return;

    startTransition(async () => {
      try {
        await createComment(taskId, newComment);
        setNewComment("");
        // Refresh task data
        const updated = await getClientTask(taskId);
        setTask(updated);
        toast.success("Comment added");
      } catch (error) {
        toast.error("Failed to add comment");
      }
    });
  };

  const isOverdue = task?.dueDate && new Date(task.dueDate) < new Date();
  const completedSubtasks = task?.subtasks.filter((s) => s.completed).length || 0;
  const totalSubtasks = task?.subtasks.length || 0;

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        {loading ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
          </div>
        ) : task ? (
          <>
            <DialogHeader>
              <div className="flex items-start gap-3">
                <div className="flex-1">
                  <DialogTitle className="text-xl">{task.title}</DialogTitle>
                  <div className="flex items-center gap-2 mt-2 text-sm text-muted-foreground">
                    <Badge variant="outline">{task.column.name}</Badge>
                    <Badge className={priorityColors[task.priority]}>
                      {task.priority}
                    </Badge>
                    {task.dueDate && (
                      <div
                        className={`flex items-center gap-1 ${
                          isOverdue ? "text-red-500" : ""
                        }`}
                      >
                        {isOverdue ? (
                          <AlertTriangle className="h-4 w-4" />
                        ) : (
                          <Calendar className="h-4 w-4" />
                        )}
                        <span>
                          Due {format(new Date(task.dueDate), "MMM d, yyyy")}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </DialogHeader>

            <Tabs defaultValue="details" className="mt-4">
              <TabsList className="grid w-full grid-cols-3">
                <TabsTrigger value="details">Details</TabsTrigger>
                <TabsTrigger value="comments" className="flex items-center gap-1">
                  <MessageSquare className="h-4 w-4" />
                  Comments ({task.comments.length})
                </TabsTrigger>
                <TabsTrigger value="files" className="flex items-center gap-1">
                  <Paperclip className="h-4 w-4" />
                  Files ({task.attachments.length})
                </TabsTrigger>
              </TabsList>

              <TabsContent value="details" className="space-y-4 mt-4">
                {/* Description */}
                {task.description && (
                  <div>
                    <h4 className="text-sm font-medium mb-2">Description</h4>
                    <p className="text-sm text-muted-foreground whitespace-pre-wrap">
                      {task.description}
                    </p>
                  </div>
                )}

                {/* Assignees */}
                <div>
                  <h4 className="text-sm font-medium mb-2">Assignees</h4>
                  {task.assignees && task.assignees.length > 0 ? (
                    <div className="space-y-2">
                      {task.assignees.map((assignee) => (
                        <div key={assignee.id} className="flex items-center gap-2">
                          <UserAvatar
                            name={assignee.name}
                            image={assignee.image}
                            className="h-8 w-8"
                          />
                          <div>
                            <p className="text-sm font-medium">{assignee.name}</p>
                            <p className="text-xs text-muted-foreground">
                              {assignee.email}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground">Unassigned</p>
                  )}
                </div>

                {/* Subtasks */}
                {totalSubtasks > 0 && (
                  <div>
                    <h4 className="text-sm font-medium mb-2 flex items-center gap-2">
                      <CheckSquare className="h-4 w-4" />
                      Subtasks ({completedSubtasks}/{totalSubtasks})
                    </h4>
                    <div className="space-y-2">
                      {task.subtasks.map((subtask) => (
                        <div
                          key={subtask.id}
                          className={`flex items-center gap-2 text-sm ${
                            subtask.completed
                              ? "line-through text-muted-foreground"
                              : ""
                          }`}
                        >
                          <div
                            className={`h-4 w-4 rounded border flex items-center justify-center ${
                              subtask.completed
                                ? "bg-primary border-primary text-primary-foreground"
                                : "border-muted-foreground"
                            }`}
                          >
                            {subtask.completed && (
                              <CheckSquare className="h-3 w-3" />
                            )}
                          </div>
                          <span>{subtask.title}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </TabsContent>

              <TabsContent value="comments" className="mt-4">
                {/* Add Comment */}
                <div className="mb-4">
                  <Textarea
                    placeholder="Add a comment..."
                    value={newComment}
                    onChange={(e) => setNewComment(e.target.value)}
                    className="mb-2"
                    rows={3}
                  />
                  <Button
                    size="sm"
                    onClick={handleAddComment}
                    disabled={!newComment.trim() || isPending}
                  >
                    {isPending ? (
                      <Loader2 className="h-4 w-4 animate-spin mr-1" />
                    ) : (
                      <Send className="h-4 w-4 mr-1" />
                    )}
                    Add Comment
                  </Button>
                </div>

                {/* Comments List */}
                <div className="space-y-4">
                  {task.comments.length === 0 ? (
                    <p className="text-sm text-muted-foreground text-center py-4">
                      No comments yet
                    </p>
                  ) : (
                    task.comments.map((comment) => (
                      <div
                        key={comment.id}
                        className="flex gap-3 pb-3 border-b last:border-0"
                      >
                        <UserAvatar
                          name={comment.author.name}
                          image={comment.author.image}
                          className="h-8 w-8"
                        />
                        <div className="flex-1">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-medium">
                              {comment.author.name}
                            </span>
                            <span className="text-xs text-muted-foreground">
                              {formatDistanceToNow(new Date(comment.createdAt), {
                                addSuffix: true,
                              })}
                            </span>
                          </div>
                          <p className="text-sm mt-1 whitespace-pre-wrap">
                            {comment.content}
                          </p>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </TabsContent>

              <TabsContent value="files" className="mt-4">
                {task.attachments.length === 0 ? (
                  <p className="text-sm text-muted-foreground text-center py-8">
                    No files attached
                  </p>
                ) : (
                  <div className="space-y-2">
                    {task.attachments.map((attachment) => (
                      <div
                        key={attachment.id}
                        className="flex items-center gap-3 p-3 rounded-lg border"
                      >
                        <div className="p-2 rounded-lg bg-muted">
                          {getFileIcon(attachment.mimeType)}
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium truncate">
                            {attachment.originalName}
                          </p>
                          <div className="flex items-center gap-2 text-xs text-muted-foreground">
                            <span>{formatFileSize(attachment.size)}</span>
                            <span>•</span>
                            <span>
                              Uploaded by {attachment.uploadedBy.name}
                            </span>
                            <span>•</span>
                            <span>
                              {formatDistanceToNow(new Date(attachment.createdAt), {
                                addSuffix: true,
                              })}
                            </span>
                          </div>
                        </div>
                        <Button variant="ghost" size="sm" asChild>
                          <a
                            href={attachment.url}
                            download={attachment.originalName}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            <Download className="h-4 w-4" />
                          </a>
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </TabsContent>
            </Tabs>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
