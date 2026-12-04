self.addEventListener('push', event => {
  if (!event.data) return;
  const { title, body, url } = event.data.json();
  event.waitUntil(self.registration.showNotification(title, {
    body, icon: '/icon.svg', data: { url },
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const target = new URL(event.notification.data.url, self.location.origin);
  if (target.origin !== self.location.origin) return;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const client = windows.find(window => new URL(window.url).origin === target.origin);
    if (client) {
      await client.navigate(target.href);
      await client.focus();
    } else {
      await self.clients.openWindow(target.href);
    }
  })());
});
