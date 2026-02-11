// Service Worker for Push Notifications

self.addEventListener("install", (event) => {
  console.log("Service Worker installed");
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  console.log("Service Worker activated");
  event.waitUntil(clients.claim());
});

self.addEventListener("push", (event) => {
  if (!event.data) {
    console.log("Push event but no data");
    return;
  }

  try {
    const data = event.data.json();

    const options = {
      body: data.message || "You have a new notification",
      icon: "/icon-192x192.png",
      badge: "/badge-72x72.png",
      vibrate: [100, 50, 100],
      data: {
        url: data.url || "/dashboard",
        notificationId: data.notificationId,
        taskId: data.taskId,
      },
      actions: [
        {
          action: "view",
          title: "View",
        },
        {
          action: "dismiss",
          title: "Dismiss",
        },
      ],
      tag: data.notificationId || "default",
      renotify: true,
    };

    event.waitUntil(
      self.registration.showNotification(data.title || "MM Task Tracker", options)
    );
  } catch (error) {
    console.error("Error parsing push data:", error);
  }
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  const { action } = event;
  const { url, notificationId } = event.notification.data || {};

  if (action === "dismiss") {
    // Dismiss notification - could send to server to mark as dismissed
    if (notificationId) {
      fetch(`/api/notifications/dismiss`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notificationId }),
      }).catch(console.error);
    }
    return;
  }

  // Default action or "view" action - open the URL
  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then((windowClients) => {
      // Check if there's already a window/tab open
      for (const client of windowClients) {
        if (client.url === url && "focus" in client) {
          return client.focus();
        }
      }
      // Open a new window/tab
      if (clients.openWindow && url) {
        return clients.openWindow(url);
      }
    })
  );
});

self.addEventListener("notificationclose", (event) => {
  console.log("Notification closed", event.notification.tag);
});
