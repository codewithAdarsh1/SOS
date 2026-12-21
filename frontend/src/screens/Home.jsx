// screens/Home.jsx — Dynamic GPS-aware Citizen Safety Home + Panic-Proof SOS / Personal Danger UX
import { useState, useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Megaphone, WifiSlash, NavigationArrow, BellRinging,
  ShieldCheck, ArrowRight, Users, Sparkle, Bell, MapPin, SpeakerHigh,
} from '@phosphor-icons/react';
import { useAppState } from '../store.js';
import { SafeButton, HelpButton, AlertBanner, OrbVisual, StatusPill } from '../components/index.jsx';
import api from '../api.js';
import { useNavigate } from 'react-router-dom';
import AlarmScreen from '../components/AlarmScreen.jsx';
import {
  haversineMetres, formatDistance, compassDirection, localizedName, resolveAlertCopy,
} from '../utils/alerts.js';
import {
  vibrateTick, vibrateConfirm, vibrateSOSBurst,
  primeAudioElementsSync, testEmergencyHapticAndAudio, triggerSwNotificationAlert,
} from '../utils/haptics.js';
import { enablePushNotifications, getLocationPermissionState, getPushStatus, requestLocationPermission } from '../utils/permissions.js';

export default function Home() {
  const { t, i18n } = useTranslation();
  const { state, dispatch, toast } = useAppState();
  const navigate = useNavigate();
  const [sosCountdown, setSosCountdown] = useState(null);
  const [sosTimer, setSosTimer] = useState(null);
  const [sosSending, setSosSending] = useState(false);
  const [helpTarget, setHelpTarget] = useState(() => localStorage.getItem('helpNotifyTarget') || 'family_and_police');
  const [helpKind, setHelpKind] = useState('disaster_sos'); // 'disaster_sos' | 'personal_danger'
  const [helpNote, setHelpNote] = useState('');
  const [helpSilent, setHelpSilent] = useState(false);
  const [activeSentTarget, setActiveSentTarget] = useState(() => localStorage.getItem('activeHelpTarget') || 'family_and_police');
  const sosOptsRef = useRef({ target: helpTarget, kind: helpKind, note: helpNote, silent: helpSilent });
  sosOptsRef.current = { target: helpTarget, kind: helpKind, note: helpNote, silent: helpSilent };
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [aiAdvice, setAiAdvice] = useState(null);
  const [loadingAdvice, setLoadingAdvice] = useState(false);
  const [pushReady, setPushReady] = useState(() => typeof Notification !== 'undefined' && Notification.permission === 'granted');
  const [geoPerm, setGeoPerm] = useState('unknown');
  const [permDismissed, setPermDismissed] = useState(() => sessionStorage.getItem('chetawaniPermDismissed') === '1');

  useEffect(() => {
    getPushStatus().then(s => setPushReady(s.permission === 'granted' && s.subscribed)).catch(() => {});
    getLocationPermissionState().then(setGeoPerm).catch(() => {});
  }, []);

  const handleEnablePushBanner = async () => {
    primeAudioElementsSync();
    const res = await enablePushNotifications({ prompt: true });
    if (res.ok) {
      setPushReady(Boolean(res.subscribed));
      dispatch({ type: 'SET_DEVICE', payload: { ...(state.device ?? {}), permNotify: true } });
      triggerSwNotificationAlert({
        title: 'Chetawani Alerts Armed',
        body: 'Alerts will vibrate & notify your phone even when closed.',
        tag: 'chetawani-armed',
        emergency: false,
      });
      toast(t('readiness.notifications.ok'));
    } else {
      toast(res.reason || 'Could not enable notifications.', 5500);
    }
  };

  const handleEnableLocationBanner = async () => {
    const res = await requestLocationPermission();
    if (res.ok) {
      setGeoPerm('granted');
      dispatch({ type: 'SET_LOCATION', payload: { lat: res.lat, lon: res.lon } });
      dispatch({ type: 'SET_DEVICE', payload: { ...(state.device ?? {}), cellLat: res.lat, cellLon: res.lon } });
      await api.updateCell(res.lat, res.lon).catch(() => {});
      api.getGeoContext(res.lat, res.lon).then(g => dispatch({ type: 'SET_GEO_CONTEXT', payload: g })).catch(() => {});
      toast(t('readiness.location.ok'));
    } else {
      getLocationPermissionState().then(setGeoPerm).catch(() => {});
      toast(res.reason || 'Could not enable GPS location.', 5500);
    }
  };

  const handleUnlockAudioBanner = async () => {
    testEmergencyHapticAndAudio();
    await api.updateMe({ audioUnlocked: true }).catch(() => {});
    dispatch({ type: 'SET_DEVICE', payload: { ...(state.device ?? {}), audioUnlocked: true } });
    toast(t('readiness.audio.ok'));
  };

  const selectHelpTarget = (next) => {
    setHelpTarget(next);
    try { localStorage.setItem('helpNotifyTarget', next); } catch {}
  };

  useEffect(() => {
    const on = () => setIsOnline(true);
    const off = () => setIsOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);

  const dismissedIds = state.dismissedAlertIds ?? [];
  const activeEmergency = state.activeAlerts.find(
    a => a.tier === 'emergency' && a.status !== 'cancelled' && !dismissedIds.includes(a.id ?? a.alertId)
  );

  const handleSafe = async () => {
    vibrateConfirm();
    clearInterval(sosTimer);
    setSosTimer(null);
    setSosCountdown(null);
    try { localStorage.removeItem('activeHelpTarget'); } catch {}
    // Persist safe status & alert dismissal globally across tab navigation immediately
    dispatch({ type: 'SET_MY_STATUS', payload: { state: 'safe' } });
    if (state.device?.id) dispatch({ type: 'REMOVE_SOS_EVENT', payload: state.device.id });
    for (const a of state.activeAlerts) {
      if (a.tier === 'emergency') dispatch({ type: 'DISMISS_ALERT', payload: a.id ?? a.alertId });
    }
    try {
      const res = await api.updateStatus({ state: 'safe' });
      dispatch({ type: 'SET_MY_STATUS', payload: { state: 'safe', updatedAt: res.updatedAt } });
      const topAlert = state.activeAlerts[0];
      if (topAlert) api.ackAlert(topAlert.id ?? topAlert.alertId, 'safe').catch(() => {});
      toast(t('home.safe.sent'));
    } catch {
      toast(t('error.generic'));
    }
  };

  const handleHelpPress = () => {
    vibrateTick();
    let n = 5;
    setSosCountdown(n);
    const timer = setInterval(() => {
      n--;
      setSosCountdown(n);
      if (n > 0) vibrateTick();
      if (n <= 0) {
        clearInterval(timer);
        setSosTimer(null);
        setSosCountdown(null);
        doSendSOS();
      }
    }, 1000);
    setSosTimer(timer);
  };

  const sendHelpNow = () => {
    clearInterval(sosTimer);
    setSosTimer(null);
    setSosCountdown(null);
    doSendSOS();
  };

  const cancelSOS = () => {
    clearInterval(sosTimer);
    setSosTimer(null);
    setSosCountdown(null);
  };

  const doSendSOS = async (overrideTarget) => {
    const opts = sosOptsRef.current;
    const chosenTarget = overrideTarget || opts.target || 'family_and_police';
    if (!opts.silent) {
      vibrateSOSBurst();
      if (state.device?.audioUnlocked) playCivilSiren();
    } else {
      vibrateConfirm();
    }
    setSosSending(true);
    try {
      const pos = await new Promise((resolve, reject) =>
        navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 4500 })
      ).catch(() => null);
      const lat = pos?.coords.latitude ?? state.location?.lat ?? state.device?.cellLat ?? 27.7172;
      const lon = pos?.coords.longitude ?? state.location?.lon ?? state.device?.cellLon ?? 85.3240;
      const res = await api.sendSOS({
        lat,
        lon,
        kind: opts.kind,
        notifyTarget: chosenTarget,
        silent: opts.silent,
        message: opts.note?.trim() || (opts.kind === 'personal_danger' ? 'Personal danger — help needed' : 'SOS help requested'),
      });
      setActiveSentTarget(chosenTarget);
      try { localStorage.setItem('activeHelpTarget', chosenTarget); } catch {}
      dispatch({ type: 'SET_MY_STATUS', payload: { state: 'need_help' } });
      setHelpNote('');
      const msg = chosenTarget === 'family'
        ? `Private help alert sent to Family only (${res.notifiedFamily ?? 0} notified; Police NOT alerted).`
        : chosenTarget === 'police'
          ? `Help alert sent to Police / Responders only (${res.notifiedStaff ?? 0}).`
          : `Help alert sent to Family (${res.notifiedFamily ?? 0}) & Police (${res.notifiedStaff ?? 0}).`;
      toast(msg, 6000);
    } catch {
      toast(t('error.generic'));
    }
    setSosSending(false);
  };

  // Use real location & dynamic nearby Safe Places (Overpass + DB verified)
  const myLat = state.location?.lat ?? state.device?.cellLat ?? 27.7172;
  const myLon = state.location?.lon ?? state.device?.cellLon ?? 85.3240;
  const allSafePoints = useMemo(() => {
    const dynamic = state.geoContext?.safePoints ?? [];
    if (dynamic.length > 0) return dynamic;
    return (state.bootstrap?.safePoints ?? [])
      .map(sp => ({ ...sp, dist: haversineMetres(myLat, myLon, sp.lat, sp.lon) }))
      .filter(sp => sp.dist <= 35000);
  }, [state.geoContext?.safePoints, state.bootstrap?.safePoints, myLat, myLon]);

  const nearestSafe = useMemo(() => {
    if (!allSafePoints.length) return null;
    return allSafePoints
      .map(sp => ({ ...sp, dist: haversineMetres(myLat, myLon, sp.lat, sp.lon) }))
      .sort((a, b) => a.dist - b.dist)[0];
  }, [allSafePoints, myLat, myLon]);

  const areaLabel = useMemo(() => {
    if (state.geoContext?.area) {
      return localizedName(state.geoContext.area, i18n.language);
    }
    return 'Locating area…';
  }, [state.geoContext?.area, i18n.language]);

  const fetchAdvice = async () => {
    setLoadingAdvice(true);
    try {
      const hazard = state.activeAlerts[0]?.hazard ?? 'flood';
      const data = await api.aiSafetyAdvice({
        areaName: areaLabel,
        hazard,
        nearestSafeName: nearestSafe ? localizedName(nearestSafe, i18n.language) : undefined,
        distanceText: nearestSafe ? formatDistance(nearestSafe.dist) : undefined,
      });
      setAiAdvice(data);
    } catch {
      toast(t('error.generic'));
    }
    setLoadingAdvice(false);
  };

  if (activeEmergency) {
    return (
      <AlarmScreen
        alert={activeEmergency}
        onDismiss={() => dispatch({ type: 'DISMISS_ALERT', payload: activeEmergency.id ?? activeEmergency.alertId })}
      />
    );
  }

  const hasActiveAlert = state.activeAlerts.length > 0;
  const templates = state.bootstrap?.templates ?? [];
  const leadAlertCopy = hasActiveAlert ? resolveAlertCopy(state.activeAlerts[0], templates, i18n.language) : null;
  const tel = state.geoContext?.telemetry ?? state.bootstrap?.latestDigest?.signals ?? { D: 0, rain3h: 0, forecastRain6h: 0, windMaxKmh: 0, maxMag: 0 };
  const evacPlan = state.geoContext?.evacuationPlan ?? null;
  const otherFamilyMembers = state.family.flatMap(c => c.members ?? []).filter(m => m.device_id !== state.device?.id);
  const dangerFamilyMembers = otherFamilyMembers.filter(
    m => m.state === 'need_help' || m.state === 'evacuating' || (m.activeAlertsNearby?.length ?? 0) > 0
  );
  const familyCount = otherFamilyMembers.length;
  const hasRealLocation = geoPerm === 'granted' || (geoPerm === 'unknown' && Boolean(state.location?.lat || state.device?.cellLat || state.device?.cell_lat));
  const audioUnlocked = Boolean(state.device?.audioUnlocked || state.device?.audio_unlocked);
  const needsSetup = !permDismissed && (!pushReady || !hasRealLocation || !audioUnlocked);

  return (
    <div className="screen" style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {!isOnline && (
        <div className="card tier-watch" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 18px' }}>
          <WifiSlash size={18} />
          <span style={{ fontSize: '0.875rem', fontWeight: 500 }}>{t('home.offline')}</span>
        </div>
      )}

      {needsSetup && (
        <div className="card-elevated" style={{ padding: '14px 18px', display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <span className="mono" style={{ fontSize: 11, fontWeight: 600, color: 'var(--warning)', textTransform: 'uppercase' }}>
              Phone Alert Setup Needed
            </span>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ minHeight: 28, padding: '0 8px', fontSize: 12 }}
              onClick={() => { sessionStorage.setItem('chetawaniPermDismissed', '1'); setPermDismissed(true); }}
            >
              Later
            </button>
          </div>
          <p style={{ fontSize: '0.85rem', margin: 0, color: 'var(--color-graphite)' }}>
            Enable notifications so alerts wake & vibrate your locked phone, and share GPS for your exact district:
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {!pushReady && (
              <button type="button" className="btn btn-primary btn-sm" onClick={handleEnablePushBanner}>
                <Bell size={15} weight="fill" />
                Allow Notifications
              </button>
            )}
            {!hasRealLocation && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={handleEnableLocationBanner}>
                <MapPin size={15} weight="fill" />
                Allow GPS
              </button>
            )}
            {!audioUnlocked && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={handleUnlockAudioBanner}>
                <SpeakerHigh size={15} weight="fill" />
                Unlock Siren
              </button>
            )}
          </div>
        </div>
      )}

      {/* Editorial Hero Panel (Unboxed clean layout) */}
      <section className="card-hero hero-panel">
        <div className="hero-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
            <span className={`pill ${hasActiveAlert ? 'pill-evacuating' : 'pill-safe'}`}>
              <span style={{ width: 7, height: 7, borderRadius: 9999, background: 'currentColor' }} />
              {hasActiveAlert ? t('home.status.alert') : t('home.status.safe')}
            </span>
            <span className="mono" style={{ color: 'var(--color-graphite)', fontSize: '0.78rem' }}>
              {areaLabel}
            </span>
          </div>

          <h1 style={{ fontSize: 'var(--text-display)', marginBottom: 8 }}>
            {hasActiveAlert ? leadAlertCopy?.headline : t('home.status.safe')}
          </h1>

          <p style={{ maxWidth: 480, fontSize: '0.9375rem', marginBottom: 0 }}>
            {hasActiveAlert
              ? (leadAlertCopy?.action || t('alert.community_disclaimer'))
              : t('home.status.safe_sub')}
          </p>
        </div>

        <div className="hero-orb-col">
          <OrbVisual size={132} alert={hasActiveAlert} />
          <span className="mono hero-orb-time">
            {t('home.last_checked', { time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) })}
          </span>
        </div>

        <div className="hero-meta-flow">
          <span className="hero-meta-item">{myLat.toFixed(4)}° N, {myLon.toFixed(4)}° E</span>
          <span className="hero-meta-item">RAIN 3H {Number(tel.rain3h ?? 0).toFixed(1)}mm</span>
          <span className="hero-meta-item">NEXT 6H {Number(tel.forecastRain6h ?? 0).toFixed(1)}mm</span>
          <span className="hero-meta-item">WIND {Math.round(tel.windMaxKmh ?? 0)}km/h</span>
          <span className="hero-meta-item">QUAKE M{Number(tel.maxMag ?? 0).toFixed(1)}</span>
          {tel.terrain && (
            <span className="hero-meta-item hero-meta-item-wrap">
              ELEV {tel.terrain.elevationM}m · SLOPE {tel.terrain.slopeDeg}° ({tel.terrain.terrainClass})
            </span>
          )}
          {tel.riverDischargeMax != null && (
            <span
              className="hero-meta-item"
              style={tel.riverFloodRisk ? { color: 'var(--emergency)', fontWeight: 700 } : undefined}
            >
              RIVER {tel.riverDischargeMax}m³/s{tel.riverFloodRisk ? ' ⚠' : ''}
            </span>
          )}
          {tel.dhmRiver && (
            <span
              className="hero-meta-item hero-meta-item-wrap"
              style={tel.dhmRiver.aboveWarning ? { color: 'var(--emergency)', fontWeight: 700 } : undefined}
            >
              DHM {tel.dhmRiver.station} {tel.dhmRiver.waterLevelM}m ({tel.dhmRiver.aboveWarning ? 'ABOVE WARN' : 'Safe'})
            </span>
          )}
          {(tel.govAlerts?.length ?? 0) > 0 && (
            <span className="hero-meta-item hero-meta-item-wrap" style={{ color: 'var(--emergency)', fontWeight: 700 }}>
              GOV ALERT: {tel.govAlerts[0].title}
            </span>
          )}
          {Number(tel.activeFires ?? 0) > 0 && (
            <span className="hero-meta-item" style={{ color: '#e05a00', fontWeight: 700 }}>
              🔥 {tel.activeFires} wildfire event{tel.activeFires > 1 ? 's' : ''}
            </span>
          )}
          {tel.gdacsAlert && tel.gdacsAlert.level !== 'green' && (
            <span
              className="hero-meta-item"
              style={{ color: tel.gdacsAlert.level === 'red' ? '#c00' : '#c47000', fontWeight: 700 }}
            >
              GDACS {tel.gdacsAlert.level.toUpperCase()}
            </span>
          )}
          <span className="hero-meta-item">{allSafePoints.length} {t('map.safe_points').toLowerCase()}</span>
        </div>

        <div className="mono hero-foot-meta">
          <span>
            {t('home.last_checked', { time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) })}
          </span>
        </div>
      </section>

      {/* Family Member in Danger / Emergency Location Alert */}
      {dangerFamilyMembers.map(m => {
        const dist = (m.lat != null && m.lon != null) ? haversineMetres(myLat, myLon, m.lat, m.lon) : null;
        return (
          <div key={m.device_id} className="card-elevated tier-emergency" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <strong style={{ fontSize: '1.05rem' }}>
                {m.dangerKind === 'personal_danger' ? 'PERSONAL DANGER: ' : 'FAMILY IN DANGER: '}
                {m.name || 'Family member'} ({m.state === 'need_help' ? 'SOS' : m.state.toUpperCase()})
              </strong>
              {m.status_at && (
                <span className="mono" style={{ fontSize: 12 }}>
                  {new Date(m.status_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
              )}
            </div>
            <div className="mono" style={{ fontSize: 12 }}>
              {m.areaName ? `Area: ${m.areaName}` : 'Location captured'}
              {m.lat != null ? ` (${Number(m.lat).toFixed(4)}, ${Number(m.lon).toFixed(4)})` : ''}
              {dist != null ? ` · ${formatDistance(dist)} ${compassDirection(myLat, myLon, m.lat, m.lon)} from you` : ''}
            </div>
            {m.message && <div style={{ fontSize: '0.9rem' }}>Message: “{m.message}”</div>}
            {m.nearestSafe && (
              <div className="mono" style={{ fontSize: 12 }}>
                Nearest refuge to them: {m.nearestSafe.name} ({formatDistance(m.nearestSafe.distM)})
              </div>
            )}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {m.lat != null && (
                <button
                  className="btn btn-primary btn-sm"
                  onClick={() => navigate(`/map?focusLat=${m.lat}&focusLon=${m.lon}&focusName=${encodeURIComponent(m.name || 'Family member')}`)}
                >
                  Track {m.name || 'Family'} on Map →
                </button>
              )}
              <button className="btn btn-secondary btn-sm" onClick={() => navigate('/family')}>
                Full Family Details
              </button>
            </div>
          </div>
        );
      })}

      {/* Active user SOS banner with exact audience visibility & 1-tap escalate / mark safe */}
      {state.myStatus === 'need_help' && (
        <div className="card-elevated tier-emergency" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <strong>{t('home.status.need_help')}</strong>
            <div style={{ fontSize: '0.875rem', opacity: 0.92 }}>
              {activeSentTarget === 'family'
                ? 'Sent privately to your Family Circle ONLY (Police NOT notified). Tap safe when okay.'
                : activeSentTarget === 'police'
                  ? 'Sent directly to Police / Responders ONLY (Family NOT notified).'
                  : 'Family Circle & Police / Responders can see your SOS pin. Mark safe when resolved.'}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {activeSentTarget === 'family' && (
              <button
                className="btn btn-help btn-sm"
                onClick={() => doSendSOS('family_and_police')}
                disabled={sosSending}
              >
                Also Alert Police Now
              </button>
            )}
            <button className="btn btn-safe btn-sm" onClick={handleSafe}>
              <ShieldCheck size={16} weight="fill" />
              {t('home.safe_btn')}
            </button>
          </div>
        </div>
      )}

      {/* Pending Family Join Requests */}
      {state.pendingRequests.map(req => (
        <div key={req.requesterId} className="card-elevated" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12, borderColor: 'var(--safe-border)', background: 'var(--safe-bg)' }}>
          <div>
            <div style={{ fontWeight: 600, color: 'var(--safe)' }}>
              {t('family.join_request', { name: req.requesterName })}
            </div>
            {req.circleName && <div className="mono" style={{ color: 'var(--color-graphite)', fontSize: 12 }}>{req.circleName}</div>}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              className="btn btn-primary btn-sm"
              onClick={async () => {
                await api.acceptMember(req.circleId, req.requesterId).catch(() => {});
                dispatch({ type: 'REMOVE_JOIN_REQUEST', payload: req.requesterId });
                api.getFamily().then(f => dispatch({ type: 'SET_FAMILY', payload: f.circles ?? [] })).catch(() => {});
              }}
            >
              {t('family.add.yes')}
            </button>
            <button className="btn btn-secondary btn-sm" onClick={() => dispatch({ type: 'REMOVE_JOIN_REQUEST', payload: req.requesterId })}>
              {t('family.add.no')}
            </button>
          </div>
        </div>
      ))}

      {/* Active Alerts List */}
      {hasActiveAlert && (
        <section style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {state.activeAlerts.map(alert => (
            <AlertBanner
              key={alert.id ?? alert.alertId}
              alert={alert}
              onClick={() => navigate(`/alert/${alert.id ?? alert.alertId}`)}
            />
          ))}
        </section>
      )}

      {/* Interactive 5s Help Countdown Sheet — Switch Family Only vs Family+Police OR Send Now in 1 tap */}
      {sosCountdown !== null && (
        <div className="card-elevated tier-emergency" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <h3 style={{ color: 'var(--emergency)', margin: 0 }}>
              {t('home.sos.countdown', { n: sosCountdown })}
            </h3>
            <span className="mono" style={{ fontSize: 11, fontWeight: 700 }}>
              TARGET: {helpTarget === 'family' ? 'FAMILY ONLY (NO POLICE)' : helpTarget === 'police' ? 'POLICE ONLY' : 'FAMILY + POLICE'}
            </span>
          </div>

          <div className="target-grid">
            {[
              { key: 'family', label: 'Family Only' },
              { key: 'family_and_police', label: 'Family + Police' },
              { key: 'police', label: 'Police Only' },
            ].map(opt => (
              <button
                key={opt.key}
                type="button"
                className={`btn btn-chip ${helpTarget === opt.key ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => selectHelpTarget(opt.key)}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {[
              { label: 'Disaster / Trapped', kind: 'disaster_sos', text: 'Disaster emergency — help needed' },
              { label: 'Personal Danger / Unsafe', kind: 'personal_danger', text: 'Personal safety threat — someone following / unsafe' },
              { label: 'Medical Help', kind: 'personal_danger', text: 'Urgent medical assistance needed' },
            ].map(p => (
              <button
                key={p.label}
                type="button"
                className={`btn btn-sm ${helpNote === p.text ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => { setHelpKind(p.kind); setHelpNote(p.text); }}
              >
                {p.label}
              </button>
            ))}
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.875rem', cursor: 'pointer' }}>
            <input type="checkbox" checked={helpSilent} onChange={e => setHelpSilent(e.target.checked)} style={{ accentColor: '#000' }} />
            <span>Silent send (no siren/vibration on this phone)</span>
          </label>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-help btn-sm" style={{ flex: 1 }} onClick={sendHelpNow}>
              Send Now to {helpTarget === 'family' ? 'Family Only' : helpTarget === 'police' ? 'Police Only' : 'Family + Police'}
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={cancelSOS}>
              {t('home.sos.cancel')}
            </button>
          </div>
        </div>
      )}
      {sosSending && (
        <div className="card tier-emergency" style={{ textAlign: 'center' }}>
          <span className="spinner" style={{ marginRight: 8 }} />
          <span style={{ fontWeight: 500 }}>{t('home.sos.sending')}</span>
        </div>
      )}

      {/* Split Editorial Action Grid */}
      <div className="bento-grid bento-grid-2">
        <div className="card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <h3>{t('home.my_status')}</h3>
            <StatusPill state={state.myStatus} />
          </div>

          <div className="btn-pair-grid">
            <SafeButton onClick={handleSafe} />
            <HelpButton onClick={handleHelpPress} disabled={sosCountdown !== null || sosSending} />
          </div>

          {/* Fast 1-tap default recipient selector for "I need help" — zero nested box clutter */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 10, borderTop: '1px solid var(--color-stone)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span className="mono" style={{ fontSize: 11, color: 'var(--color-smoke)' }}>WHO "I NEED HELP" NOTIFIES:</span>
              <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, color: 'var(--color-graphite)', cursor: 'pointer' }}>
                <input type="checkbox" checked={helpSilent} onChange={e => setHelpSilent(e.target.checked)} style={{ accentColor: '#000' }} />
                Silent
              </label>
            </div>
            <div className="target-grid">
              {[
                { key: 'family', label: 'Family Only' },
                { key: 'family_and_police', label: 'Family + Police' },
                { key: 'police', label: 'Police Only' },
              ].map(opt => (
                <button
                  key={opt.key}
                  type="button"
                  className={`btn btn-chip ${helpTarget === opt.key ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => selectHelpTarget(opt.key)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <button className="btn btn-secondary" onClick={() => navigate('/report')}>
            <Megaphone size={18} />
            {t('home.report_btn')}
          </button>
        </div>

        {/* Dynamic Local Safe Place & Quick Cards */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div
            className="card card-interactive"
            style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 12 }}
            onClick={() => navigate('/map')}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span className="mono" style={{ color: 'var(--color-smoke)', textTransform: 'uppercase' }}>
                {t('home.nearest_safe')} · {nearestSafe?.source === 'osm' ? 'LIVE OSM' : 'VERIFIED'}
              </span>
              <NavigationArrow size={18} />
            </div>

            {nearestSafe ? (
              <div>
                <h3 style={{ fontSize: '1.25rem', marginBottom: 4 }}>
                  {localizedName(nearestSafe, i18n.language)}
                </h3>
                <div className="mono" style={{ color: 'var(--safe)', display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  <span>{formatDistance(nearestSafe.dist)}</span>
                  <span>·</span>
                  <span>{compassDirection(myLat, myLon, nearestSafe.lat, nearestSafe.lon)}</span>
                  <span>·</span>
                  <span>{nearestSafe.kind}</span>
                </div>
              </div>
            ) : (
              <p style={{ fontSize: '0.9rem' }}>{t('map.route.fallback')}</p>
            )}

            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.875rem', fontWeight: 500, color: 'var(--color-ink)' }}>
              <span>{t('home.open_map')}</span>
              <ArrowRight size={15} />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div className="card card-interactive" style={{ padding: 18 }} onClick={() => navigate('/family')}>
              <Users size={20} style={{ marginBottom: 8 }} />
              <div style={{ fontWeight: 500, fontSize: '0.95rem' }}>{t('nav.family')}</div>
              <div className="mono" style={{ color: 'var(--color-smoke)' }}>{familyCount} connected</div>
            </div>
            <div className="card card-interactive" style={{ padding: 18 }} onClick={() => navigate('/alerts')}>
              <BellRinging size={20} style={{ marginBottom: 8 }} />
              <div style={{ fontWeight: 500, fontSize: '0.95rem' }}>{t('home.recent_alerts')}</div>
              <div className="mono" style={{ color: 'var(--color-smoke)' }}>{state.activeAlerts.length} nearby</div>
            </div>
          </div>
        </div>
      </div>

      {/* AI Full Safety Check & Auto-Suggested Evacuation Plan */}
      <section className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Sparkle size={18} weight="fill" />
            <h3>AI Evacuation & Full Safety Check — {areaLabel}</h3>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {evacPlan?.recommendedPointId && (
              <button
                className="btn btn-primary btn-sm"
                onClick={() => navigate(`/map?pointId=${encodeURIComponent(evacPlan.recommendedPointId)}`)}
              >
                Route to AI Shelter →
              </button>
            )}
            <button className="btn btn-secondary btn-sm" onClick={fetchAdvice} disabled={loadingAdvice}>
              {loadingAdvice ? <span className="spinner" /> : <Sparkle size={14} />}
              <span>{aiAdvice ? 'Refresh AI tips' : 'Ask AI for detailed steps'}</span>
            </button>
          </div>
        </div>

        {evacPlan && (
          <div className={`card-elevated ${evacPlan.safetyStatus === 'evacuate' ? 'tier-emergency' : evacPlan.safetyStatus === 'caution' ? 'tier-warning' : ''}`} style={{ padding: 16 }}>
            <div className="mono" style={{ fontSize: 11, color: 'var(--color-smoke)', marginBottom: 4 }}>
              AI MONITOR ({evacPlan.source?.toUpperCase()}) · STATUS: {evacPlan.safetyStatus?.toUpperCase()} · RECOMMENDED SHELTER: {evacPlan.recommendedPointName}
            </div>
            <p style={{ color: 'var(--color-ink)', fontWeight: 500, marginBottom: 6 }}>{evacPlan.aiSafetyCheck}</p>
            <p style={{ fontSize: '0.88rem', color: 'var(--color-graphite)', marginBottom: 8 }}>{evacPlan.whyThisShelter}</p>
            {(evacPlan.evacuationSteps ?? []).length > 0 && (
              <ul style={{ paddingLeft: 20, display: 'flex', flexDirection: 'column', gap: 3, color: 'var(--color-graphite)', fontSize: '0.875rem' }}>
                {evacPlan.evacuationSteps.map((st, idx) => <li key={idx}>{st}</li>)}
              </ul>
            )}
          </div>
        )}

        {aiAdvice && (
          <div className="card-elevated" style={{ padding: 16 }}>
            <div className="mono" style={{ fontSize: 11, color: 'var(--color-ash)', marginBottom: 6 }}>
              SOURCE: {aiAdvice.source?.toUpperCase()} ({aiAdvice.model})
            </div>
            <p style={{ color: 'var(--color-ink)', marginBottom: 8, fontWeight: 500 }}>{aiAdvice.summary}</p>
            <ul style={{ paddingLeft: 20, display: 'flex', flexDirection: 'column', gap: 4, color: 'var(--color-graphite)', fontSize: '0.9rem' }}>
              {(aiAdvice.tips ?? []).map((tip, idx) => <li key={idx}>{tip}</li>)}
            </ul>
          </div>
        )}
      </section>

      <p className="mono" style={{ textAlign: 'center', color: 'var(--color-ash)', fontSize: 12, paddingTop: 4 }}>
        {t('app.disclaimer')}
      </p>
    </div>
  );
}
