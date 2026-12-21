// utils/permissions.js — Unified Web Push, Notification, Location, and PWA readiness checks
import api from '../api.js';

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  return new Uint8Array([...rawData].map(c => c.charCodeAt(0)));
}

export function isStandalonePwa() {
  if (typeof window === 'undefined') return false;
  return Boolean(
    window.matchMedia?.('(display-mode: standalone)').matches ||
    window.navigator.standalone === true
  );
}

export function isIosSafariWithoutPush() {
  if (typeof navigator === 'undefined') return false;
  const isIos = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
  return isIos && !isStandalonePwa() && !('Notification' in window);
}

export async function getLocationPermissionState() {
  if (typeof navigator === 'undefined' || !navigator.geolocation) return 'unsupported';
  if (navigator.permissions?.query) {
    try {
      const status = await navigator.permissions.query({ name: 'geolocation' });
      return status.state; // 'granted' | 'prompt' | 'denied'
    } catch {}
  }
  return 'unknown';
}

export async function getPushStatus() {
  const supported = typeof Notification !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window;
  const permission = typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';
  let subscribed = false;
  if (supported && permission === 'granted') {
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      subscribed = Boolean(sub);
    } catch {}
  }
  return { supported, permission, subscribed };
}

export async function getFullReadiness() {
  const [push, geoPerm] = await Promise.all([
    getPushStatus(),
    getLocationPermissionState(),
  ]);
  return {
    notifySupported: push.supported,
    notifyPerm: push.permission,
    pushSubscribed: push.subscribed,
    geoPerm,
    isStandalone: isStandalonePwa(),
    iosNeedsInstall: isIosSafariWithoutPush(),
  };
}

/**
 * Ensures the device has an active VAPID Web Push subscription synced to backend.
 * Pass `prompt: true` ONLY inside a user click/tap handler to show browser Notification dialog.
 */
export async function enablePushNotifications({ prompt = true } = {}) {
  if (typeof Notification === 'undefined') {
    return {
      ok: false,
      permission: 'unsupported',
      subscribed: false,
      reason: isIosSafariWithoutPush()
        ? 'On iPhone/iPad, tap Share → Add to Home Screen first, then open from your Home Screen icon to enable push alarms.'
        : 'Push notifications are not supported in this browser.',
    };
  }

  let perm = Notification.permission;
  if (perm === 'default' && prompt) {
    perm = await Notification.requestPermission().catch(() => Notification.permission);
  }
  if (perm === 'denied') {
    return {
      ok: false,
      permission: 'denied',
      subscribed: false,
      reason: 'Notifications are blocked. Open browser Site Settings (⋮ or lock icon) → Permissions → Notifications → Allow.',
    };
  }
  if (perm !== 'granted') {
    return {
      ok: false,
      permission: perm,
      subscribed: false,
      reason: 'Notification permission dialog was dismissed — tap Allow to enable lock-screen alarms.',
    };
  }

  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    await api.updateMe({ permNotify: true }).catch(() => {});
    return { ok: true, permission: 'granted', subscribed: false, reason: 'Notifications allowed (PushManager unavailable).' };
  }

  try {
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      const keyData = await api.getPushKey();
      if (!keyData?.key) {
        return { ok: false, permission: 'granted', subscribed: false, reason: 'Server VAPID push key unavailable.' };
      }
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(keyData.key),
      });
    }
    await api.subscribePush(sub.toJSON());
    return { ok: true, permission: 'granted', subscribed: true };
  } catch (e) {
    return {
      ok: false,
      permission: 'granted',
      subscribed: false,
      reason: e?.message || 'Could not register push subscription.',
    };
  }
}

export async function syncPushSubscriptionIfGranted() {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return null;
  return enablePushNotifications({ prompt: false });
}

export function requestLocationPermission() {
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      resolve({ ok: false, code: 'unsupported', reason: 'Geolocation is not supported on this browser.' });
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          ok: true,
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
        });
      },
      (err) => {
        let reason = 'Could not read your GPS location.';
        if (err?.code === 1) {
          reason = 'Location access was blocked. Open browser Site Settings → Location → Allow for Chetawani.';
        } else if (err?.code === 2) {
          reason = 'GPS/Location signal unavailable — make sure phone Location (GPS) is turned ON.';
        } else if (err?.code === 3) {
          reason = 'GPS timed out — move near a window or turn phone Location ON and retry.';
        }
        resolve({ ok: false, code: err?.code, reason });
      },
      { enableHighAccuracy: true, timeout: 9000, maximumAge: 60000 }
    );
  });
}
