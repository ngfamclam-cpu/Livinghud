// Reminder notifications (api/push.ts). Loaded into the app's service worker.
self.addEventListener('push', event => {
  let data = { title: 'LivingHUD', body: 'Time to clear a daily.', url: '/', tag: 'livinghud' }
  try {
    if (event.data) data = { ...data, ...event.data.json() }
  } catch (e) {
    // A plain-text push still shows.
  }
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      tag: data.tag,
      renotify: true,
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      data: { url: data.url },
    }),
  )
})

self.addEventListener('notificationclick', event => {
  event.notification.close()
  const url = (event.notification.data && event.notification.data.url) || '/'
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      for (const c of list) if ('focus' in c) return c.focus()
      return self.clients.openWindow(url)
    }),
  )
})
