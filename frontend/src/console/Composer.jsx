// console/Composer.jsx — Alert Composer + Groq AI Necessity Check + Pending/Active Control
import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { CheckCircle, XCircle, Siren, ArrowsClockwise, Sparkle } from '@phosphor-icons/react';
import { useAppState } from '../store.js';
import { PrimaryButton } from '../components/index.jsx';
import api from '../api.js';
import { resolveAlertCopy } from '../utils/alerts.js';

const TIERS = ['watch', 'warning', 'emergency'];
const HAZARDS = ['flood', 'landslide', 'earthquake', 'fire', 'road_blocked', 'other'];
const HAZARD_PROFILES = {
  flood: { defaultM: 6500, minM: 2500, maxM: 20000, label: 'Larger floodplain / river catchment (~6.5 km)' },
  landslide: { defaultM: 1200, minM: 400, maxM: 3500, label: 'Localized unstable slope / road cut (~1.2 km)' },
  fire: { defaultM: 900, minM: 300, maxM: 3000, label: 'Localized fire / smoke perimeter (~0.9 km)' },
  road_blocked: { defaultM: 1500, minM: 500, maxM: 5000, label: 'Road corridor / bottleneck (~1.5 km)' },
  earthquake: { defaultM: 18000, minM: 5000, maxM: 45000, label: 'Wide regional seismic footprint (~18 km)' },
  other: { defaultM: 3000, minM: 800, maxM: 12000, label: 'General community radius (~3 km)' },
};

export default function Composer({ preloadedReport, onClearPreload }) {
  const { t, i18n } = useTranslation();
  const { state, dispatch, toast } = useAppState();
  const preloaded = preloadedReport;

  const initHazard = preloaded?.hazard ?? 'flood';
  const [tier, setTier] = useState('watch');
  const [hazard, setHazard] = useState(initHazard);
  const [centerLat, setCenterLat] = useState(preloaded?.lat ?? state.location?.lat ?? 27.7172);
  const [centerLon, setCenterLon] = useState(preloaded?.lon ?? state.location?.lon ?? 85.3240);
  const [radiusM, setRadiusM] = useState((HAZARD_PROFILES[initHazard] ?? HAZARD_PROFILES.other).defaultM);
  const [isDrill, setIsDrill] = useState(false);
  const [reason, setReason] = useState('');
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState(null);
  const [aiCheck, setAiCheck] = useState(null);
  const [drafting, setDrafting] = useState(false);
  const [pendingAlerts, setPendingAlerts] = useState([]);
  const [activeAlerts, setActiveAlerts] = useState([]);

  useEffect(() => {
    if (preloaded) {
      setHazard(preloaded.hazard ?? 'flood');
      if (preloaded.lat) setCenterLat(preloaded.lat);
      if (preloaded.lon) setCenterLon(preloaded.lon);
    }
  }, [preloaded]);

  const loadAlerts = () => {
    Promise.all([
      api.getPendingAlerts().catch(() => ({ alerts: [] })),
      api.getActiveAlerts('?scope=all').catch(() => ({ alerts: [] })),
    ]).then(([p, a]) => {
      setPendingAlerts(p.alerts ?? []);
      setActiveAlerts(a.alerts ?? []);
    });
  };

  useEffect(() => { loadAlerts(); }, []);

  const templateKey = `${hazard}.${tier}.v1`;
  const templates = state.bootstrap?.templates ?? [];
  const previewCopy = resolveAlertCopy(
    { tier, hazard, template_key: templateKey, reason: { reason } },
    templates,
    i18n.language
  );

  const runAiCheck = async () => {
    setDrafting(true);
    try {
      const areaName = state.geoContext?.area?.name ?? 'Target zone';
      const draft = await api.aiDraftAlert({
        hazard, tier, areaName,
        lat: parseFloat(centerLat),
        lon: parseFloat(centerLon),
      });
      setAiCheck(draft);
      if (!reason && draft.necessityReason) setReason(draft.necessityReason);
    } catch {
      toast(t('error.generic'));
    }
    setDrafting(false);
  };

  const send = async (force = false) => {
    setSending(true);
    setResult(null);
    try {
      const data = await api.createAlert({
        tier, hazard,
        centerLat: parseFloat(centerLat),
        centerLon: parseFloat(centerLon),
        radiusM: parseInt(radiusM),
        templateKey,
        isDrill,
        reason,
        force,
        incidentId: preloaded?.incident_id ?? undefined,
      });
      if (data.status === 'pending_approval') {
        setResult({ pending: true, id: data.id });
        toast(t('console.alert.second_approver'));
      } else {
        setResult({ success: true, audienceSize: data.audienceSize });
        toast(`Alert dispatched (${data.audienceSize ?? 0} devices in radius)`);
        onClearPreload?.();
      }
      loadAlerts();
    } catch (e) {
      setResult({ error: e.message ?? t('error.generic'), duplicate: e.code === 'alert.duplicate_cooldown' });
    }
    setSending(false);
  };

  const approveById = async (id) => {
    setSending(true);
    try {
      const data = await api.approveAlert(id);
      toast(`Alert confirmed & dispatched to ${data.audienceSize ?? 0} devices in radius`);
      loadAlerts();
    } catch (e) {
      toast(e.message ?? t('error.generic'));
    }
    setSending(false);
  };

  const cancelById = async (id) => {
    if (!window.confirm('Cancel this active alert immediately?')) return;
    try {
      await api.cancelAlert(id, 'Resolved by staff');
      dispatch({ type: 'REMOVE_ALERT', payload: id });
      toast('Alert cancelled');
      loadAlerts();
    } catch (e) {
      toast(e.message ?? t('error.generic'));
    }
  };

  const tierColour = { watch: 'var(--watch)', warning: 'var(--warning)', emergency: 'var(--emergency)' };

  return (
    <div className="screen" style={{ gap: 20 }}>
      <div className="bento-grid bento-grid-2">
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <h2>{t('console.alert.title')}</h2>
            <button className="btn btn-secondary btn-sm" onClick={runAiCheck} disabled={drafting}>
              {drafting ? <span className="spinner" /> : <Sparkle size={15} weight="fill" />}
              <span>AI Necessity Check</span>
            </button>
          </div>

          {aiCheck && (
            <div className={`card-elevated ${aiCheck.necessary ? 'pill-safe' : 'tier-warning'}`} style={{ padding: 14 }}>
              <div className="mono" style={{ fontSize: 11, fontWeight: 600 }}>
                GROQ AI CHECK ({aiCheck.source}) · {aiCheck.necessary ? 'WARRANTED' : `CAUTION — SUGGESTS ${aiCheck.suggestedTier?.toUpperCase()}`}
              </div>
              <p style={{ fontSize: '0.88rem', color: 'var(--color-ink)', marginTop: 4 }}>{aiCheck.necessityReason}</p>
            </div>
          )}

          {result?.success && (
            <div className="card-elevated" style={{ background: 'var(--safe-bg)', borderColor: 'var(--safe-border)', color: 'var(--safe)' }}>
              <strong>✓ Alert dispatched</strong> — Reached {result.audienceSize ?? 0} device(s) inside radius.
            </div>
          )}

          {result?.pending && (
            <div className="card-elevated tier-watch">
              <strong>⏳ {t('console.alert.second_approver')}</strong>
              <div className="mono" style={{ fontSize: 12, marginTop: 4 }}>Alert ID: {result.id}</div>
            </div>
          )}

          <div>
            <label className="mono" style={{ display: 'block', marginBottom: 6, color: 'var(--color-smoke)' }}>ALERT TIER</label>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
              {TIERS.map(tr => (
                <button
                  key={tr}
                  className={`btn btn-sm ${tier === tr ? 'btn-primary' : 'btn-secondary'}`}
                  style={{
                    width: '100%', minHeight: 46,
                    ...(tier === tr
                      ? { background: tierColour[tr], borderColor: tierColour[tr], color: '#fff' }
                      : { borderColor: tierColour[tr], color: tierColour[tr] }),
                  }}
                  onClick={() => setTier(tr)}
                >
                  {t(`alert.tier.${tr}`)}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="mono" style={{ display: 'block', marginBottom: 6, color: 'var(--color-smoke)' }}>HAZARD</label>
            <select
              className="input"
              value={hazard}
              onChange={e => {
                const nextH = e.target.value;
                setHazard(nextH);
                const prof = HAZARD_PROFILES[nextH] ?? HAZARD_PROFILES.other;
                setRadiusM(prof.defaultM);
              }}
            >
              {HAZARDS.map(h => <option key={h} value={h}>{t(`report.hazard.${h}`)}</option>)}
            </select>
          </div>

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginBottom: 6 }}>
              <label className="mono" style={{ color: 'var(--color-smoke)' }}>TARGET LAT / LON</label>
              <button
                className="btn btn-ghost btn-sm"
                onClick={() => navigator.geolocation?.getCurrentPosition(p => {
                  setCenterLat(p.coords.latitude.toFixed(5));
                  setCenterLon(p.coords.longitude.toFixed(5));
                }, () => {})}
              >
                Use my GPS
              </button>
            </div>
            <div className="btn-pair-grid">
              <input className="input mono" type="number" step="0.0001" value={centerLat} onChange={e => setCenterLat(e.target.value)} />
              <input className="input mono" type="number" step="0.0001" value={centerLon} onChange={e => setCenterLon(e.target.value)} />
            </div>
          </div>

          <div>
            <label className="mono" style={{ display: 'block', marginBottom: 4, color: 'var(--color-smoke)' }}>
              AFFECTED AREA RADIUS: {(radiusM / 1000).toFixed(1)} KM ({radiusM} m)
            </label>
            <div className="mono" style={{ fontSize: 11, color: 'var(--color-ash)', marginBottom: 6 }}>
              {(HAZARD_PROFILES[hazard] ?? HAZARD_PROFILES.other).label}
            </div>
            <input
              type="range"
              min={(HAZARD_PROFILES[hazard] ?? HAZARD_PROFILES.other).minM}
              max={(HAZARD_PROFILES[hazard] ?? HAZARD_PROFILES.other).maxM}
              step="100"
              value={radiusM}
              onChange={e => setRadiusM(e.target.value)}
              style={{ width: '100%', accentColor: '#000' }}
            />
          </div>

          <div>
            <label className="mono" style={{ display: 'block', marginBottom: 6, color: 'var(--color-smoke)' }}>REASON (AUDIT LOG)</label>
            <textarea className="input" style={{ minHeight: 74 }} placeholder="Verification evidence…" value={reason} onChange={e => setReason(e.target.value)} />
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
            <input type="checkbox" checked={isDrill} onChange={e => setIsDrill(e.target.checked)} style={{ width: 18, height: 18, accentColor: '#000' }} />
            <span style={{ fontWeight: 500 }}>{t('console.alert.drill_toggle')}</span>
          </label>

          <div className={`card-elevated tier-${tier}`} style={{ padding: 16 }}>
            <div className="mono" style={{ fontSize: 11, opacity: 0.8, marginBottom: 4 }}>
              PREVIEW · {templateKey} {isDrill ? '· [DRILL]' : ''}
            </div>
            <div style={{ fontWeight: 600, fontSize: '1.05rem' }}>{previewCopy.headline}</div>
            {previewCopy.action && <div style={{ fontSize: '0.875rem', marginTop: 2 }}>{previewCopy.action}</div>}
          </div>

          {result?.error && (
            <div className="card tier-emergency" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <span>{result.error}</span>
              {result.duplicate && (
                <button className="btn btn-secondary btn-sm" onClick={() => send(true)}>
                  Override Cooldown & Dispatch Anyway
                </button>
              )}
            </div>
          )}

          <PrimaryButton style={{ background: tierColour[tier], borderColor: tierColour[tier] }} loading={sending} onClick={() => send(false)}>
            {t('console.alert.send')}
          </PrimaryButton>
        </div>

        {/* Right column: Pending Emergency Approvals + Active Alerts */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h3>Pending Approvals ({pendingAlerts.length})</h3>
              <button className="icon-pill-btn" onClick={loadAlerts}><ArrowsClockwise size={15} /></button>
            </div>
            {pendingAlerts.length === 0 ? (
              <p style={{ fontSize: '0.875rem' }}>No pending two-person Emergency proposals.</p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {pendingAlerts.map(a => {
                  const c = resolveAlertCopy(a, templates, i18n.language);
                  return (
                    <div key={a.id} className={`card-elevated tier-${a.tier || 'emergency'}`} style={{ padding: 14 }}>
                      <div className="mono" style={{ fontSize: 11 }}>{(a.tier || 'emergency').toUpperCase()} · {a.hazard.toUpperCase()} · {a.center_lat.toFixed(3)}, {a.center_lon.toFixed(3)}</div>
                      <div style={{ fontWeight: 600, margin: '4px 0 8px' }}>{c.headline}</div>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        <PrimaryButton className="btn-sm" loading={sending} onClick={() => approveById(a.id)}>
                          <CheckCircle size={15} weight="fill" />
                          Confirm & Send
                        </PrimaryButton>
                        <button className="btn btn-secondary btn-sm" onClick={() => cancelById(a.id)}>Dismiss</button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="card" style={{ flex: 1 }}>
            <h3 style={{ marginBottom: 12 }}>Active Alerts ({activeAlerts.length})</h3>
            {activeAlerts.length === 0 ? (
              <p style={{ fontSize: '0.875rem' }}>No active alerts currently dispatching.</p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {activeAlerts.map(a => {
                  const c = resolveAlertCopy(a, templates, i18n.language);
                  return (
                    <div key={a.id} className={`card-elevated tier-${a.tier}`} style={{ padding: 14 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                        <span className="mono" style={{ fontSize: 11, fontWeight: 600, textTransform: 'uppercase' }}>
                          <Siren size={13} style={{ marginRight: 4 }} />
                          {a.tier} · {a.hazard}
                        </span>
                        <span className="mono" style={{ fontSize: 11 }}>
                          {a.center_lat?.toFixed(2)}, {a.center_lon?.toFixed(2)} ({(a.radius_m / 1000).toFixed(1)}km)
                        </span>
                      </div>
                      <div style={{ fontWeight: 600, margin: '4px 0' }}>{c.headline}</div>
                      {a.ackStats && (
                        <div className="mono" style={{ fontSize: 11, marginBottom: 8, opacity: 0.85 }}>
                          Safe acks: {a.ackStats.safe} · Help: {a.ackStats.need_help} · Delivered: {a.ackStats.received}
                        </div>
                      )}
                      <button className="btn btn-secondary btn-sm" onClick={() => cancelById(a.id)}>
                        <XCircle size={15} />
                        {t('console.alert.cancel_btn')}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
