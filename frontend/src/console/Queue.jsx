// console/Queue.jsx — Verifier queue with Groq AI spam/urgency triage + cluster breakdown
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CheckCircle, XCircle, Info, Megaphone, ArrowsClockwise, ArrowLeft, Sparkle, Warning } from '@phosphor-icons/react';
import api from '../api.js';
import { useAppState } from '../store.js';
import { ScoreBadge, PrimaryButton, SecondaryButton, EmptyState } from '../components/index.jsx';
import { useNavigate } from 'react-router-dom';

const HAZARD_EMOJI = { flood: '🌊', landslide: '🏔️', earthquake: '⚡', fire: '🔥', road_blocked: '🚫', other: '⚠️' };

export default function Queue({ onEscalateToAlert }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { state, toast } = useAppState();
  const [reports, setReports] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState(null);
  const [reviewing, setReviewing] = useState(false);
  const [note, setNote] = useState('');

  const load = () => {
    api.getQueue()
      .then(d => setReports(d.reports ?? []))
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(() => { load(); }, [state.queueUpdate]);

  const review = async (reportId, decision) => {
    setReviewing(true);
    try {
      await api.reviewReport(reportId, { decision, note });
      toast(`Report ${decision}ed`);
      setSelected(null);
      setNote('');
      load();
    } catch {
      toast(t('error.generic'));
    }
    setReviewing(false);
  };

  const escalate = (r) => {
    if (onEscalateToAlert) {
      onEscalateToAlert(r);
    } else {
      navigate('/staff/compose', { state: { report: r } });
    }
  };

  if (selected) {
    const ai = selected.ai;
    const feats = selected.score_detail_parsed?.features;
    return (
      <div className="screen screen-narrow" style={{ gap: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button className="icon-pill-btn" onClick={() => setSelected(null)}>
            <ArrowLeft size={16} />
          </button>
          <h2>{t(`report.hazard.${selected.hazard}`)}</h2>
          <ScoreBadge score={selected.score ?? 0} />
        </div>

        <div className="card">
          <div style={{ display: 'flex', gap: 14, alignItems: 'center', marginBottom: 14 }}>
            <span style={{ fontSize: 34 }}>{HAZARD_EMOJI[selected.hazard] ?? '⚠️'}</span>
            <div>
              <div style={{ fontWeight: 600 }}>{selected.reporter_name ?? 'Anonymous citizen'}</div>
              <div className="mono" style={{ fontSize: 12, color: 'var(--color-smoke)' }}>
                Trust {(Number(selected.reporter_trust ?? 0.5) * 100).toFixed(0)}% · {t('console.queue.reporters', { n: selected.distinct_reporters ?? 1 })}
              </div>
            </div>
          </div>

          <div className="mono" style={{ fontSize: 12, color: 'var(--color-graphite)', marginBottom: 8 }}>
            PIN: {selected.lat?.toFixed(5)}, {selected.lon?.toFixed(5)} · {new Date(selected.created_at).toLocaleString()}
          </div>

          {selected.description && (
            <div className="card-elevated" style={{ padding: 14, marginTop: 10 }}>
              <p style={{ color: 'var(--color-ink)', fontSize: '0.95rem' }}>{selected.description}</p>
            </div>
          )}

          {feats && (
            <div className="mono" style={{ fontSize: 11, color: 'var(--color-ash)', marginTop: 12, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <span>f_n:{feats.f_n?.toFixed(2)}</span>
              <span>f_t:{feats.f_t?.toFixed(2)}</span>
              <span>f_p:{feats.f_p?.toFixed(2)}</span>
              <span>f_d:{feats.f_d?.toFixed(2)}</span>
              <span>f_f:{feats.f_f?.toFixed(2)}</span>
            </div>
          )}
        </div>

        {/* Groq AI Triage Insight Card */}
        {ai && (
          <div className={`card-elevated ${ai.isLikelySpam ? 'tier-warning' : ''}`} style={{ padding: 16 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6, marginBottom: 6 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                <Sparkle size={16} weight="fill" />
                <span>AI Triage ({ai.source})</span>
              </div>
              <span className="pill">
                {ai.isLikelySpam ? `Noise Risk ${ai.spamConfidence}%` : `Rec: ${ai.recommendedTier}`}
              </span>
            </div>
            <p style={{ fontSize: '0.9rem', color: 'var(--color-ink)' }}>{ai.urgencySummary}</p>
            {ai.suggestedAction && (
              <p style={{ fontSize: '0.82rem', marginTop: 4 }}>{ai.suggestedAction}</p>
            )}
          </div>
        )}

        <textarea
          className="input"
          placeholder="Verification note (audit log)…"
          value={note}
          onChange={e => setNote(e.target.value)}
        />

        <div className="btn-pair-grid">
          <button className="btn btn-safe" disabled={reviewing} onClick={() => review(selected.id, 'confirm')}>
            <CheckCircle size={18} weight="fill" /> {t('console.queue.confirm')}
          </button>
          <button
            className="btn btn-secondary"
            style={{ borderColor: 'var(--emergency-border)', color: 'var(--emergency)' }}
            disabled={reviewing}
            onClick={() => review(selected.id, 'reject')}
          >
            <XCircle size={18} weight="fill" /> {t('console.queue.reject')}
          </button>
        </div>

        <SecondaryButton disabled={reviewing} onClick={() => review(selected.id, 'need_info')}>
          <Info size={18} /> {t('console.queue.need_info')}
        </SecondaryButton>

        <hr className="divider" />

        <PrimaryButton onClick={() => escalate(selected)}>
          <Megaphone size={18} /> {t('console.alert.title')}
        </PrimaryButton>
      </div>
    );
  }

  return (
    <div className="screen screen-narrow" style={{ gap: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <h1>{t('console.queue.title')}</h1>
          <span className="mono" style={{ color: 'var(--color-ash)', fontSize: 12 }}>
            {reports.length} pending
          </span>
        </div>
        <button className="btn btn-secondary btn-sm" onClick={load}>
          <ArrowsClockwise size={15} />
        </button>
      </div>

      {loading && <div style={{ textAlign: 'center', padding: 36 }}><span className="spinner" /></div>}

      {!loading && reports.length === 0 && (
        <EmptyState icon={<CheckCircle size={44} weight="light" />} message={t('console.queue.empty')} />
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {reports.map(r => (
          <div
            key={r.id}
            className="card-elevated card-interactive"
            style={{ display: 'flex', gap: 14, alignItems: 'center' }}
            onClick={() => setSelected(r)}
          >
            <span style={{ fontSize: 28 }}>{HAZARD_EMOJI[r.hazard] ?? '⚠️'}</span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <strong>{t(`report.hazard.${r.hazard}`)}</strong>
                <ScoreBadge score={r.score ?? 0} />
                <span className="pill">{t('console.queue.reporters', { n: r.distinct_reporters ?? 1 })}</span>
                {r.ai?.isLikelySpam && (
                  <span className="pill tier-warning"><Warning size={12} /> Noise Flag</span>
                )}
              </div>
              <div className="mono" style={{ fontSize: 12, color: 'var(--color-smoke)', marginTop: 4 }}>
                {new Date(r.created_at).toLocaleTimeString()} · {r.reporter_name ?? 'Anon'} · Trust {(Number(r.reporter_trust ?? 0.5) * 100).toFixed(0)}%
              </div>
            </div>
            <span style={{ fontSize: 20, color: 'var(--color-smoke)' }}>›</span>
          </div>
        ))}
      </div>
    </div>
  );
}
