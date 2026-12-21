// screens/StaffLogin.jsx — Dedicated Verifier / Responder / Admin Command Portal Sign-in
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { ShieldCheck, ArrowLeft, Key } from '@phosphor-icons/react';
import api from '../api.js';
import { useAppState } from '../store.js';
import { PrimaryButton } from '../components/index.jsx';

export default function StaffLogin() {
  const { t } = useTranslation();
  const { state, dispatch, toast } = useAppState();
  const navigate = useNavigate();
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);

  const isStaff = ['verifier', 'responder', 'admin'].includes(state.device?.role);

  const submit = async (e) => {
    e.preventDefault();
    if (!code.trim()) return;
    setLoading(true);
    try {
      const data = await api.setRole(code.trim());
      dispatch({ type: 'SET_DEVICE', payload: { ...(state.device ?? {}), role: data.role } });
      toast(`Command access granted: ${data.role}`);
      navigate('/staff');
    } catch {
      toast(t('settings.staff_code.wrong'));
    }
    setLoading(false);
  };

  return (
    <div className="screen screen-narrow" style={{ gap: 20, paddingTop: 'clamp(16px, 4vw, 40px)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <button className="icon-pill-btn" onClick={() => navigate('/settings')} aria-label="Back">
          <ArrowLeft size={16} />
        </button>
        <span className="mono" style={{ color: 'var(--color-smoke)' }}>CHETAWANI COMMAND PORTAL</span>
      </div>

      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div style={{
            width: 48, height: 48, borderRadius: 9999,
            background: '#000', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            <ShieldCheck size={24} weight="fill" />
          </div>
          <div>
            <h2>Staff Role Sign-In</h2>
            <p style={{ fontSize: '0.875rem' }}>
              Separate operations workspace for Verifiers, Responders & Admins.
            </p>
          </div>
        </div>

        <div className="bento-grid bento-grid-3">
          {[
            { role: 'Verifier', desc: 'Triage hazard reports, check AI spam score & draft Watch/Warning alerts.' },
            { role: 'Responder', desc: 'Tactical map, live SOS pins, door logs & immediate Emergency override.' },
            { role: 'Admin', desc: 'Full Command Board: zones, safe places, users, config, Groq AI & audit chain.' },
          ].map(item => (
            <div key={item.role} className="card-elevated" style={{ padding: 14 }}>
              <div style={{ fontWeight: 600, marginBottom: 4 }}>{item.role}</div>
              <p style={{ fontSize: '0.8rem' }}>{item.desc}</p>
            </div>
          ))}
        </div>

        <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <label className="mono" style={{ fontSize: 12, color: 'var(--color-smoke)' }}>ENTER TEAM ACCESS CODE</label>
          <input
            className="input mono"
            type="password"
            placeholder="Team access code"
            value={code}
            onChange={e => setCode(e.target.value)}
            autoFocus
          />
          <PrimaryButton loading={loading} disabled={!code.trim()}>
            <Key size={16} />
            <span>Enter Command Portal</span>
          </PrimaryButton>
        </form>

        {isStaff && (
          <button className="btn btn-secondary" onClick={() => navigate('/staff')}>
            Continue as {state.device.role} →
          </button>
        )}
      </div>
    </div>
  );
}
