"use client";

import { useEffect, useState, useTransition } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { getUserPreferences, updateUserPreferences } from "@/actions/reminders";
import { sendTestNotification } from "@/actions/notifications";
import { usePushNotifications } from "@/hooks/use-push-notifications";
import { useNotificationStore } from "@/stores/notification-store";
import { REMINDER_OPTIONS, EMAIL_FREQUENCY_OPTIONS, type EmailFrequency } from "@/types/notifications";
import { Bell, Mail } from "lucide-react";

interface NotificationSettingsProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function NotificationSettings({ open, onOpenChange }: NotificationSettingsProps) {
  const [enableInApp, setEnableInApp] = useState(true);
  const [enableBrowserPush, setEnableBrowserPush] = useState(false);
  const [enableEmail, setEnableEmail] = useState(true);
  const [emailFrequency, setEmailFrequency] = useState<EmailFrequency>("INSTANT");
  const [enableOverdueReminders, setEnableOverdueReminders] = useState(true);
  const [defaultReminderMinutes, setDefaultReminderMinutes] = useState<number[]>([1440, 60]);
  const [isPending, startTransition] = useTransition();
  const [isLoading, setIsLoading] = useState(true);

  const {
    isSupported: isPushSupported,
    isSubscribed,
    isLoading: isPushLoading,
    error: pushError,
    subscribe,
    unsubscribe,
  } = usePushNotifications();

  const { addNotification } = useNotificationStore();
  const [testSent, setTestSent] = useState(false);

  const handleSendTest = () => {
    startTransition(async () => {
      const result = await sendTestNotification();
      if (result.success && result.notification) {
        addNotification(result.notification);
        setTestSent(true);
        setTimeout(() => setTestSent(false), 3000);
      }
    });
  };

  useEffect(() => {
    if (open) {
      setIsLoading(true);
      getUserPreferences().then((prefs) => {
        if (prefs) {
          setEnableInApp(prefs.enableInApp);
          setEnableBrowserPush(prefs.enableBrowserPush);
          setEnableEmail(prefs.enableEmail ?? true);
          setEmailFrequency(prefs.emailFrequency ?? "INSTANT");
          setEnableOverdueReminders(prefs.enableOverdueReminders);
          setDefaultReminderMinutes(prefs.defaultReminderMinutes);
        }
        setIsLoading(false);
      });
    }
  }, [open]);

  const handleSave = () => {
    startTransition(async () => {
      await updateUserPreferences({
        enableInApp,
        enableBrowserPush,
        enableEmail,
        emailFrequency,
        enableOverdueReminders,
        defaultReminderMinutes,
      });
      onOpenChange(false);
    });
  };

  const toggleDefaultReminder = (minutes: number) => {
    setDefaultReminderMinutes((prev) =>
      prev.includes(minutes)
        ? prev.filter((m) => m !== minutes)
        : [...prev, minutes]
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Notification Settings</DialogTitle>
          <DialogDescription>
            Configure how and when you receive notifications
          </DialogDescription>
        </DialogHeader>

        {isLoading ? (
          <div className="flex items-center justify-center py-8">
            <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-primary" />
          </div>
        ) : (
          <div className="space-y-6">
            <div className="space-y-4">
              <h4 className="text-sm font-medium">Notification Channels</h4>
              <div className="flex items-center space-x-2">
                <Checkbox
                  id="enableInApp"
                  checked={enableInApp}
                  onCheckedChange={(checked) => setEnableInApp(checked as boolean)}
                />
                <Label htmlFor="enableInApp" className="cursor-pointer">
                  In-app notifications
                </Label>
              </div>
              <div className="space-y-2">
                <div className="flex items-center space-x-2">
                  <Checkbox
                    id="enableBrowserPush"
                    checked={isSubscribed || enableBrowserPush}
                    disabled={!isPushSupported || isPushLoading}
                    onCheckedChange={async (checked) => {
                      if (checked) {
                        const success = await subscribe();
                        if (success) {
                          setEnableBrowserPush(true);
                        }
                      } else {
                        const success = await unsubscribe();
                        if (success) {
                          setEnableBrowserPush(false);
                        }
                      }
                    }}
                  />
                  <Label htmlFor="enableBrowserPush" className="cursor-pointer">
                    Browser push notifications
                  </Label>
                </div>
                {!isPushSupported && (
                  <p className="text-xs text-muted-foreground">
                    Push notifications are not supported in your browser
                  </p>
                )}
                {pushError && (
                  <p className="text-xs text-destructive">{pushError}</p>
                )}
              </div>

              <div className="space-y-2">
                <div className="flex items-center space-x-2">
                  <Checkbox
                    id="enableEmail"
                    checked={enableEmail}
                    onCheckedChange={(checked) => setEnableEmail(checked as boolean)}
                  />
                  <Label htmlFor="enableEmail" className="cursor-pointer flex items-center gap-2">
                    <Mail className="h-4 w-4" />
                    Email notifications
                  </Label>
                </div>
                {enableEmail && (
                  <div className="ml-6 space-y-2">
                    <Label className="text-xs text-muted-foreground">
                      Email frequency
                    </Label>
                    <Select
                      value={emailFrequency}
                      onValueChange={(value) => setEmailFrequency(value as EmailFrequency)}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {EMAIL_FREQUENCY_OPTIONS.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            <div className="flex flex-col">
                              <span>{option.label}</span>
                              <span className="text-xs text-muted-foreground">
                                {option.description}
                              </span>
                            </div>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>
            </div>

            <div className="space-y-4">
              <h4 className="text-sm font-medium">Default Reminders</h4>
              <p className="text-xs text-muted-foreground">
                Automatically create these reminders when a due date is set
              </p>
              {REMINDER_OPTIONS.filter((opt) => opt.value !== "CUSTOM").map((option) => (
                <div key={option.value} className="flex items-center space-x-2">
                  <Checkbox
                    id={option.value}
                    checked={defaultReminderMinutes.includes(option.minutes)}
                    onCheckedChange={() => toggleDefaultReminder(option.minutes)}
                  />
                  <Label htmlFor={option.value} className="cursor-pointer">
                    {option.label}
                  </Label>
                </div>
              ))}
            </div>

            <div className="space-y-4">
              <h4 className="text-sm font-medium">Overdue Notifications</h4>
              <div className="flex items-center space-x-2">
                <Checkbox
                  id="enableOverdueReminders"
                  checked={enableOverdueReminders}
                  onCheckedChange={(checked) => setEnableOverdueReminders(checked as boolean)}
                />
                <Label htmlFor="enableOverdueReminders" className="cursor-pointer">
                  Notify me when tasks become overdue
                </Label>
              </div>
            </div>

            <div className="space-y-4">
              <h4 className="text-sm font-medium">Test Notifications</h4>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleSendTest}
                  disabled={isPending}
                >
                  <Bell className="h-4 w-4 mr-2" />
                  Send Test Notification
                </Button>
                {testSent && (
                  <span className="text-xs text-green-600">Sent! Check the bell icon.</span>
                )}
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button onClick={handleSave} disabled={isPending}>
                {isPending ? "Saving..." : "Save Changes"}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
