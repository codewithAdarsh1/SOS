// utils/haptics.js — Hardware phone vibration + Looping MediaSession WAV Civil Siren + SW notification fallback

const SOS_MORSE_PATTERN = [650, 140, 650, 140, 650, 260, 1000, 180, 1000, 180, 1000];
const ALARM_LOOP_PATTERN = [800, 150, 800, 150, 800, 250, 1100, 180, 1100, 180, 1100];

let _sharedAudioCtx = null;
let _hasUserActivation = false;
let _unlockListenerAttached = false;
let _sirenBlobUrl = null;
let _sirenAudioEl = null;

/**
 * Generates an in-memory 2.6-second 16-bit PCM WAV dual-tone civil defense siren
 * so HTML `<audio loop>` + MediaSession stays active even if phone screen locks.
 */
function getSirenAudioElement() {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
  if (_sirenAudioEl) return _sirenAudioEl;

  try {
    const sampleRate = 22050;
    const durationSec = 2.6;
    const numSamples = Math.floor(sampleRate * durationSec);
    const buffer = new ArrayBuffer(44 + numSamples * 2);
    const view = new DataView(buffer);

    const writeStr = (off, str) => {
      for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
    };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + numSamples * 2, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // PCM
    view.setUint16(22, 1, true); // mono
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, numSamples * 2, true);

    for (let i = 0; i < numSamples; i++) {
      const t = i / sampleRate;
      const burst = t % 0.86;
      let env = 0;
      if (burst < 0.68) {
        const atk = Math.min(1, burst / 0.03);
        const rel = burst > 0.56 ? Math.max(0, (0.68 - burst) / 0.12) : 1;
        env = atk * rel;
      }
      const sweep = Math.min(1, burst / 0.60);
      const f1 = 853 + 210 * sweep;
      const f2 = 960 + 230 * sweep;
      const sig = 0.55 * Math.sin(2 * Math.PI * f1 * t) + 0.45 * Math.sin(2 * Math.PI * f2 * t);
      const val = Math.max(-1, Math.min(1, sig * env * 0.92));
      view.setInt16(44 + i * 2, val * 32767, true);
    }

    const blob = new Blob([buffer], { type: 'audio/wav' });
    _sirenBlobUrl = URL.createObjectURL(blob);
    const el = new Audio(_sirenBlobUrl);
    el.loop = true;
    el.preload = 'auto';
    el.setAttribute('playsinline', 'true');
    _sirenAudioEl = el;
    return el;
  } catch {
    return null;
  }
}

/**
 * Call synchronously inside a tap/click handler OR on global first pointer interaction
 * so Chrome/Safari unlocks both AudioContext and HTML `<audio>` siren playback.
 */
export function primeAudioElementsSync() {
  _hasUserActivation = true;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (AudioCtx) {
      if (!_sharedAudioCtx || _sharedAudioCtx.state === 'closed') {
        _sharedAudioCtx = new AudioCtx();
      }
      if (_sharedAudioCtx.state === 'suspended') {
        _sharedAudioCtx.resume().catch(() => {});
      }
      const buf = _sharedAudioCtx.createBuffer(1, 1, 22050);
      const src = _sharedAudioCtx.createBufferSource();
      src.buffer = buf;
      const gain = _sharedAudioCtx.createGain();
      gain.gain.value = 0;
      src.connect(gain);
      gain.connect(_sharedAudioCtx.destination);
      src.start(0);
    }
  } catch {}

  try {
    const el = getSirenAudioElement();
    if (el && el.paused && !el.dataset.primed) {
      el.dataset.primed = '1';
      const prevVol = el.volume;
      el.volume = 0;
      el.play().then(() => {
        el.pause();
        el.currentTime = 0;
        el.volume = prevVol || 1;
      }).catch(() => {
        el.volume = prevVol || 1;
        delete el.dataset.primed;
      });
    }
  } catch {}
}

export function initHapticsAndAudioUnlock() {
  if (_unlockListenerAttached || typeof window === 'undefined') return;
  _unlockListenerAttached = true;

  const unlock = () => primeAudioElementsSync();
  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('keydown', unlock, { passive: true });
}

export function vibrate(pattern) {
  try {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      return Boolean(navigator.vibrate(pattern));
    }
  } catch {}
  return false;
}

export function vibrateTick() { return vibrate(140); }
export function vibrateConfirm() { return vibrate([80, 50, 180]); }
export function vibrateSOSBurst() { return vibrate(SOS_MORSE_PATTERN); }
export function stopVibration() { return vibrate(0); }

export async function triggerSwNotificationAlert({ title, body, tag = 'chetawani-live-alert', url = '/', emergency = true }) {
  try {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return false;
    if (!('serviceWorker' in navigator)) return false;
    const reg = await navigator.serviceWorker.ready;
    await reg.showNotification(title, {
      body,
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      tag,
      renotify: true,
      requireInteraction: emergency,
      silent: false,
      vibrate: emergency ? ALARM_LOOP_PATTERN : [400, 180, 400],
      data: { url, tag },
    });
    return true;
  } catch {
    return false;
  }
}

export function startEmergencyVibrationLoop(notifInfo) {
  const worked = vibrate(ALARM_LOOP_PATTERN);
  if (!worked && notifInfo) {
    triggerSwNotificationAlert({ ...notifInfo, emergency: true });
  }
  const timer = setInterval(() => {
    vibrate(ALARM_LOOP_PATTERN);
  }, 6200);
  return () => {
    clearInterval(timer);
    stopVibration();
  };
}

/** Starts continuous looping MediaSession WAV siren (continues across screen-dim/lock when open). */
export function startContinuousAlarmSiren({ title = 'CHETAWANI EMERGENCY ALARM', audioCtxRef, onStop } = {}) {
  const el = getSirenAudioElement();
  if (el) {
    try {
      el.loop = true;
      el.volume = 1;
      el.currentTime = 0;
      if ('mediaSession' in navigator && typeof MediaMetadata !== 'undefined') {
        navigator.mediaSession.metadata = new MediaMetadata({
          title,
          artist: 'Chetawani Safety Alert',
          album: 'Emergency Siren',
          artwork: [{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }],
        });
        navigator.mediaSession.setActionHandler('pause', () => { stopContinuousAlarmSiren(); onStop?.(); });
        navigator.mediaSession.setActionHandler('stop', () => { stopContinuousAlarmSiren(); onStop?.(); });
      }
      el.play().catch(() => {
        playCivilSiren(audioCtxRef);
      });
    } catch {
      playCivilSiren(audioCtxRef);
    }
  } else {
    playCivilSiren(audioCtxRef);
  }

  return () => stopContinuousAlarmSiren();
}

export function stopContinuousAlarmSiren() {
  try {
    if (_sirenAudioEl) {
      _sirenAudioEl.pause();
      _sirenAudioEl.currentTime = 0;
    }
  } catch {}
}

/** Plays a burst of dual-frequency civil defense attention signal (WebAudio backup + quick test). */
export function playCivilSiren(audioCtxRef) {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return false;
    let ctx = audioCtxRef?.current ?? _sharedAudioCtx;
    if (!ctx || ctx.state === 'closed') {
      ctx = new AudioCtx();
      _sharedAudioCtx = ctx;
    }
    if (audioCtxRef) audioCtxRef.current = ctx;
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});

    const now = ctx.currentTime;
    [0, 0.85, 1.7].forEach(offset => {
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();

      osc1.type = 'sawtooth';
      osc2.type = 'triangle';
      osc1.frequency.setValueAtTime(853, now + offset);
      osc2.frequency.setValueAtTime(960, now + offset);
      osc1.frequency.linearRampToValueAtTime(1040, now + offset + 0.55);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(2400, now + offset);

      gain.gain.setValueAtTime(0.01, now + offset);
      gain.gain.linearRampToValueAtTime(0.55, now + offset + 0.05);
      gain.gain.setValueAtTime(0.55, now + offset + 0.52);
      gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.65);

      osc1.connect(filter);
      osc2.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);

      osc1.start(now + offset);
      osc2.start(now + offset);
      osc1.stop(now + offset + 0.68);
      osc2.stop(now + offset + 0.68);
    });
    return _hasUserActivation || ctx.state === 'running';
  } catch {
    return false;
  }
}

export function testEmergencyHapticAndAudio() {
  primeAudioElementsSync();
  const vibOk = vibrateSOSBurst();
  const audioOk = playCivilSiren();
  return { vibOk, audioOk };
}
