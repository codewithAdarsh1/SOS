// screens/Family.jsx — Family circle screen
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { UsersThree, UserPlus, SignOut } from '@phosphor-icons/react';
import { useAppState } from '../store.js';
import { FamilyMemberCard, EmptyState, SectionHeader, PrimaryButton } from '../components/index.jsx';
import api from '../api.js';
import { useNavigate } from 'react-router-dom';

export default function Family() {
  const { t } = useTranslation();
  const { state, dispatch, toast } = useAppState();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);

  const loadFamily = () => {
    setLoading(true);
    api.getFamily()
      .then(data => {
        dispatch({ type: 'SET_FAMILY', payload: data.circles ?? [] });
        dispatch({ type: 'SET_PENDING_REQUESTS', payload: data.pendingRequests ?? [] });
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(() => { loadFamily(); }, []);

  const allMembers = state.family
    .flatMap(c => (c.members ?? []).filter(m => m.device_id !== state.device?.id).map(m => ({ ...m, circleName: c.name })))
    .sort((a, b) => {
      const rank = { need_help: 0, evacuating: 1, safe: 2, unknown: 3 };
      return (rank[a.state] ?? 3) - (rank[b.state] ?? 3);
    });

  const myLat = state.location?.lat ?? state.device?.cellLat ?? null;
  const myLon = state.location?.lon ?? state.device?.cellLon ?? null;
  const dangerCount = allMembers.filter(m => m.state === 'need_help' || m.state === 'evacuating' || (m.activeAlertsNearby?.length ?? 0) > 0).length;

  const handleLeave = async (circleId) => {
    if (!window.confirm(t('family.leave.confirm'))) return;
    try {
      await api.leaveFamilyCircle(circleId, state.device.id);
      toast(t('common.done'));
      loadFamily();
    } catch {
      toast(t('error.generic'));
    }
  };

  return (
    <div className="screen screen-narrow">
      <SectionHeader
        title={t('family.title')}
        subtitle={t('family.subtitle')}
        action={
          <PrimaryButton className="btn-sm" onClick={() => navigate('/add-family')}>
            <UserPlus size={16} weight="fill" />
            {t('family.add')}
          </PrimaryButton>
        }
      />

      {/* Pending Join Requests */}
      {state.pendingRequests.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 20 }}>
          {state.pendingRequests.map(req => (
            <div key={req.requesterId} className="card-elevated" style={{ borderColor: 'var(--safe-border)', background: 'var(--safe-bg)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
              <div>
                <div style={{ fontWeight: 600, color: 'var(--safe)' }}>
                  {t('family.join_request', { name: req.requesterName })}
                </div>
                {req.circleName && <span className="mono" style={{ fontSize: 12 }}>{req.circleName}</span>}
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  className="btn btn-primary btn-sm"
                  onClick={async () => {
                    await api.acceptMember(req.circleId, req.requesterId).catch(() => {});
                    dispatch({ type: 'REMOVE_JOIN_REQUEST', payload: req.requesterId });
                    loadFamily();
                  }}
                >
                  {t('family.add.yes')}
                </button>
                <button
                  className="btn btn-secondary btn-sm"
                  onClick={() => dispatch({ type: 'REMOVE_JOIN_REQUEST', payload: req.requesterId })}
                >
                  {t('family.add.no')}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {loading && <div style={{ textAlign: 'center', padding: 36 }}><span className="spinner" /></div>}

      {!loading && allMembers.length === 0 && (
        <EmptyState
          icon={<UsersThree size={48} weight="light" />}
          message={t('family.empty')}
          action={
            <PrimaryButton className="btn-sm" onClick={() => navigate('/add-family')}>
              <UserPlus size={16} weight="fill" />
              {t('family.add')}
            </PrimaryButton>
          }
        />
      )}

      {dangerCount > 0 && (
        <div className="card-elevated tier-emergency" style={{ marginBottom: 16 }}>
          <strong>{dangerCount} family member(s) need attention</strong>
          <p style={{ fontSize: '0.875rem', marginTop: 4 }}>
            Full GPS location, active local hazards, nearest shelter to them, and direct map routing are shown below.
          </p>
        </div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {allMembers.map(member => (
          <FamilyMemberCard
            key={`${member.circle_id}-${member.device_id}`}
            member={member}
            myLat={myLat}
            myLon={myLon}
          />
        ))}
      </div>

      {state.family.length > 0 && (
        <div style={{ marginTop: 28 }}>
          {state.family.map(c => (
            <div key={c.id} className="card" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, padding: '14px 18px' }}>
              <div>
                <div style={{ fontWeight: 500 }}>{c.name}</div>
                <div className="mono" style={{ color: 'var(--color-ash)', fontSize: 12 }}>
                  {(c.members ?? []).length} members
                </div>
              </div>
              <button className="btn btn-secondary btn-sm" onClick={() => handleLeave(c.id)}>
                <SignOut size={15} />
                {t('family.leave')}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
