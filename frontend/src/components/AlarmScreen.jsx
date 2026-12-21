// AlarmScreen.jsx — Full-screen Emergency Alarm with Hard Hardware SOS Vibration & Civil Siren
import { useEffect, useRef, useState, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { Siren, NavigationArrow, SpeakerHigh, ShieldCheck, X } from '@phosphor-icons/react';
import api from '../api.js';
import { useAppState } from '../store.js';
import { useNavigate } from 'react-router-dom';
import { resolveAlertCopy } from '../utils/alerts.js';
import {
  startEmergencyVibrationLoop,
  startContinuousAlarmSiren,
  stopContinuousAlarmSiren,
  playCivilSiren,
  vibrateConfirm,
  vibrateSOSBurst,
} from '../utils/haptics.js';

export default function AlarmScreen({ alert, onDismiss }) {
  const { t, i18n } = useTranslation();
  const { state, dispatch, toast } = useAppState();
  const navigate = useNavigate();
  const audioCtxRef = useRef(null);
  const intervalRef = useRef(null);
  const stopVibRef = useRef(null);
  const wakeLockRef = useRef(null);
  const [timeLeft, setTimeLeft] = useState(600);
  const [helpTarget, setHelpTarget] = useState(() => localStorage.getItem('helpNotifyTarget') || 'family_and_police');

  const templates = state.bootstrap?.templates ?? [];
  const { headline, action, ttsText } = resolveAlertCopy(alert, templates, i18n.language);
  const isDrill = Boolean(alert.is_drill || alert.isDrill);
  const alertId = alert.alertId ?? alert.id;

  useEffect(() => {
    if ('wakeLock' in navigator) {
      navigator.wakeLock.request('screen').then(lock => { wakeLockRef.current = lock; }).catch(() => {});
    }
    return () => { wakeLockRef.current?.release(); };
  }, []);

  const stopAlarm = useCallback(() => {
    clearInterval(intervalRef.current);
    stopVibRef.current?.();
    stopContinuousAlarmSiren();
    audioCtxRef.current?.close().catch(() => {});
    wakeLockRef.current?.release();
  }, []);

  useEffect(() => {
    const start = Date.now();
    const tick = setInterval(() => {
      const left = Math.max(0, Math.round((600000 - (Date.now() - start)) / 1000));
      setTimeLeft(left);
      if (left === 0) { clearInterval(tick); stopAlarm(); }
    }, 1000);
    return () => clearInterval(tick);
  }, [stopAlarm]);

  useEffect(() => {
    // Repeat continuous emergency vibration & fall back to SW OS notification if page lacks prior tap
    stopVibRef.current = startEmergencyVibrationLoop({
      title: `🚨 ${headline}`,
      body: action || 'Emergency alert active in your area — respond now.',
      tag: alertId ? `alert-${alertId}` : 'chetawani-alarm',
      url: alertId ? `/alert/${alertId}` : '/',
    });

    // Play continuous looping MediaSession WAV siren (stays ringing even if screen dims/locks)
    startContinuousAlarmSiren({
      title: `🚨 ${headline}`,
      audioCtxRef,
      onStop: () => stopVibRef.current?.(),
    });

    if (alertId && alertId !== 'preview-test-alarm') {
      api.ackAlert(alertId, 'received').catch(() => {});
    }
    return () => stopAlarm();
  }, []);

  const readAloud = useCallback(() => {
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      const utt = new SpeechSynthesisUtterance(ttsText);
      utt.lang = i18n.language === 'ne' ? 'ne-NP' : 'en-US';
      window.speechSynthesis.speak(utt);
    }
  }, [ttsText, i18n.language]);

  const handleSafe = async () => {
    vibrateConfirm();
    stopAlarm();
    if (alertId === 'preview-test-alarm') {
      toast('Alarm test stopped — ready for real emergencies.');
      onDismiss?.();
      return;
    }
    if (alertId) await api.ackAlert(alertId, 'safe').catch(() => {});
    await api.updateStatus({ state: 'safe' }).catch(() => {});
    dispatch({ type: 'SET_MY_STATUS', payload: { state: 'safe' } });
    toast(t('home.safe.sent'));
    onDismiss?.();
  };

  const handleHelp = async () => {
    vibrateSOSBurst();
    stopAlarm();
    if (alertId === 'preview-test-alarm') {
      onDismiss?.();
      return;
    }
    if (alertId) await api.ackAlert(alertId, 'need_help').catch(() => {});
    await api.sendSOS({
      lat: state.location?.lat ?? state.device?.cellLat ?? state.device?.cell_lat ?? 27.7172,
      lon: state.location?.lon ?? state.device?.cellLon ?? state.device?.cell_lon ?? 85.3240,
      notifyTarget: helpTarget,
      message: `Emergency SOS during ${alert.hazard}`,
    }).catch(() => {});
    try { localStorage.setItem('activeHelpTarget', helpTarget); } catch {}
    dispatch({ type: 'SET_MY_STATUS', payload: { state: 'need_help' } });
    toast(helpTarget === 'family' ? 'Help request sent to Family only' : t('home.sos.sent'), 6000);
    onDismiss?.();
  };

  const handleRoute = async () => {
    stopAlarm();
    if (alertId && alertId !== 'preview-test-alarm') await api.ackAlert(alertId, 'opened').catch(() => {});
    onDismiss?.();
    navigate(alertId === 'preview-test-alarm' ? '/map' : `/map?alert=${alertId}`);
  };

  return (
    <div className="emergency-screen" role="alertdialog" aria-modal="true" aria-label={t('alert.tier.emergency')}>
      <button
        onClick={() => { stopAlarm(); onDismiss?.(); }}
        style={{
          position: 'absolute', top: 20, right: 20, width: 42, height: 42, borderRadius: 9999,
          border: '1px solid rgba(255,255,255,0.35)', background: 'rgba(0,0,0,0.22)', color: '#fff',
          cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}
        aria-label={t('common.close')}
      >
        <X size={20} />
      </button>

      {isDrill && (
        <div className="mono" style={{ background: '#000', color: '#fff', padding: '6px 16px', borderRadius: 9999, fontSize: 12, letterSpacing: '0.08em' }}>
          {t('alert.drill')}
        </div>
      )}

      <Siren size={60} weight="fill" color="#fff" className="siren-icon" aria-hidden="true" />

      <h1>{headline}</h1>
      {action && <p>{action}</p>}

      <span className="mono" style={{ opacity: 0.85, fontSize: 12 }}>
        {Math.floor(timeLeft / 60)}:{String(timeLeft % 60).padStart(2, '0')} · {t(`alert.tier.${alert.tier}`)}
      </span>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, width: '100%', maxWidth: 380, marginTop: 8 }}>
        <button className="btn" style={{ background: '#fff', color: '#b3141b' }} onClick={handleRoute}>
          <NavigationArrow size={20} weight="fill" />
          {t('alert.show_route')}
        </button>
        <button className="btn btn-safe" onClick={handleSafe}>
          <ShieldCheck size={20} weight="fill" />
          {t('alert.ack.safe')}
        </button>
        <button className="btn" style={{ background: 'rgba(0,0,0,0.4)', color: '#fff', border: '1px solid rgba(255,255,255,0.45)', height: 'auto', padding: '10px 16px', whiteSpace: 'normal' }} onClick={handleHelp}>
          {t('alert.ack.help')} ({helpTarget === 'family' ? 'Family Only' : helpTarget === 'police' ? 'Police Only' : 'Family + Police'})
        </button>
        <div style={{ display: 'flex', gap: 6, justifyContent: 'center', flexWrap: 'wrap' }}>
          {[
            { key: 'family', label: 'Family Only' },
            { key: 'family_and_police', label: 'Family + Police' },
          ].map(opt => (
            <button
              key={opt.key}
              type="button"
              onClick={() => {
                setHelpTarget(opt.key);
                try { localStorage.setItem('helpNotifyTarget', opt.key); } catch {}
              }}
              className="mono"
              style={{
                padding: '4px 10px', borderRadius: 9999, fontSize: 11, cursor: 'pointer',
                background: helpTarget === opt.key ? '#fff' : 'rgba(0,0,0,0.28)',
                color: helpTarget === opt.key ? '#b3141b' : '#fff',
                border: '1px solid rgba(255,255,255,0.45)',
              }}
            >
              {opt.label}
            </button>
          ))}
        </div>
        <button className="btn btn-ghost" style={{ color: 'rgba(255,255,255,0.92)' }} onClick={readAloud}>
          <SpeakerHigh size={18} />
          {t('alert.read_aloud')}
        </button>
      </div>

      <p style={{ fontSize: '0.85rem', color: 'rgba(255,255,255,0.8)', marginTop: 8 }}>
        {t('alert.community_disclaimer')}
      </p>
    </div>
  );
}
