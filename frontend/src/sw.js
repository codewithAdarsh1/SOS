// src/sw.js — Chetawani Service Worker (Workbox injectManifest + Repeating Multi-Pulse Push Alarm + Lock-Screen Vibration)
import { precacheAndRoute, cleanupOutdatedCaches, createHandlerBoundToURL } from 'workbox-precaching';
import { clientsClaim } from 'workbox-core';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { NetworkFirst } from 'workbox-strategies';

self.skipWaiting();
clientsClaim();

precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();

registerRoute(new NavigationRoute(createHandlerBoundToURL('index.html'), {
  denylist: [/^\/api\//, /^\/i\//],
}));

registerRoute(
  ({ url }) => url.pathname === '/api/bootstrap',
  new NetworkFirst({ cacheName: 'bootstrap-cache', networkTimeoutSeconds: 10 }),
  'GET'
);

const LONG_ALARM_VIBRATION = [
  800, 150, 800, 150, 800, 250,
  1100, 150, 1100, 150, 1100, 250,
  800, 150, 800, 150, 800,
];

function openKvDb() {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open('chetawani', 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function kvGet(key) {
  const db = await openKvDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('kv', 'readonly');
      const get = tx.objectStore('kv').get(key);
      get.onsuccess = () => resolve(get.result ?? null);
      get.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function kvSet(key, value) {
  const db = await openKvDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ── Incoming Web Push (repeating alarm burst for Emergency/SOS/Test) ──────────
self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data?.json() ?? {};
  } catch {
    payload = { title: 'Chetawani Safety Alert', body: event.data?.text() ?? '' };
  }

  const {
    alertId,
    tier = 'emergency',
    title = 'Chetawani Safety Alert',
    body = 'Open Chetawani for safety details.',
    isDrill = false,
    url,
    kind = 'alert',
  } = payload;

  const isWatch = tier === 'watch';
  const isEmergency = tier === 'emergency' || kind === 'sos' || kind === 'test';
  const tag = alertId ? `alert-${alertId}` : `chetawani-${kind}-${Date.now()}`;
  const silenceKey = `silenced_${tag}`;

  const baseOptions = {
    body: isDrill ? `[DRILL] ${body}` : body,
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag,
    renotify: true,
    requireInteraction: !isWatch,
    silent: isWatch,
    vibrate: isWatch ? undefined : LONG_ALARM_VIBRATION,
    data: {
      alertId: alertId ?? null,
      tier,
      isDrill,
      tag,
      url: url || (alertId ? `/alert/${alertId}` : '/'),
    },
    actions: alertId
      ? [
          { action: 'open', title: 'Open Alarm' },
          { action: 'safe', title: "I'm Safe" },
          { action: 'silence', title: 'Silence' },
        ]
      : [
          { action: 'open', title: 'Open Alarm' },
          { action: 'silence', title: 'Silence' },
        ],
  };

  // Acknowledge delivery in background & wake any open foreground tabs immediately
  const ackPromise = alertId
    ? kvGet('chetawani_token').then((token) => {
        if (!token) return;
        return fetch(`/api/alerts/${alertId}/ack`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ action: 'received' }),
        }).catch(() => {});
      })
    : Promise.resolve();

  const notifyClientsPromise = self.clients
    .matchAll({ type: 'window', includeUncontrolled: true })
    .then((clients) => {
      for (const client of clients) {
        client.postMessage({ type: 'PUSH_ALERT', payload });
      }
    })
    .catch(() => {});

  // For urgent alarms/SOS/test pushes, repeat notification+vibration pulses for ~18s until tapped or silenced
  const alarmBurstPromise = (async () => {
    await kvSet(silenceKey, false);
    await self.registration.showNotification(title, baseOptions);
    if (!isEmergency) return;

    const repeatCount = 4;
    for (let i = 1; i <= repeatCount; i++) {
      await wait(4500);
      const silenced = await kvGet(silenceKey);
      if (silenced) break;
      await self.registration.showNotification(
        `${title} (${i + 1}/${repeatCount + 1})`,
        { ...baseOptions, renotify: true }
      ).catch(() => {});
    }
  })();

  event.waitUntil(Promise.allSettled([alarmBurstPromise, ackPromise, notifyClientsPromise]));
});

// ── Notification click / action button ─────────────────────────────────────────
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data ?? {};
  const { alertId, url, tag } = data;
  const action = event.action;

  const silencePromise = tag ? kvSet(`silenced_${tag}`, true) : Promise.resolve();

  if (action === 'silence') {
    event.waitUntil(silencePromise);
    return;
  }

  if (action === 'safe' && alertId) {
    event.waitUntil(
      Promise.allSettled([
        silencePromise,
        kvGet('chetawani_token').then((token) => {
          if (!token) return;
          return Promise.allSettled([
            fetch(`/api/alerts/${alertId}/ack`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
              body: JSON.stringify({ action: 'safe' }),
            }),
            fetch('/api/status', {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
              body: JSON.stringify({ state: 'safe' }),
            }),
          ]);
        }),
      ])
    );
    return;
  }

  const targetUrl = url || (alertId ? `/alert/${alertId}` : '/');
  event.waitUntil(
    Promise.all([
      silencePromise,
      self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
        for (const client of clients) {
          if (client.url.startsWith(self.location.origin) && 'focus' in client) {
            client.navigate(targetUrl).catch(() => {});
            return client.focus();
          }
        }
        return self.clients.openWindow(targetUrl);
      }),
    ])
  );
});

self.addEventListener('notificationclose', (event) => {
  const tag = event.notification.data?.tag;
  if (tag) event.waitUntil(kvSet(`silenced_${tag}`, true));
});

// ── Automatic Web Push Subscription Rotation ─────────────────────────────────
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil((async () => {
    try {
      const keyRes = await fetch('/api/push/key');
      if (!keyRes.ok) return;
      const { key } = await keyRes.json();
      if (!key) return;

      const padding = '='.repeat((4 - key.length % 4) % 4);
      const base64 = (key + padding).replace(/-/g, '+').replace(/_/g, '/');
      const raw = atob(base64);
      const appKey = new Uint8Array([...raw].map(c => c.charCodeAt(0)));

      const newSub = await self.registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: appKey,
      });
      const token = await kvGet('chetawani_token');
      if (!token) return;
      await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ subscription: newSub.toJSON() }),
      });
    } catch {}
  })());
});
