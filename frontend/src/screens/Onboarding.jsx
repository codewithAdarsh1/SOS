// screens/Onboarding.jsx — Editorial setup wizard with real Siren + SOS vibration unlock
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Bell, MapPin, SpeakerHigh, ShieldCheck, CheckCircle } from '@phosphor-icons/react';
import { PrimaryButton, OrbVisual } from '../components/index.jsx';
import api from '../api.js';
import { useAppState } from '../store.js';
import {
  primeAudioElementsSync,
  testEmergencyHapticAndAudio,
  triggerSwNotificationAlert,
} from '../utils/haptics.js';
import { enablePushNotifications, requestLocationPermission } from '../utils/permissions.js';

const LANGUAGES = [
  { code: 'ne', native: 'नेपाली', english: 'Nepali' },
  { code: 'en', native: 'English', english: 'English' },
];

const EXPLAINER_SLIDES = [
  { titleKey: 'onboarding.explainer.slide1.title', bodyKey: 'onboarding.explainer.slide1.body', label: '01' },
  { titleKey: 'onboarding.explainer.slide2.title', bodyKey: 'onboarding.explainer.slide2.body', label: '02' },
  { titleKey: 'onboarding.explainer.slide3.title', bodyKey: 'onboarding.explainer.slide3.body', label: '03' },
];

export default function Onboarding({ onComplete }) {
  const { t, i18n } = useTranslation();
  const { state, dispatch } = useAppState();
  const [step, setStep] = useState('language');
  const [slideIdx, setSlideIdx] = useState(0);
  const [name, setName] = useState('');
  const [permNotify, setPermNotify] = useState(false);
  const [permLocation, setPermLocation] = useState(false);
  const [audioUnlocked, setAudioUnlocked] = useState(false);
  const [permError, setPermError] = useState('');
  const [busyPerm, setBusyPerm] = useState(false);

  const STEPS = ['language', 'textsize', 'explainer', 'notify', 'location', 'audio', 'name', 'ready'];
  const stepIndex = STEPS.indexOf(step);
  const next = (s) => { setPermError(''); setStep(s ?? STEPS[stepIndex + 1]); };

  const handleLanguage = (code) => {
    i18n.changeLanguage(code);
    api.updateMe({ lang: code }).catch(() => {});
    next();
  };

  const handleTextSize = (size) => {
    localStorage.setItem('textSize', size);
    dispatch({ type: 'SET_TEXT_SIZE', payload: size });
    next();
  };

  const handleExplainerNext = () => {
    if (slideIdx < EXPLAINER_SLIDES.length - 1) setSlideIdx(s => s + 1);
    else next();
  };

  const handleNotify = async (allow) => {
    if (!allow) { next(); return; }
    primeAudioElementsSync();
    setBusyPerm(true);
    setPermError('');
    const res = await enablePushNotifications({ prompt: true });
    setBusyPerm(false);
    if (res.ok) {
      setPermNotify(true);
      dispatch({ type: 'SET_DEVICE', payload: { ...(state.device ?? {}), permNotify: true } });
      if (res.subscribed) {
        triggerSwNotificationAlert({
          title: 'Chetawani Alerts Armed',
          body: 'Emergency warnings will vibrate & alert your phone even when closed.',
          tag: 'chetawani-welcome-notify',
          emergency: false,
        });
      }
      next();
    } else {
      setPermNotify(false);
      setPermError(res.reason || 'Notification permission not enabled.');
    }
  };

  const handleLocation = async (allow) => {
    if (!allow) { next(); return; }
    setBusyPerm(true);
    setPermError('');
    const res = await requestLocationPermission();
    setBusyPerm(false);
    if (res.ok) {
      setPermLocation(true);
      dispatch({ type: 'SET_LOCATION', payload: { lat: res.lat, lon: res.lon } });
      await api.updateCell(res.lat, res.lon).catch(() => {});
      api.getGeoContext(res.lat, res.lon).then(g => dispatch({ type: 'SET_GEO_CONTEXT', payload: g })).catch(() => {});
      next();
    } else {
      setPermLocation(false);
      setPermError(res.reason || 'Location permission unavailable.');
    }
  };

  const handleAudio = async () => {
    try {
      testEmergencyHapticAndAudio();
      setAudioUnlocked(true);
      await api.updateMe({ audioUnlocked: true }).catch(() => {});
      dispatch({ type: 'SET_DEVICE', payload: { ...(state.device ?? {}), audioUnlocked: true } });
    } catch {}
    next();
  };

  const handleName = async () => {
    if (name.trim()) {
      await api.updateMe({ name: name.trim() }).catch(() => {});
      dispatch({ type: 'SET_DEVICE', payload: { ...(state.device ?? {}), name: name.trim() } });
    }
    next();
  };

  const wrap = (children) => (
    <div style={{ minHeight: '100dvh', display: 'flex', flexDirection: 'column', justifyContent: 'center', padding: '32px 20px' }}>
      <div style={{ width: '100%', maxWidth: 480, margin: '0 auto' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 28 }}>
          <span className="brand-wordmark">
            <span className="brand-dot" />
            <span>Chetawani</span>
          </span>
          <span className="mono" style={{ color: 'var(--color-ash)' }}>
            0{stepIndex + 1} / 0{STEPS.length}
          </span>
        </div>
        <div style={{ display: 'flex', gap: 4, marginBottom: 32 }}>
          {STEPS.map((s, idx) => (
            <div
              key={s}
              style={{
                flex: 1, height: 2, borderRadius: 9999,
                background: idx <= stepIndex ? 'var(--color-ink)' : 'var(--color-stone)',
                transition: 'background 220ms ease',
              }}
            />
          ))}
        </div>
        {children}
      </div>
    </div>
  );

  if (step === 'language') {
    return wrap(
      <div>
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 28 }}>
          <OrbVisual size={96} />
        </div>
        <h1 style={{ marginBottom: 8 }}>{t('onboarding.welcome.title')}</h1>
        <p style={{ marginBottom: 28 }}>{t('onboarding.welcome.subtitle')}</p>
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="mono" style={{ color: 'var(--color-smoke)', marginBottom: 4 }}>
            {t('onboarding.language.title')}
          </div>
          {LANGUAGES.map(({ code, native, english }) => (
            <button
              key={code}
              className="btn btn-secondary"
              style={{ justifyContent: 'space-between', minHeight: 58 }}
              onClick={() => handleLanguage(code)}
            >
              <span style={{ fontSize: '1.125rem', fontWeight: 500 }}>{native}</span>
              <span className="mono" style={{ color: 'var(--color-ash)' }}>{english}</span>
            </button>
          ))}
        </div>
      </div>
    );
  }

  if (step === 'textsize') {
    return wrap(
      <div>
        <h1 style={{ marginBottom: 8 }}>{t('onboarding.textsize.title')}</h1>
        <p style={{ marginBottom: 24 }}>
          {i18n.language === 'ne' ? 'तपाईंलाई पढ्न सजिलो हुने अक्षरको आकार छान्नुहोस्।' : 'Choose the reading scale most comfortable on your device.'}
        </p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {[
            { key: 'small', label: t('onboarding.textsize.small'), scale: '0.9rem' },
            { key: 'medium', label: t('onboarding.textsize.medium'), scale: '1.05rem' },
            { key: 'large', label: t('onboarding.textsize.large'), scale: '1.25rem' },
          ].map(({ key, label, scale }) => (
            <button key={key} className="btn btn-secondary" style={{ fontSize: scale, minHeight: 60 }} onClick={() => handleTextSize(key)}>
              {label}
            </button>
          ))}
        </div>
        <button className="btn btn-ghost" style={{ marginTop: 12 }} onClick={() => next()}>
          {t('common.skip')}
        </button>
      </div>
    );
  }

  if (step === 'explainer') {
    const slide = EXPLAINER_SLIDES[slideIdx];
    return wrap(
      <div className="card-hero" style={{ textAlign: 'left' }}>
        <div className="mono" style={{ color: 'var(--color-ash)', marginBottom: 16 }}>
          PRINCIPLE {slide.label} / 03
        </div>
        <h1 style={{ marginBottom: 14 }}>{t(slide.titleKey)}</h1>
        <p style={{ marginBottom: 28, lineHeight: 1.6 }}>{t(slide.bodyKey)}</p>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <PrimaryButton onClick={handleExplainerNext} style={{ flex: '1 1 160px' }}>
            {slideIdx < EXPLAINER_SLIDES.length - 1 ? t('common.next') : t('common.done')}
          </PrimaryButton>
          <button className="btn btn-secondary" style={{ width: 'auto', padding: '0 20px' }} onClick={() => next('notify')}>
            {t('common.skip')}
          </button>
        </div>
      </div>
    );
  }

  if (step === 'notify') {
    return wrap(
      <PermissionStep
        icon={<Bell size={32} weight="fill" />}
        title={t('onboarding.permission.notifications.title')}
        body={t('onboarding.permission.notifications.body')}
        allowLabel={t('onboarding.permission.notifications.allow')}
        loading={busyPerm}
        error={permError}
        onAllow={() => handleNotify(true)}
        onSkip={() => handleNotify(false)}
      />
    );
  }

  if (step === 'location') {
    return wrap(
      <PermissionStep
        icon={<MapPin size={32} weight="fill" />}
        title={t('onboarding.permission.location.title')}
        body={t('onboarding.permission.location.body')}
        allowLabel={t('onboarding.permission.location.allow')}
        loading={busyPerm}
        error={permError}
        onAllow={() => handleLocation(true)}
        onSkip={() => handleLocation(false)}
      />
    );
  }

  if (step === 'audio') {
    return wrap(
      <PermissionStep
        icon={<SpeakerHigh size={32} weight="fill" />}
        title={t('onboarding.permission.audio.title')}
        body={t('onboarding.permission.audio.body')}
        allowLabel={t('onboarding.permission.audio.allow')}
        onAllow={handleAudio}
        onSkip={() => next()}
      />
    );
  }

  if (step === 'name') {
    return wrap(
      <div className="card">
        <h2 style={{ marginBottom: 8 }}>{t('onboarding.name.title')}</h2>
        <p style={{ marginBottom: 20, fontSize: '0.9rem' }}>
          {i18n.language === 'ne' ? 'तपाईंको परिवार सदस्यहरूले चिन्न सहज हुनेछ।' : 'Visible only to family circle members you pair with.'}
        </p>
        <input
          className="input"
          type="text"
          placeholder={t('onboarding.name.placeholder')}
          value={name}
          onChange={e => setName(e.target.value.slice(0, 50))}
          autoFocus
          style={{ marginBottom: 16 }}
        />
        <PrimaryButton onClick={handleName}>{t('common.next')}</PrimaryButton>
        <button className="btn btn-ghost" style={{ marginTop: 8 }} onClick={handleName}>{t('onboarding.name.skip')}</button>
      </div>
    );
  }

  if (step === 'ready') {
    const items = [
      { label: permNotify ? t('readiness.notifications.ok') : t('readiness.notifications.warn'), ok: permNotify },
      { label: audioUnlocked ? t('readiness.audio.ok') : t('readiness.audio.warn'), ok: audioUnlocked },
      { label: permLocation ? t('readiness.location.ok') : t('readiness.location.warn'), ok: permLocation },
    ];
    return wrap(
      <div className="card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
          <ShieldCheck size={36} weight="fill" color="var(--safe)" />
          <div>
            <h2>{t('onboarding.ready.title')}</h2>
            <p style={{ fontSize: '0.875rem' }}>{t('onboarding.ready.body')}</p>
          </div>
        </div>
        <div className="card-elevated" style={{ marginBottom: 20 }}>
          {items.map(({ label, ok }, i) => (
            <div key={i} className="readiness-row">
              <CheckCircle size={20} weight="fill" color={ok ? 'var(--safe)' : 'var(--color-ash)'} />
              <span style={{ flex: 1, fontSize: '0.9rem', color: ok ? 'var(--color-ink)' : 'var(--color-smoke)' }}>{label}</span>
            </div>
          ))}
        </div>
        <PrimaryButton onClick={() => onComplete?.()}>{t('onboarding.ready.continue')}</PrimaryButton>
      </div>
    );
  }

  return null;
}

function PermissionStep({ icon, title, body, allowLabel, loading, error, onAllow, onSkip }) {
  const { t } = useTranslation();
  return (
    <div className="card" style={{ textAlign: 'left' }}>
      <div style={{
        width: 56, height: 56, borderRadius: 9999,
        background: 'var(--color-eggshell)', border: '1px solid var(--color-stone)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 20,
      }}>
        {icon}
      </div>
      <h2 style={{ marginBottom: 10 }}>{title}</h2>
      <p style={{ marginBottom: error ? 14 : 28 }}>{body}</p>
      {error && (
        <div className="tier-warning" style={{ padding: '10px 12px', borderRadius: 12, fontSize: '0.85rem', marginBottom: 16 }}>
          {error}
        </div>
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <PrimaryButton loading={loading} onClick={onAllow}>{allowLabel}</PrimaryButton>
        <button className="btn btn-ghost" onClick={onSkip}>{t('onboarding.permission.notnow')}</button>
      </div>
    </div>
  );
}
