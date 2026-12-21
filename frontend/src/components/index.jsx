// components/index.jsx — Core shared editorial components
import { useTranslation } from 'react-i18next';
import { ShieldCheck, Siren, Trash, MapPin, NavigationArrow } from '@phosphor-icons/react';
import { useNavigate } from 'react-router-dom';
import { useAppState } from '../store.js';
import { resolveAlertCopy, haversineMetres, formatDistance, compassDirection } from '../utils/alerts.js';

export function PrimaryButton({ children, icon, loading, className = '', ...props }) {
  return (
    <button className={`btn btn-primary ${className}`} disabled={loading || props.disabled} {...props}>
      {loading ? <span className="spinner" /> : icon}
      {children}
    </button>
  );
}

export function SecondaryButton({ children, icon, loading, className = '', ...props }) {
  return (
    <button className={`btn btn-secondary ${className}`} disabled={loading || props.disabled} {...props}>
      {loading ? <span className="spinner" /> : icon}
      {children}
    </button>
  );
}

export function GhostButton({ children, className = '', ...props }) {
  return (
    <button className={`btn btn-ghost btn-sm ${className}`} {...props}>
      {children}
    </button>
  );
}

export function SafeButton({ onClick, className = '', ...props }) {
  const { t } = useTranslation();
  return (
    <button className={`btn btn-safe ${className}`} onClick={onClick} aria-label={t('home.safe_btn')} {...props}>
      <ShieldCheck size={20} weight="fill" />
      {t('home.safe_btn')}
    </button>
  );
}

export function HelpButton({ onClick, className = '', ...props }) {
  const { t } = useTranslation();
  return (
    <button className={`btn btn-help ${className}`} onClick={onClick} aria-label={t('home.help_btn')} {...props}>
      <Siren size={20} weight="fill" />
      {t('home.help_btn')}
    </button>
  );
}

export function StatusPill({ state }) {
  const { t } = useTranslation();
  const labels = {
    safe: t('family.status.safe'),
    need_help: t('family.status.need_help'),
    evacuating: t('family.status.evacuating'),
    unknown: t('family.status.unknown'),
  };
  const key = labels[state] ? state : 'unknown';
  return (
    <span className={`pill pill-${key}`}>
      <span style={{ width: 7, height: 7, borderRadius: 9999, background: 'currentColor' }} />
      {labels[key]}
    </span>
  );
}

export function OrbVisual({ size = 120, alert = false, children }) {
  return (
    <div
      className={`pulse-orb ${alert ? 'pulse-orb-alert' : ''}`}
      style={{
        width: size,
        height: size,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
      aria-hidden={!children}
    >
      {children}
    </div>
  );
}

export function AlertBanner({ alert, onClick }) {
  const { t, i18n } = useTranslation();
  const { state } = useAppState();
  const templates = state.bootstrap?.templates ?? [];
  const { headline, action } = resolveAlertCopy(alert, templates, i18n.language);
  const tierClass = `tier-${alert.tier}`;

  return (
    <div
      className={`card ${tierClass} ${onClick ? 'card-interactive' : ''}`}
      style={{ padding: '18px 22px' }}
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 6 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Siren size={18} weight="fill" />
          <span className="mono" style={{ fontSize: 12, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
            {t(`alert.tier.${alert.tier}`)} · {t(`report.hazard.${alert.hazard}`)}
          </span>
        </div>
        {!!(alert.is_drill || alert.isDrill) && (
          <span className="mono" style={{ fontSize: 11, background: '#000', color: '#fff', padding: '2px 8px', borderRadius: 9999 }}>
            {t('alert.drill')}
          </span>
        )}
      </div>
      <div style={{ fontSize: '1.125rem', fontWeight: 600, color: 'inherit', lineHeight: 1.3 }}>
        {headline}
      </div>
      {action && (
        <div style={{ fontSize: '0.9rem', marginTop: 4, opacity: 0.88 }}>
          {action}
        </div>
      )}
    </div>
  );
}

export function FamilyMemberCard({ member, myLat, myLon, onRemove }) {
  const navigate = useNavigate();
  const initials = (member.name || 'U').slice(0, 2).toUpperCase();
  const isDanger = member.state === 'need_help' || member.state === 'evacuating' || (member.activeAlertsNearby?.length ?? 0) > 0;
  const hasLoc = member.lat != null && member.lon != null;
  const distM = (hasLoc && myLat != null && myLon != null)
    ? haversineMetres(myLat, myLon, member.lat, member.lon)
    : null;
  const dir = (hasLoc && myLat != null && myLon != null)
    ? compassDirection(myLat, myLon, member.lat, member.lon)
    : '';

  return (
    <div
      className={`card-elevated ${member.state === 'need_help' ? 'tier-emergency' : isDanger ? 'tier-warning' : ''}`}
      style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
        <div style={{
          width: 48, height: 48, borderRadius: 9999,
          background: member.state === 'need_help' ? 'var(--emergency)' : 'var(--color-warm-taupe)',
          border: '1px solid var(--color-stone)',
          color: member.state === 'need_help' ? '#fff' : 'var(--color-ink)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          fontWeight: 600, fontSize: 16, flexShrink: 0,
        }}>
          {initials}
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 600, fontSize: '1.05rem', color: 'var(--color-ink)', marginBottom: 4 }}>
            {member.name || 'Family member'}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <StatusPill state={member.state} />
            {member.status_at && (
              <span className="mono" style={{ fontSize: 12, color: 'var(--color-graphite)' }}>
                {new Date(member.status_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </span>
            )}
            {distM !== null && (
              <span className="mono" style={{ fontSize: 12, color: 'var(--color-graphite)' }}>
                · {formatDistance(distM)} {dir}
              </span>
            )}
          </div>
        </div>
        {onRemove && (
          <button
            className="icon-pill-btn"
            title="Remove"
            aria-label="Remove"
            onClick={onRemove}
          >
            <Trash size={15} />
          </button>
        )}
      </div>

      {/* Actionable Situational Info when Member is in Danger OR has Location */}
      {(isDanger || member.areaName || member.message) && (
        <div style={{
          paddingTop: 10, borderTop: '1px solid var(--color-stone)',
          display: 'flex', flexDirection: 'column', gap: 6, fontSize: '0.88rem',
        }}>
          {member.message && (
            <div style={{ fontWeight: 500, color: member.state === 'need_help' ? 'var(--emergency)' : 'var(--color-ink)' }}>
              {member.dangerKind === 'personal_danger' && (
                <span className="mono pill-wrap" style={{ display: 'inline-block', fontSize: 11, background: 'var(--emergency)', color: '#fff', padding: '2px 8px', borderRadius: 9999, marginRight: 6, marginBottom: 3 }}>
                  PERSONAL DANGER · {member.notifyTarget === 'family' ? 'FAMILY ONLY' : 'FAMILY + POLICE'}
                </span>
              )}
              Message: “{member.message}”
            </div>
          )}
          {member.areaName && (
            <div className="mono" style={{ fontSize: 12, color: 'var(--color-graphite)' }}>
              <MapPin size={13} style={{ marginRight: 4, verticalAlign: '-2px' }} />
              {member.areaName} {hasLoc ? `(${Number(member.lat).toFixed(4)}, ${Number(member.lon).toFixed(4)})` : ''}
            </div>
          )}
          {(member.activeAlertsNearby?.length ?? 0) > 0 && (
            <div className="mono" style={{ fontSize: 12, color: 'var(--warning)', fontWeight: 600 }}>
              Hazard near member: {member.activeAlertsNearby.map(a => `${a.tier.toUpperCase()} ${a.hazard}`).join(', ')}
            </div>
          )}
          {member.nearestSafe && (
            <div className="mono" style={{ fontSize: 12, color: 'var(--safe)' }}>
              Nearest shelter to {member.name || 'member'}: {member.nearestSafe.name} ({formatDistance(member.nearestSafe.distM)})
            </div>
          )}
          {hasLoc && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
              <button
                className="btn btn-primary btn-sm"
                onClick={() => navigate(`/map?focusLat=${member.lat}&focusLon=${member.lon}&focusName=${encodeURIComponent(member.name || 'Family member')}`)}
              >
                <NavigationArrow size={14} weight="fill" />
                Track on Map & Route
              </button>
              <a
                className="btn btn-secondary btn-sm"
                href={`https://maps.google.com/?q=${member.lat},${member.lon}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                Google Maps Pin
              </a>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function ToastContainer({ toast: propToast }) {
  const ctx = useAppState();
  const message = propToast ?? ctx?.state?.toast;
  if (!message) return null;
  return (
    <div className="toast-container" role="status" aria-live="polite">
      <div className="toast">{message}</div>
    </div>
  );
}

export function EmptyState({ icon, message, action }) {
  return (
    <div className="empty-state">
      {icon && <div style={{ color: 'var(--color-ash)' }}>{icon}</div>}
      <p style={{ maxWidth: 360 }}>{message}</p>
      {action && <div style={{ marginTop: 4 }}>{action}</div>}
    </div>
  );
}

export function ScoreBadge({ score }) {
  const num = Number(score ?? 0);
  const cls = num >= 60 ? 'score-high' : num >= 30 ? 'score-medium' : 'score-low';
  return <span className={`score-badge ${cls}`}>{Math.round(num)}</span>;
}

export const TIER_COLOUR = {
  watch: 'var(--watch)',
  warning: 'var(--warning)',
  emergency: 'var(--emergency)',
};

export function SectionHeader({ title, subtitle, action }) {
  return (
    <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 16, marginBottom: 20, flexWrap: 'wrap' }}>
      <div>
        <h1>{title}</h1>
        {subtitle && <p style={{ marginTop: 4, fontSize: '0.9375rem' }}>{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}
