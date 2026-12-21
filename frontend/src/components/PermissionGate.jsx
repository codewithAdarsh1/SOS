// components/PermissionGate.jsx — Prompts installed PWA / web users cleanly for Notification, Push, Siren & GPS permissions
import { useState } from 'react';
import { Bell, MapPin, SpeakerHigh, CheckCircle, WarningCircle, ArrowsClockwise } from '@phosphor-icons/react';
import { PrimaryButton } from './index.jsx';
import { primeAudioElementsSync, testEmergencyHapticAndAudio, triggerSwNotificationAlert } from '../utils/haptics.js';
import { enablePushNotifications, requestLocationPermission } from '../utils/permissions.js';
import api from '../api.js';
import { useAppState } from '../store.js';

export default function PermissionGate({ readiness, onRefreshReadiness, onBypass }) {
  const { state, dispatch, toast } = useAppState();
  const [busyNotify, setBusyNotify] = useState(false);
  const [busyGps, setBusyGps] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const notifyOk = readiness.notifyPerm === 'granted' && readiness.pushSubscribed;
  const gpsOk = readiness.geoPerm === 'granted';
  const audioOk = Boolean(state.device?.audioUnlocked || state.device?.audio_unlocked);

  const handleEnableNotificationsAndSiren = async () => {
    setErrorMsg('');
    // Must unlock WebAudio + HTML <audio> WAV loop synchronously inside user tap!
    primeAudioElementsSync();
    testEmergencyHapticAndAudio();
    setBusyNotify(true);
    try {
      await api.updateMe({ audioUnlocked: true }).catch(() => {});
      dispatch({ type: 'SET_DEVICE', payload: { ...(state.device ?? {}), audioUnlocked: true } });

      const res = await enablePushNotifications({ prompt: true });
      if (res.ok) {
        dispatch({ type: 'SET_DEVICE', payload: { ...(state.device ?? {}), permNotify: true, audioUnlocked: true } });
        triggerSwNotificationAlert({
          title: 'Chetawani Alarm Ready',
          body: 'Notifications & repeating alarm vibration are now enabled.',
          tag: 'chetawani-gate-ready',
          emergency: false,
        });
        toast('Notifications & alarm sound enabled!');
      } else {
        setErrorMsg(res.reason || 'Notification permission required for background alarms.');
      }
    } finally {
      setBusyNotify(false);
      await onRefreshReadiness?.();
    }
  };

  const handleEnableLocation = async () => {
    setErrorMsg('');
    primeAudioElementsSync();
    setBusyGps(true);
    try {
      const res = await requestLocationPermission();
      if (res.ok) {
        dispatch({ type: 'SET_LOCATION', payload: { lat: res.lat, lon: res.lon } });
        dispatch({ type: 'SET_DEVICE', payload: { ...(state.device ?? {}), cellLat: res.lat, cellLon: res.lon } });
        await api.updateCell(res.lat, res.lon).catch(() => {});
        api.getGeoContext(res.lat, res.lon).then(g => dispatch({ type: 'SET_GEO_CONTEXT', payload: g })).catch(() => {});
        toast('GPS location enabled!');
      } else {
        setErrorMsg(res.reason || 'Location access is required for nearby shelters & local warnings.');
      }
    } finally {
      setBusyGps(false);
      await onRefreshReadiness?.();
    }
  };

  const anyDenied = readiness.notifyPerm === 'denied' || readiness.geoPerm === 'denied';

  return (
    <div style={{ minHeight: '100dvh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px 16px', background: 'var(--color-eggshell)' }}>
      <div style={{ width: '100%', maxWidth: 480, display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span className="brand-wordmark">
            <span className="brand-dot" />
            <span>Chetawani</span>
          </span>
          <span className="mono" style={{ fontSize: 11, color: 'var(--color-smoke)' }}>ALERT PERMISSIONS</span>
        </div>

        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div>
            <h1 style={{ fontSize: 'clamp(1.45rem, 5vw, 1.9rem)', marginBottom: 6 }}>
              Turn on Emergency Alarms
            </h1>
            <p style={{ fontSize: '0.9rem', margin: 0 }}>
              Chetawani needs Notification & GPS permissions so emergency alerts ring, vibrate, and show nearby shelters.
            </p>
          </div>

          {readiness.iosNeedsInstall && (
            <div className="card-elevated tier-warning" style={{ padding: 12, fontSize: '0.85rem' }}>
              On iPhone/iPad: tap Chrome/Safari <strong>Share → Add to Home Screen</strong> first, then open the Chetawani icon on your Home Screen to enable push alarms.
            </div>
          )}

          {/* Step 1: Notifications + Siren Audio */}
          <div className="card-elevated" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
                <Bell size={18} weight="fill" color={notifyOk ? 'var(--safe)' : 'var(--warning)'} />
                <span>Notifications & Alarm Sound</span>
              </div>
              {notifyOk && audioOk
                ? <CheckCircle size={18} weight="fill" color="var(--safe)" />
                : <WarningCircle size={18} weight="fill" color="var(--warning)" />}
            </div>
            <p style={{ fontSize: '0.825rem', margin: 0 }}>
              {notifyOk
                ? 'Active — repeating push alarms & siren unlocked.'
                : readiness.notifyPerm === 'denied'
                  ? 'Blocked by phone/browser — open Site Settings → Notifications → Allow.'
                  : 'Required so warnings wake & vibrate your phone even when minimized or locked.'}
            </p>
            {(!notifyOk || !audioOk) && (
              <PrimaryButton loading={busyNotify} onClick={handleEnableNotificationsAndSiren}>
                <SpeakerHigh size={17} weight="fill" />
                {readiness.notifyPerm === 'granted' ? 'Activate Push & Siren' : 'Allow Notifications & Siren'}
              </PrimaryButton>
            )}
          </div>

          {/* Step 2: GPS Location */}
          <div className="card-elevated" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
                <MapPin size={18} weight="fill" color={gpsOk ? 'var(--safe)' : 'var(--warning)'} />
                <span>GPS Location</span>
              </div>
              {gpsOk
                ? <CheckCircle size={18} weight="fill" color="var(--safe)" />
                : <WarningCircle size={18} weight="fill" color="var(--warning)" />}
            </div>
            <p style={{ fontSize: '0.825rem', margin: 0 }}>
              {gpsOk
                ? 'Active — matched to local Nepal DHM river gauges, weather, and nearby shelters.'
                : readiness.geoPerm === 'denied'
                  ? 'Blocked by phone/browser — open Site Settings → Location → Allow.'
                  : 'Matches official alerts, earthquakes, and nearest evacuation paths around you.'}
            </p>
            {!gpsOk && (
              <button type="button" className="btn btn-secondary" disabled={busyGps} onClick={handleEnableLocation}>
                <MapPin size={17} weight="fill" />
                {busyGps ? 'Requesting GPS…' : 'Allow GPS Location'}
              </button>
            )}
          </div>

          {errorMsg && (
            <div className="tier-warning" style={{ padding: '10px 12px', borderRadius: 12, fontSize: '0.84rem' }}>
              {errorMsg}
            </div>
          )}

          {anyDenied && (
            <div style={{ fontSize: '0.8rem', color: 'var(--color-smoke)', lineHeight: 1.45 }}>
              <strong>How to unblock on Android Chrome:</strong> tap the lock/tune icon next to the URL (or Chrome ⋮ → Settings → Site settings) → turn ON <em>Notifications</em> & <em>Location</em> → tap Re-check below.
            </div>
          )}

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', paddingTop: 4 }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={onRefreshReadiness}>
              <ArrowsClockwise size={14} />
              Re-check
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={onBypass}>
              {notifyOk && gpsOk ? 'Enter Chetawani →' : 'Continue anyway'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
