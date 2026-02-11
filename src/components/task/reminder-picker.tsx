"use client";

import { useEffect, useState, useTransition } from "react";
import { format } from "date-fns";
import { Bell, Plus, Trash2, Clock, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  getTaskReminders,
  createReminder,
  deleteReminder,
  createCustomReminder,
  updateReminder,
} from "@/actions/reminders";
import { ReminderWithTask, REMINDER_OPTIONS } from "@/types/notifications";
import { ReminderType } from "@prisma/client";

interface ReminderPickerProps {
  taskId: string;
  dueDate: Date | null;
}

export function ReminderPicker({ taskId, dueDate }: ReminderPickerProps) {
  const [reminders, setReminders] = useState<ReminderWithTask[]>([]);
  const [isOpen, setIsOpen] = useState(false);
  const [selectedType, setSelectedType] = useState<string>("BEFORE_1_DAY");
  const [customDateTime, setCustomDateTime] = useState("");
  const [isPending, startTransition] = useTransition();

  // Edit state
  const [editingReminder, setEditingReminder] = useState<ReminderWithTask | null>(null);
  const [editType, setEditType] = useState<string>("CUSTOM");
  const [editDateTime, setEditDateTime] = useState("");

  useEffect(() => {
    if (taskId) {
      getTaskReminders(taskId).then(setReminders);
    }
  }, [taskId]);

  const handleAddReminder = () => {
    if (!dueDate && selectedType !== "CUSTOM") {
      return;
    }

    startTransition(async () => {
      let result;

      if (selectedType === "CUSTOM") {
        if (!customDateTime) return;
        const triggerAt = new Date(customDateTime);
        result = await createCustomReminder(taskId, triggerAt);
      } else {
        const option = REMINDER_OPTIONS.find((o) => o.value === selectedType);
        if (!option || !dueDate) return;

        const triggerAt = new Date(dueDate.getTime() - option.minutes * 60 * 1000);
        result = await createReminder(taskId, selectedType as ReminderType, triggerAt);
      }

      if (result.success && result.reminder) {
        setReminders((prev) => [...prev, result.reminder!]);
        setCustomDateTime("");
      }
    });
  };

  const handleDeleteReminder = (reminderId: string) => {
    startTransition(async () => {
      const result = await deleteReminder(reminderId);
      if (result.success) {
        setReminders((prev) => prev.filter((r) => r.id !== reminderId));
      }
    });
  };

  const handleEditClick = (reminder: ReminderWithTask) => {
    setEditingReminder(reminder);
    setEditType(reminder.type);
    setEditDateTime(format(new Date(reminder.triggerAt), "yyyy-MM-dd'T'HH:mm"));
  };

  const handleUpdateReminder = () => {
    if (!editingReminder) return;

    startTransition(async () => {
      let triggerAt: Date;

      if (editType === "CUSTOM") {
        if (!editDateTime) return;
        triggerAt = new Date(editDateTime);
      } else {
        if (!dueDate) return;
        const option = REMINDER_OPTIONS.find((o) => o.value === editType);
        if (!option) return;
        triggerAt = new Date(dueDate.getTime() - option.minutes * 60 * 1000);
      }

      const result = await updateReminder(editingReminder.id, {
        type: editType as ReminderType,
        triggerAt,
      });

      if (result.success && result.reminder) {
        setReminders((prev) =>
          prev.map((r) => (r.id === editingReminder.id ? result.reminder! : r))
        );
        setEditingReminder(null);
        setEditDateTime("");
      }
    });
  };

  const formatTriggerTime = (date: Date) => {
    return format(new Date(date), "MMM d, yyyy h:mm a");
  };

  const getReminderLabel = (reminder: ReminderWithTask) => {
    const option = REMINDER_OPTIONS.find((o) => o.value === reminder.type);
    if (option && option.value !== "CUSTOM") {
      return option.label;
    }
    return formatTriggerTime(reminder.triggerAt);
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <Label className="flex items-center gap-2">
          <Bell className="h-4 w-4" />
          Reminders
        </Label>
        <Popover open={isOpen} onOpenChange={setIsOpen}>
          <PopoverTrigger asChild>
            <Button variant="ghost" size="sm" className="h-7 px-2">
              <Plus className="h-4 w-4 mr-1" />
              Add
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-72" align="end">
            <div className="space-y-4">
              <div className="space-y-2">
                <Label>Reminder Type</Label>
                <Select value={selectedType} onValueChange={setSelectedType}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {REMINDER_OPTIONS.map((option) => (
                      <SelectItem
                        key={option.value}
                        value={option.value}
                        disabled={option.value !== "CUSTOM" && !dueDate}
                      >
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {selectedType === "CUSTOM" && (
                <div className="space-y-2">
                  <Label>Custom Date & Time</Label>
                  <Input
                    type="datetime-local"
                    value={customDateTime}
                    onChange={(e) => setCustomDateTime(e.target.value)}
                    min={format(new Date(), "yyyy-MM-dd'T'HH:mm")}
                  />
                </div>
              )}

              {!dueDate && selectedType !== "CUSTOM" && (
                <p className="text-xs text-muted-foreground">
                  Set a due date first to use relative reminders
                </p>
              )}

              <Button
                onClick={handleAddReminder}
                disabled={
                  isPending ||
                  (selectedType === "CUSTOM" && !customDateTime) ||
                  (selectedType !== "CUSTOM" && !dueDate)
                }
                className="w-full"
                size="sm"
              >
                Add Reminder
              </Button>
            </div>
          </PopoverContent>
        </Popover>
      </div>

      {reminders.length > 0 && (
        <div className="space-y-1">
          {reminders.map((reminder) => (
            <div
              key={reminder.id}
              className="flex items-center justify-between rounded-md bg-muted/50 px-2 py-1.5 text-sm"
            >
              <div className="flex items-center gap-2">
                <Clock className="h-3 w-3 text-muted-foreground" />
                <span>{getReminderLabel(reminder)}</span>
              </div>
              <div className="flex items-center gap-1">
                <Popover
                  open={editingReminder?.id === reminder.id}
                  onOpenChange={(open) => {
                    if (!open) setEditingReminder(null);
                  }}
                >
                  <PopoverTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-6 w-6"
                      onClick={() => handleEditClick(reminder)}
                      disabled={isPending}
                    >
                      <Pencil className="h-3 w-3" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-72" align="end">
                    <div className="space-y-4">
                      <div className="space-y-2">
                        <Label>Reminder Type</Label>
                        <Select value={editType} onValueChange={setEditType}>
                          <SelectTrigger>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {REMINDER_OPTIONS.map((option) => (
                              <SelectItem
                                key={option.value}
                                value={option.value}
                                disabled={option.value !== "CUSTOM" && !dueDate}
                              >
                                {option.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>

                      {editType === "CUSTOM" && (
                        <div className="space-y-2">
                          <Label>Custom Date & Time</Label>
                          <Input
                            type="datetime-local"
                            value={editDateTime}
                            onChange={(e) => setEditDateTime(e.target.value)}
                            min={format(new Date(), "yyyy-MM-dd'T'HH:mm")}
                          />
                        </div>
                      )}

                      {!dueDate && editType !== "CUSTOM" && (
                        <p className="text-xs text-muted-foreground">
                          Set a due date first to use relative reminders
                        </p>
                      )}

                      <div className="flex gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          className="flex-1"
                          onClick={() => setEditingReminder(null)}
                        >
                          Cancel
                        </Button>
                        <Button
                          onClick={handleUpdateReminder}
                          disabled={
                            isPending ||
                            (editType === "CUSTOM" && !editDateTime) ||
                            (editType !== "CUSTOM" && !dueDate)
                          }
                          size="sm"
                          className="flex-1"
                        >
                          Save
                        </Button>
                      </div>
                    </div>
                  </PopoverContent>
                </Popover>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-6 w-6"
                  onClick={() => handleDeleteReminder(reminder.id)}
                  disabled={isPending}
                >
                  <Trash2 className="h-3 w-3" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      {reminders.length === 0 && (
        <p className="text-xs text-muted-foreground">
          No reminders set for this task
        </p>
      )}
    </div>
  );
}
