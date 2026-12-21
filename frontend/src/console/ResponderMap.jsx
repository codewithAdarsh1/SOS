// console/ResponderMap.jsx — Responder Field Tactical Map (live SOS pins w/ Resolve + OSM Safe Places + Door Logs)
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MapContainer, TileLayer, Marker, Popup, Circle } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { ArrowsClockwise, Megaphone, CheckCircle } from '@phosphor-icons/react';
import api from '../api.js';
import { useAppState } from '../store.js';

const sosIcon = L.divIcon({
  html: `<div style="background:#b3141b;color:#fff;border:2px solid #fff;border-radius:9999px;width:32px;height:32px;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;box-shadow:0 3px 10px rgba(0,0,0,0.4)">SOS</div>`,
  className: '', iconSize: [32, 32], iconAnchor: [16, 16],
});

const safeIcon = L.divIcon({
  html: `<div style="background:#137a3f;color:#fff;border:2px solid #fff;border-radius:9999px;width:24px;height:24px;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:700">✓</div>`,
  className: '', iconSize: [24, 24], iconAnchor: [12, 12],
});

export default function ResponderMap({ onNewAlert }) {
  const { t } = useTranslation();
  const { state, toast } = useAppState();
  const [sosList, setSosList] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [unacked, setUnacked] = useState([]);
  const [doorLogs, setDoorLogs] = useState([]);
  const [logMode, setLogMode] = useState(false);
  const [logState, setLogState] = useState('warned');
  const [logNote, setLogNote] = useState('');

  const load = async () => {
    try {
      const [sosData, alertData, logsData] = await Promise.all([
        api.getSOS().catch(() => ({ sos: [] })),
        api.getActiveAlerts('?scope=all').catch(() => ({ alerts: [] })),
        api.getDoorLogs().catch(() => ({ logs: [] })),
      ]);
      setSosList(sosData.sos ?? []);
      setAlerts(alertData.alerts ?? []);
      setDoorLogs(logsData.logs ?? []);

      const allUnacked = [];
      for (const a of (alertData.alerts ?? []).filter(al => al.tier === 'emergency' || al.tier === 'warning')) {
        const data = await api.getUnacknowledged(a.id).catch(() => null);
        if (data?.clusters) allUnacked.push(...data.clusters);
      }
      setUnacked(allUnacked);
    } catch {}
  };

  useEffect(() => {
    load();
    const id = setInterval(load, 20000);
    return () => clearInterval(id);
  }, [state.sosAlerts.length]);

  const resolveSos = async (deviceId) => {
    try {
      await api.resolveSOS(deviceId);
      toast('SOS marked resolved');
      load();
    } catch {
      toast(t('error.generic'));
    }
  };

  const logDoor = async (lat, lon, alertId) => {
    try {
      await api.logDoor({ alertId: alertId || 'field-check', lat, lon, state: logState, note: logNote });
      toast('Door log saved');
      setLogNote('');
      load();
    } catch {
      toast(t('error.generic'));
    }
  };

  const center = sosList[0]
    ? [sosList[0].lat, sosList[0].lon]
    : [state.location?.lat ?? 27.7172, state.location?.lon ?? 85.3240];

  const safePoints = state.geoContext?.safePoints ?? state.bootstrap?.safePoints ?? [];

  return (
    <div className="screen" style={{ gap: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h1>{t('console.responder.title')}</h1>
          <div className="mono" style={{ fontSize: 12, color: 'var(--color-smoke)' }}>
            SOS PINS: {sosList.length} · ACTIVE ALERTS: {alerts.length} · UNACKED: {unacked.reduce((s, c) => s + c.count, 0)}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn btn-secondary btn-sm" onClick={load}><ArrowsClockwise size={15} /></button>
          <button className="btn btn-primary btn-sm" onClick={() => onNewAlert?.()}>
            <Megaphone size={15} /> {t('console.alert.title')}
          </button>
        </div>
      </div>

      <div className="bento-grid bento-grid-2">
        <div className="card-elevated map-viewport">
          <MapContainer center={center} zoom={13} style={{ width: '100%', height: '100%' }}>
            <TileLayer attribution='&copy; OSM' url="/api/tiles/{z}/{x}/{y}.png" />

            {safePoints.map(sp => (
              <Marker key={sp.id} position={[sp.lat, sp.lon]} icon={safeIcon}>
                <Popup><strong>{sp.name}</strong><br />{sp.kind}</Popup>
              </Marker>
            ))}

            {sosList.map((s, i) => (
              <Marker key={`${s.device_id}-${i}`} position={[s.lat, s.lon]} icon={sosIcon}>
                <Popup>
                  <strong>{s.name ?? 'Citizen'}</strong><br />
                  <span>{s.message}</span><br />
                  <span className="mono" style={{ fontSize: 11 }}>{new Date(s.updated_at).toLocaleTimeString()}</span>
                  <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <button className="btn btn-safe btn-sm" onClick={() => resolveSos(s.device_id)}>
                      <CheckCircle size={14} weight="fill" /> Resolve SOS
                    </button>
                    {logMode && (
                      <>
                        <select className="input" style={{ minHeight: 34 }} value={logState} onChange={e => setLogState(e.target.value)}>
                          {['warned', 'checked', 'not_home', 'refused', 'needs_help', 'evacuated'].map(st => <option key={st} value={st}>{st}</option>)}
                        </select>
                        <input className="input" style={{ minHeight: 34 }} placeholder="Note" value={logNote} onChange={e => setLogNote(e.target.value)} />
                        <button className="btn btn-primary btn-sm" onClick={() => logDoor(s.lat, s.lon, alerts[0]?.id)}>
                          {t('console.responder.mark_warned')}
                        </button>
                      </>
                    )}
                  </div>
                </Popup>
              </Marker>
            ))}

            {unacked.map((c, i) => (
              <Circle key={i} center={[c.lat, c.lon]} radius={300} pathOptions={{ color: '#c2410c', fillColor: '#c2410c', fillOpacity: 0.22, weight: 2 }}>
                <Popup>{t('console.responder.unacked', { n: c.count })}</Popup>
              </Circle>
            ))}
          </MapContainer>
        </div>

        {/* SOS & Door Log Sidebar */}
        <div className="card map-sidebar">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <h3>Active SOS Dispatch ({sosList.length})</h3>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' }}>
              <input type="checkbox" checked={logMode} onChange={e => setLogMode(e.target.checked)} style={{ accentColor: '#000' }} />
              Door Log Mode
            </label>
          </div>

          {sosList.length === 0 ? (
            <p style={{ fontSize: '0.875rem' }}>No active SOS requests.</p>
          ) : (
            sosList.map(s => (
              <div key={s.device_id} className="card-elevated tier-emergency" style={{ padding: 14 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <strong>{s.name}</strong>
                  <span className="mono" style={{ fontSize: 11 }}>{new Date(s.updated_at).toLocaleTimeString()}</span>
                </div>
                {s.dangerKind === 'personal_danger' && (
                  <div className="mono" style={{ fontSize: 11, fontWeight: 700, color: 'var(--emergency)', marginTop: 2 }}>
                    PERSONAL DANGER · TARGET: {s.notifyTarget === 'police' ? 'POLICE ONLY' : 'FAMILY & POLICE'}
                  </div>
                )}
                <p style={{ fontSize: '0.85rem', margin: '4px 0 8px' }}>{s.message}</p>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <span className="mono" style={{ fontSize: 11 }}>{s.lat.toFixed(4)}, {s.lon.toFixed(4)}</span>
                  <button className="btn btn-safe btn-sm" onClick={() => resolveSos(s.device_id)}>Mark Safe</button>
                </div>
              </div>
            ))
          )}

          {doorLogs.length > 0 && (
            <>
              <hr className="divider" />
              <h3>Recent Door Logs ({doorLogs.length})</h3>
              {doorLogs.slice(0, 6).map(dl => (
                <div key={dl.id} className="card-elevated" style={{ padding: 10 }}>
                  <div className="mono" style={{ fontSize: 12 }}>
                    <strong>{dl.state}</strong> · {dl.lat.toFixed(4)}, {dl.lon.toFixed(4)}
                  </div>
                  {dl.note && <div style={{ fontSize: '0.82rem', color: 'var(--color-smoke)' }}>{dl.note}</div>}
                </div>
              ))}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
