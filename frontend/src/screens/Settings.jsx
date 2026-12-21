// screens/Settings.jsx — Pure Citizen Settings (Readiness w/ real Siren+SOS + Lock-screen Push Test, Language, Privacy)
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import { Bell, SpeakerHigh, MapPin, DeviceMobile, CheckCircle, WarningCircle, ShieldCheck } from '@phosphor-icons/react';
import { useAppState } from '../store.js';
import { SecondaryButton } from '../components/index.jsx';
import api from '../api.js';
import { primeAudioElementsSync, testEmergencyHapticAndAudio, triggerSwNotificationAlert } from '../utils/haptics.js';
import { enablePushNotifications, getLocationPermissionState, getPushStatus, requestLocationPermission, isStandalonePwa } from '../utils/permissions.js';

export default function Settings() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { state, dispatch, toast } = useAppState();
  const [pushReady, setPushReady] = useState(false);
  const [geoPerm, setGeoPerm] = useState('unknown');
  const [testingPush, setTestingPush] = useState(false);
  const [canInstall, setCanInstall] = useState(() => Boolean(window.__chetawaniInstallPrompt));

  useEffect(() => {
    getPushStatus().then(s => setPushReady(s.permission === 'granted' && s.subscribed)).catch(() => {});
    getLocationPermissionState().then(setGeoPerm).catch(() => {});
    const onInstallReady = () => setCanInstall(Boolean(window.__chetawaniInstallPrompt));
    window.addEventListener('chetawani-install-ready', onInstallReady);
    return () => window.removeEventListener('chetawani-install-ready', onInstallReady);
  }, []);

  const setTextSize = (size) => {
    localStorage.setItem('textSize', size);
    dispatch({ type: 'SET_TEXT_SIZE', payload: size });
  };

  const togglePref = (key, storageKey, actionType) => {
    const nextVal = !state[key];
    localStorage.setItem(storageKey, String(nextVal));
    dispatch({ type: actionType, payload: nextVal });
  };

  const changeLanguage = (lang) => {
    i18n.changeLanguage(lang);
    api.updateMe({ lang }).catch(() => {});
  };

  const handleDeleteAccount = async () => {
    if (!window.confirm(t('settings.privacy.delete.confirm'))) return;
    try {
      await api.deleteMe();
      localStorage.clear();
      window.location.href = '/';
    } catch {
      toast(t('error.generic'));
    }
  };

  const handleExport = async () => {
    try {
      const [me, reports, family] = await Promise.all([
        api.getMe(),
        api.getMyReports(),
        api.getFamily(),
      ]);
      const data = { device: me.device, reports: reports.reports, family: family.circles };
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'chetawani-my-data.json';
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      toast(t('error.generic'));
    }
  };

  const fixNotifications = async () => {
    primeAudioElementsSync();
    const res = await enablePushNotifications({ prompt: true });
    if (res.ok) {
      setPushReady(Boolean(res.subscribed));
      dispatch({ type: 'SET_DEVICE', payload: { ...(state.device ?? {}), permNotify: true } });
      triggerSwNotificationAlert({
        title: 'Chetawani Notifications Active',
        body: 'Alerts will ring and vibrate when pushed in background.',
        tag: 'chetawani-settings-test',
        emergency: false,
      });
      toast(t('readiness.notifications.ok'));
    } else {
      toast(res.reason || t('readiness.notifications.warn'), 5000);
    }
  };

  const testLockScreenPush = async () => {
    setTestingPush(true);
    try {
      await api.testPush(5);
      toast('Test alert scheduled in 5s — lock or minimize your phone now!', 6000);
    } catch (e) {
      toast(e?.message || 'Enable notifications first before testing.', 4500);
    }
    setTestingPush(false);
  };

  const fixAudio = async () => {
    try {
      testEmergencyHapticAndAudio();
      await api.updateMe({ audioUnlocked: true });
      dispatch({ type: 'SET_DEVICE', payload: { ...(state.device ?? {}), audioUnlocked: true } });
      toast(t('readiness.audio.ok'));
    } catch {}
  };

  const fixLocation = async () => {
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
      toast(res.reason || t('readiness.location.warn'), 5000);
    }
  };

  const triggerPreviewAlarm = async () => {
    primeAudioElementsSync();
    await api.updateMe({ audioUnlocked: true }).catch(() => {});
    dispatch({ type: 'SET_DEVICE', payload: { ...(state.device ?? {}), audioUnlocked: true } });
    dispatch({
      type: 'ADD_ALERT',
      payload: {
        id: 'preview-test-alarm',
        tier: 'emergency',
        hazard: 'flood',
        title: 'Emergency Flood Alarm Test',
        body: 'Continuous civil siren & vibration loop active. Tap I\'m safe to silence.',
      },
    });
    navigate('/');
  };

  const installApp = async () => {
    const promptEvt = window.__chetawaniInstallPrompt;
    if (!promptEvt) return;
    promptEvt.prompt();
    await promptEvt.userChoice.catch(() => {});
    window.__chetawaniInstallPrompt = null;
    setCanInstall(false);
  };

  const permNotify = Boolean(pushReady || (typeof Notification !== 'undefined' && Notification.permission === 'granted' && (state.device?.permNotify || state.device?.perm_notify)));
  const audioUnlocked = Boolean(state.device?.audioUnlocked || state.device?.audio_unlocked);
  const hasLocation = geoPerm === 'granted' || (geoPerm === 'unknown' && Boolean(state.location?.lat || state.device?.cellLat || state.device?.cell_lat));
  const isPWA = isStandalonePwa();
  const isStaff = ['verifier', 'responder', 'admin'].includes(state.device?.role);

  const readinessList = [
    {
      icon: Bell,
      labelOk: pushReady ? t('readiness.notifications.ok') : 'Allowed — tap Sync Push',
      labelWarn: t('readiness.notifications.warn'),
      ok: permNotify && pushReady,
      fix: fixNotifications,
      extraAction: pushReady
        ? { label: testingPush ? 'Sending in 5s…' : '5s Lock Alarm Test', onClick: testLockScreenPush, disabled: testingPush }
        : null,
    },
    {
      icon: SpeakerHigh,
      labelOk: t('readiness.audio.ok'),
      labelWarn: t('readiness.audio.warn'),
      ok: audioUnlocked,
      fix: fixAudio,
      allowRetest: true,
      extraAction: { label: 'Full Alarm Demo', onClick: triggerPreviewAlarm },
    },
    { icon: MapPin, labelOk: t('readiness.location.ok'), labelWarn: t('readiness.location.warn'), ok: hasLocation, fix: fixLocation },
    {
      icon: DeviceMobile,
      labelOk: t('readiness.pwa.ok'),
      labelWarn: t('readiness.pwa.warn'),
      ok: isPWA,
      fix: !isPWA && canInstall ? installApp : null,
      fixLabel: 'Install App',
    },
  ];

  return (
    <div className="screen screen-narrow" style={{ gap: 24 }}>
      <div>
        <h1>{t('settings.title')}</h1>
        {state.device && (
          <div className="mono" style={{ marginTop: 6, color: 'var(--color-ash)' }}>
            DEVICE {state.device.id?.slice(0, 10)} · CITIZEN MODE
          </div>
        )}
      </div>

      {/* Alert Readiness */}
      <section>
        <h3 style={{ marginBottom: 10 }}>{t('settings.readiness')}</h3>
        <div className="card">
          {readinessList.map(({ icon: Icon, labelOk, labelWarn, ok, fix, fixLabel, allowRetest, extraAction }, i) => (
            <div key={i} className="readiness-row">
              <Icon size={20} className={ok ? 'readiness-ok' : 'readiness-warn'} style={{ flexShrink: 0 }} />
              <span style={{ flex: '1 1 170px', minWidth: 0, fontSize: '0.925rem', color: ok ? 'var(--color-ink)' : 'var(--color-graphite)' }}>
                {ok ? labelOk : labelWarn}
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginLeft: 'auto', flexWrap: 'wrap' }}>
                {extraAction && (
                  <button className="btn btn-secondary btn-sm" onClick={extraAction.onClick} disabled={extraAction.disabled}>
                    {extraAction.label}
                  </button>
                )}
                {(!ok || allowRetest) && fix && (
                  <button className="btn btn-secondary btn-sm" onClick={fix}>
                    {ok ? 'Test Siren' : (fixLabel || t('settings.readiness.fix'))}
                  </button>
                )}
                {ok
                  ? <CheckCircle size={19} color="var(--safe)" weight="fill" />
                  : <WarningCircle size={19} color="var(--warning)" weight="fill" />
                }
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Language & Text Size */}
      <div className="bento-grid bento-grid-equal">
        <section>
          <h3 style={{ marginBottom: 10 }}>{t('settings.language')}</h3>
          <div className="card" style={{ display: 'flex', gap: 8 }}>
            {[{ code: 'ne', label: 'नेपाली' }, { code: 'en', label: 'English' }].map(({ code, label }) => (
              <button
                key={code}
                className={`btn ${i18n.language?.startsWith(code) ? 'btn-primary' : 'btn-secondary'}`}
                style={{ flex: 1 }}
                onClick={() => changeLanguage(code)}
              >
                {label}
              </button>
            ))}
          </div>
        </section>

        <section>
          <h3 style={{ marginBottom: 10 }}>{t('settings.textsize')}</h3>
          <div className="card" style={{ display: 'flex', gap: 6 }}>
            {['small', 'medium', 'large'].map(size => (
              <button
                key={size}
                className={`btn ${state.textSize === size ? 'btn-primary' : 'btn-secondary'}`}
                style={{ flex: 1, padding: '0 6px', fontSize: 'clamp(0.78rem, 3.1vw, 0.9375rem)' }}
                onClick={() => setTextSize(size)}
              >
                {t(`onboarding.textsize.${size}`)}
              </button>
            ))}
          </div>
        </section>
      </div>

      {/* Display & Audio Accessibility */}
      <section>
        <h3 style={{ marginBottom: 10 }}>{t('settings.accessibility')}</h3>
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {[
            { label: t('settings.contrast'), checked: state.highContrast, onChange: () => togglePref('highContrast', 'highContrast', 'SET_HIGH_CONTRAST') },
            { label: t('settings.reducemotion'), checked: state.reduceMotion, onChange: () => togglePref('reduceMotion', 'reduceMotion', 'SET_REDUCE_MOTION') },
            { label: t('settings.readaloud'), checked: state.readAloud, onChange: () => togglePref('readAloud', 'readAloud', 'SET_READ_ALOUD') },
          ].map(item => (
            <label key={item.label} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', cursor: 'pointer' }}>
              <span style={{ fontWeight: 500, fontSize: '0.9375rem' }}>{item.label}</span>
              <input type="checkbox" checked={item.checked} onChange={item.onChange} style={{ width: 18, height: 18, accentColor: '#000' }} />
            </label>
          ))}
        </div>
      </section>

      {/* Privacy */}
      <section>
        <h3 style={{ marginBottom: 10 }}>{t('settings.privacy')}</h3>
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <SecondaryButton onClick={handleExport}>{t('settings.privacy.export')}</SecondaryButton>
          <button
            className="btn btn-secondary"
            style={{ borderColor: 'var(--emergency-border)', color: 'var(--emergency)' }}
            onClick={handleDeleteAccount}
          >
            {t('settings.privacy.delete')}
          </button>
        </div>
      </section>

      {/* Separate Staff & Emergency Command Portal Link */}
      <section className="card-elevated" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 500 }}>
            <ShieldCheck size={18} />
            <span>Verifier, Responder & Admin Portal</span>
          </div>
          <p style={{ fontSize: '0.85rem', marginTop: 2 }}>
            {isStaff ? `Signed in as ${state.device?.role}` : 'Restricted portal for trained community staff and administrators.'}
          </p>
        </div>
        <Link to={isStaff ? '/staff' : '/staff-login'} className="btn btn-primary btn-sm">
          {isStaff ? 'Open Command Portal →' : 'Staff Sign In →'}
        </Link>
      </section>

      {/* About */}
      <section>
        <div className="card" style={{ fontSize: '0.875rem' }}>
          <h3 style={{ marginBottom: 6 }}>{t('settings.about')}</h3>
          <p style={{ fontSize: '0.875rem', marginBottom: 4 }}>{t('settings.about.version')}</p>
          <p style={{ fontSize: '0.875rem' }}>{t('settings.about.spec')}</p>
          <hr className="divider" />
          <div className="mono" style={{ color: 'var(--color-ash)', fontSize: 12 }}>
            Govt of Nepal NDRRMA BIPAD & DHM · Open-Meteo ECMWF/GloFAS · USGS Seismic · UN GDACS · NASA EONET · OSRM & © OpenStreetMap
          </div>
        </div>
      </section>
    </div>
  );
}
