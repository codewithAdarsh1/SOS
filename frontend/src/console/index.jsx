// console/index.jsx — Dedicated Staff Command Portal (strictly separated from Citizen UX)
import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Queue as QueueIcon, MapPin, Shield, Megaphone, ArrowLeft } from '@phosphor-icons/react';
import { useAppState } from '../store.js';
import Queue from './Queue.jsx';
import Composer from './Composer.jsx';
import ResponderMap from './ResponderMap.jsx';
import Admin from './Admin.jsx';

export default function ConsolePage({ initialTab }) {
  const { t } = useTranslation();
  const { state } = useAppState();
  const role = state.device?.role ?? 'citizen';
  const navigate = useNavigate();

  const isVerifier = role === 'verifier' || role === 'admin';
  const isResponder = role === 'responder' || role === 'admin';
  const isAdmin = role === 'admin';

  const tabs = [
    isVerifier && { key: 'queue', label: t('console.queue'), icon: QueueIcon },
    (isVerifier || isResponder) && { key: 'compose', label: t('console.compose'), icon: Megaphone },
    isResponder && { key: 'responder', label: t('console.responder_map'), icon: MapPin },
    isAdmin && { key: 'admin', label: t('console.admin'), icon: Shield },
  ].filter(Boolean);

  const [activeTab, setActiveTab] = useState(initialTab || (isAdmin ? 'admin' : tabs[0]?.key) || 'queue');
  const [composeReport, setComposeReport] = useState(null);

  useEffect(() => {
    if (initialTab && tabs.some(tb => tb.key === initialTab)) {
      setActiveTab(initialTab);
    } else if (!tabs.some(tb => tb.key === activeTab) && tabs[0]) {
      setActiveTab(tabs[0].key);
    }
  }, [initialTab, role]);

  if (tabs.length === 0) {
    return (
      <div className="screen screen-narrow" style={{ textAlign: 'center', paddingTop: 60 }}>
        <div className="card">
          <h2 style={{ marginBottom: 10 }}>{t('console.no_access')}</h2>
          <button className="btn btn-primary btn-sm" onClick={() => navigate('/staff-login')}>
            Staff Sign In →
          </button>
        </div>
      </div>
    );
  }

  const openComposerWithReport = (report) => {
    setComposeReport(report);
    setActiveTab('compose');
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100dvh', background: 'var(--color-eggshell)' }}>
      {/* Dedicated High-Contrast Ink Command Header (separates Staff Ops visually from Citizen UI) */}
      <header style={{ background: '#000000', color: '#fdfcfc', borderBottom: '1px solid #222' }}>
        <div style={{
          maxWidth: 1160, margin: '0 auto', padding: '12px var(--screen-margin)',
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12,
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span className="brand-dot" />
            <span style={{ fontWeight: 600, letterSpacing: '-0.02em' }}>Chetawani Command</span>
            <span className="mono" style={{
              background: '#222', color: '#fff', padding: '2px 10px', borderRadius: 9999, fontSize: 11,
              border: '1px solid #444',
            }}>
              {role.toUpperCase()}
            </span>
          </div>

          <button
            className="icon-pill-btn"
            style={{ background: '#1a1a1a', color: '#fff', borderColor: '#333' }}
            onClick={() => navigate('/')}
          >
            <ArrowLeft size={14} />
            <span>Citizen View</span>
          </button>
        </div>
      </header>

      {/* Command Sub-Navigation */}
      <div style={{ borderBottom: '1px solid var(--color-stone)', background: 'var(--color-warm-taupe)' }}>
        <div
          role="tablist"
          className="scroll-tabs"
          style={{
            maxWidth: 1160, margin: '0 auto', padding: '10px var(--screen-margin)',
          }}
        >
          {tabs.map(tab => {
            const Icon = tab.icon;
            const active = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                role="tab"
                aria-selected={active}
                className={`btn btn-sm ${active ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setActiveTab(tab.key)}
              >
                <Icon size={16} weight={active ? 'fill' : 'regular'} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Workspace */}
      <main style={{ flex: 1, paddingBottom: 40 }}>
        {activeTab === 'queue' && <Queue onEscalateToAlert={openComposerWithReport} />}
        {activeTab === 'compose' && <Composer preloadedReport={composeReport} onClearPreload={() => setComposeReport(null)} />}
        {activeTab === 'responder' && <ResponderMap onNewAlert={() => setActiveTab('compose')} />}
        {activeTab === 'admin' && <Admin />}
      </main>
    </div>
  );
}
