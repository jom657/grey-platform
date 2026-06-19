import {
  NotificationType,
  ReminderType,
  ReminderStatus,
  EmailFrequency,
} from "@prisma/client";

export type { NotificationType, ReminderType, ReminderStatus, EmailFrequency };

export interface NotificationWithTask {
  id: string;
  type: NotificationType;
  title: string;
  message: string;
  isRead: boolean;
  isDismissed: boolean;
  taskId: string | null;
  linkUrl: string | null;
  userId: string;
  snoozedUntil: Date | null;
  createdAt: Date;
  task: {
    id: string;
    title: string;
    projectId: string;
    subprojectId: string;
    project: {
      id: string;
      name: string;
    };
  } | null;
}

export interface ReminderWithTask {
  id: string;
  taskId: string;
  userId: string;
  type: ReminderType;
  triggerAt: Date;
  isRecurring: boolean;
  recurPattern: string | null;
  status: ReminderStatus;
  firedAt: Date | null;
  createdAt: Date;
  task: {
    id: string;
    title: string;
    dueDate: Date | null;
  };
}

export interface UserNotificationPreferenceType {
  id: string;
  userId: string;
  enableInApp: boolean;
  enableBrowserPush: boolean;
  enableEmail: boolean;
  emailFrequency: EmailFrequency;
  defaultReminderMinutes: number[];
  enableOverdueReminders: boolean;
  unsubscribeToken: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export const EMAIL_FREQUENCY_OPTIONS = [
  { value: "INSTANT", label: "Instant", description: "Send emails immediately" },
  { value: "DAILY_DIGEST", label: "Daily Digest", description: "Receive a summary once a day" },
  { value: "WEEKLY_DIGEST", label: "Weekly Digest", description: "Receive a summary once a week" },
  { value: "NONE", label: "None", description: "Don't send any emails" },
] as const;

export interface PushSubscriptionData {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export const REMINDER_OPTIONS = [
  { value: "BEFORE_5_MINUTES", label: "5 minutes before", minutes: 5 },
  { value: "BEFORE_1_HOUR", label: "1 hour before", minutes: 60 },
  { value: "BEFORE_1_DAY", label: "1 day before", minutes: 1440 },
  { value: "BEFORE_1_WEEK", label: "1 week before", minutes: 10080 },
  { value: "CUSTOM", label: "Custom time", minutes: 0 },
] as const;

export const SNOOZE_OPTIONS = [
  { value: 5, label: "5 minutes" },
  { value: 15, label: "15 minutes" },
  { value: 30, label: "30 minutes" },
  { value: 60, label: "1 hour" },
  { value: 180, label: "3 hours" },
  { value: 1440, label: "Tomorrow" },
] as const;
