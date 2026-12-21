// screens/AlertDetail.jsx — Alert detail + AlertHistory
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams, useNavigate } from 'react-router-dom';
import { Siren, ArrowLeft, NavigationArrow, SpeakerHigh, BellRinging } from '@phosphor-icons/react';
import api from '../api.js';
import { useAppState } from '../store.js';
import { SafeButton, HelpButton, EmptyState } from '../components/index.jsx';
import { resolveAlertCopy } from '../utils/alerts.js';

export default function AlertDetail() {
  const { t, i18n } = useTranslation();
  const { id } = useParams();
  const navigate = useNavigate();
  const { state, dispatch, toast } = useAppState();
  const [alert, setAlert] = useState(null);
  const [loading, setLoading] = useState(true);
  const [sendingSos, setSendingSos] = useState(false);

  useEffect(() => {
    if (!id) return;
    api.getAlert(id).then(d => setAlert(d.alert)).catch(() => {}).finally(() => setLoading(false));
    api.ackAlert(id, 'opened').catch(() => {});
  }, [id]);

  const templates = state.bootstrap?.templates ?? [];
  const { headline, action, ttsText, reasonText } = resolveAlertCopy(alert, templates, i18n.language);

  const readAloud = () => {
    if ('speechSynthesis' in window && alert) {
      window.speechSynthesis.cancel();
      const utt = new SpeechSynthesisUtterance(ttsText);
      utt.lang = i18n.language === 'ne' ? 'ne-NP' : 'en-US';
      window.speechSynthesis.speak(utt);
    }
  };

  const handleNeedHelp = async () => {
    setSendingSos(true);
    try {
      await api.ackAlert(alert.id, 'need_help').catch(() => {});
      await api.sendSOS({
        lat: state.location?.lat ?? state.device?.cellLat ?? 27.7172,
        lon: state.location?.lon ?? state.device?.cellLon ?? 85.3240,
        message: `Need help: ${headline}`,
      });
      dispatch({ type: 'SET_MY_STATUS', payload: { state: 'need_help' } });
      toast(t('home.sos.sent'), 6000);
      navigate('/');
    } catch {
      toast(t('error.generic'));
    }
    setSendingSos(false);
  };

  if (loading) return <div className="screen screen-narrow" style={{ alignItems: 'center', paddingTop: 60 }}><span className="spinner" /></div>;
  if (!alert) return <div className="screen screen-narrow"><div className="card"><p>{t('error.not_found')}</p></div></div>;

  const tierClass = `tier-${alert.tier}`;

  return (
    <div className="screen screen-narrow" style={{ gap: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <button className="icon-pill-btn" onClick={() => navigate(-1)} aria-label={t('common.back')}>
          <ArrowLeft size={18} />
        </button>
        <span className="mono" style={{ color: 'var(--color-smoke)' }}>ALERT #{alert.id.slice(0, 8)}</span>
      </div>

      {/* Alert hero card */}
      <div className={`card ${tierClass}`}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Siren size={22} weight="fill" />
            <span className="mono" style={{ fontWeight: 600, textTransform: 'uppercase' }}>
              {t(`alert.tier.${alert.tier}`)} · {t(`report.hazard.${alert.hazard}`)}
            </span>
          </div>
          {!!alert.is_drill && (
            <span className="mono" style={{ background: '#000', color: '#fff', padding: '2px 10px', borderRadius: 9999, fontSize: 11 }}>
              {t('alert.drill')}
            </span>
          )}
        </div>

        <h1 style={{ color: 'inherit', marginBottom: 8 }}>{headline}</h1>
        {action && <p style={{ color: 'inherit', fontSize: '1.05rem', marginBottom: 14 }}>{action}</p>}

        <div className="mono" style={{ fontSize: 12, opacity: 0.85, display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span>{t('alert.issued', { time: new Date(alert.issued_at).toLocaleString() })}</span>
          {alert.expires_at && <span>{t('alert.expires', { time: new Date(alert.expires_at).toLocaleString() })}</span>}
        </div>
      </div>

      {/* Actions */}
      <div className="card-elevated" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <button className="btn btn-primary" onClick={() => navigate(`/map?alert=${alert.id}`)}>
          <NavigationArrow size={18} weight="fill" />
          {t('alert.show_route')}
        </button>
        <div className="btn-pair-grid">
          <SafeButton onClick={async () => {
            await api.ackAlert(alert.id, 'safe').catch(() => {});
            await api.updateStatus({ state: 'safe' }).catch(() => {});
            dispatch({ type: 'SET_MY_STATUS', payload: { state: 'safe' } });
            toast(t('home.safe.sent'));
            navigate('/');
          }} />
          <HelpButton disabled={sendingSos} onClick={handleNeedHelp} />
        </div>
        <button className="btn btn-secondary" onClick={readAloud}>
          <SpeakerHigh size={18} />
          {t('alert.read_aloud')}
        </button>
      </div>

      {/* Why you got this */}
      <div className="card">
        <h3 style={{ marginBottom: 6 }}>{t('alert.why')}</h3>
        <p style={{ fontSize: '0.9375rem' }}>
          {reasonText || 'Community hazard report verified by trained volunteers inside your zone.'}
        </p>
      </div>

      <p className="mono" style={{ textAlign: 'center', color: 'var(--color-ash)', fontSize: 12 }}>
        {t('alert.community_disclaimer')}
      </p>
    </div>
  );
}

// ── Alert History ──────────────────────────────────────────────────────────────
export function AlertHistory() {
  const { t, i18n } = useTranslation();
  const { state } = useAppState();
  const navigate = useNavigate();
  const [alerts, setAlerts] = useState([]);
  const [filter, setFilter] = useState('all');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.getAlertHistory()
      .then(d => setAlerts(d.alerts ?? []))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const templates = state.bootstrap?.templates ?? [];
  const visible = alerts.filter(a => filter === 'all' || a.tier === filter);

  return (
    <div className="screen screen-narrow" style={{ gap: 20 }}>
      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
        <h1>{t('alert.history')}</h1>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {['all', 'emergency', 'warning', 'watch'].map(tier => (
            <button
              key={tier}
              className={`btn btn-sm ${filter === tier ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setFilter(tier)}
            >
              {tier === 'all' ? t('map.filter.all') : t(`alert.tier.${tier}`)}
            </button>
          ))}
        </div>
      </div>

      {loading && <div style={{ textAlign: 'center', padding: 36 }}><span className="spinner" /></div>}

      {!loading && visible.length === 0 && (
        <EmptyState icon={<BellRinging size={44} weight="light" />} message={t('alert.no_history')} />
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {visible.map(a => {
          const { headline, action } = resolveAlertCopy(a, templates, i18n.language);
          return (
            <div
              key={a.id}
              className={`card tier-${a.tier} card-interactive`}
              style={{ padding: '16px 20px' }}
              onClick={() => navigate(`/alert/${a.id}`)}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginBottom: 4 }}>
                <span className="mono" style={{ fontSize: 12, fontWeight: 600, textTransform: 'uppercase' }}>
                  {t(`alert.tier.${a.tier}`)} · {t(`report.hazard.${a.hazard}`)}
                </span>
                <span className="mono" style={{ fontSize: 12, opacity: 0.75 }}>
                  {new Date(a.issued_at).toLocaleString()}
                </span>
              </div>
              <div style={{ fontWeight: 600, fontSize: '1.05rem' }}>{headline}</div>
              {action && <div style={{ fontSize: '0.875rem', opacity: 0.85, marginTop: 2 }}>{action}</div>}
              {a.status === 'cancelled' && (
                <span className="mono" style={{ display: 'inline-block', marginTop: 6, fontSize: 11, textTransform: 'uppercase' }}>
                  [{t('alert.cancelled')}]
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
