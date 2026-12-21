// console/Admin.jsx — Rich 6-Tab System Admin & Operations Board
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CheckCircle, WarningCircle, Sparkle, ArrowsClockwise, Trash, DownloadSimple, MapPin,
} from '@phosphor-icons/react';
import { MapContainer, TileLayer, Marker, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import api from '../api.js';
import { useAppState } from '../store.js';
import { PrimaryButton } from '../components/index.jsx';

const pickIcon = L.divIcon({
  html: `<div style="background:#000;color:#fff;border:2px solid #fff;border-radius:9999px;width:22px;height:22px;box-shadow:0 3px 10px rgba(0,0,0,0.4)"></div>`,
  className: '', iconSize: [22, 22], iconAnchor: [11, 11],
});

function AdminPinPicker({ pos, onPick }) {
  useMapEvents({ click(e) { onPick(e.latlng.lat, e.latlng.lng); } });
  return pos ? <Marker position={pos} icon={pickIcon} /> : null;
}

export default function Admin() {
  const { t } = useTranslation();
  const { toast } = useAppState();
  const [tab, setTab] = useState('overview');
  const [overview, setOverview] = useState(null);
  const [brief, setBrief] = useState(null);
  const [briefLoading, setBriefLoading] = useState(false);
  const [scanResult, setScanResult] = useState(null);
  const [scanning, setScanning] = useState(false);
  const [confirmingId, setConfirmingId] = useState(null);
  const [groqKeyInput, setGroqKeyInput] = useState('');
  const [audit, setAudit] = useState([]);
  const [chain, setChain] = useState(null);
  const [devices, setDevices] = useState([]);
  const [deviceFilter, setDeviceFilter] = useState('');
  const [safePoints, setSafePoints] = useState([]);
  const [zones, setZones] = useState([]);
  const [config, setConfig] = useState([]);
  const [loading, setLoading] = useState(false);

  const loadTab = (active) => {
    setLoading(true);
    if (active === 'overview') {
      api.getAdminOverview().then(d => setOverview(d)).catch(() => {}).finally(() => setLoading(false));
    } else if (active === 'audit') {
      api.getAudit().then(d => { setAudit(d.audit ?? []); setChain(d.chain ?? null); }).catch(() => {}).finally(() => setLoading(false));
    } else if (active === 'devices') {
      api.getDevices().then(d => setDevices(d.devices ?? [])).catch(() => {}).finally(() => setLoading(false));
    } else if (active === 'zones') {
      api.getZones().then(d => { setSafePoints(d.safePoints ?? []); setZones(d.zones ?? []); }).catch(() => {}).finally(() => setLoading(false));
    } else if (active === 'config') {
      api.getConfig().then(d => setConfig(d.config ?? [])).catch(() => {}).finally(() => setLoading(false));
    }
  };

  useEffect(() => { loadTab(tab); }, [tab]);

  const runSituationBrief = async () => {
    setBriefLoading(true);
    try {
      const b = await api.aiSituationBrief();
      setBrief(b);
    } catch {
      toast(t('error.generic'));
    }
    setBriefLoading(false);
  };

  const triggerTelemetryReview = async () => {
    try {
      await api.runAdminReview();
      toast('Live Open-Meteo + USGS review completed');
      loadTab('overview');
    } catch {
      toast(t('error.generic'));
    }
  };

  const runAiThreatScan = async () => {
    setScanning(true);
    try {
      const res = await api.aiScanThreats();
      setScanResult(res);
      toast(`AI scanned ${res.scannedAreas ?? 0} Nepal regions (${res.proposalsCreated?.length ?? 0} proposed, ${res.emergencyBypassed?.length ?? 0} auto-emergency)`);
      loadTab('overview');
    } catch {
      toast(t('error.generic'));
    }
    setScanning(false);
  };

  const confirmAiAlert = async (alertId) => {
    setConfirmingId(alertId);
    try {
      const res = await api.approveAlert(alertId);
      toast(`Confirmed & dispatched strictly to ${res.audienceSize ?? 0} devices in affected radius`);
      loadTab('overview');
    } catch (e) {
      toast(e.message || t('error.generic'));
    }
    setConfirmingId(null);
  };

  const rejectAiAlert = async (alertId) => {
    setConfirmingId(alertId);
    try {
      await api.cancelAlert(alertId, 'Dismissed by Admin after AI proposal review');
      toast('AI proposal dismissed');
      loadTab('overview');
    } catch {
      toast(t('error.generic'));
    }
    setConfirmingId(null);
  };

  const saveGroqKey = async () => {
    if (!groqKeyInput.trim()) return;
    try {
      await api.setAiKey(groqKeyInput.trim());
      toast('Groq API key enabled for runtime');
      setGroqKeyInput('');
      loadTab('overview');
    } catch {
      toast('Invalid Groq key format');
    }
  };

  const exportAudit = () => {
    const blob = new Blob([JSON.stringify({ chain, audit }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'chetawani-audit.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const TABS = [
    { key: 'overview', label: 'Overview & AI' },
    { key: 'zones', label: 'Zones & Safe Places' },
    { key: 'devices', label: 'Users & RBAC' },
    { key: 'config', label: t('console.admin.config') },
    { key: 'audit', label: t('console.admin.audit') },
  ];

  const k = overview?.kpis;

  return (
    <div className="screen" style={{ gap: 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h1>{t('console.admin.title')} Board</h1>
          <span className="mono" style={{ fontSize: 12, color: 'var(--color-smoke)' }}>
            LIVE TELEMETRY · RBAC · GROQ AI · AUDIT CHAIN
          </span>
        </div>
        <button className="btn btn-secondary btn-sm" onClick={() => loadTab(tab)}>
          <ArrowsClockwise size={15} /> Refresh
        </button>
      </div>

      <div className="scroll-tabs">
        {TABS.map(({ key, label }) => (
          <button
            key={key}
            className={`btn btn-sm ${tab === key ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {loading && <div style={{ textAlign: 'center', padding: 28 }}><span className="spinner" /></div>}

      {/* TAB 1: Overview, KPI Grid, Groq AI Situation Brief & Live Weather Review */}
      {tab === 'overview' && !loading && k && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          <div className="kpi-grid">
            {[
              { label: 'Registered Devices', value: k.totalDevices, sub: `${k.activeDevices24h} active 24h` },
              { label: 'Pending Reports', value: k.reports.pending, sub: `${k.reports.confirmed} confirmed · ${k.reports.rejected} rejected` },
              { label: 'Active Geo Alerts', value: k.activeAlerts, sub: `${k.pendingApprovals} pending 2-person` },
              { label: 'Active SOS Pins', value: k.activeSos, sub: k.activeSos > 0 ? 'Dispatch needed' : 'All clear', danger: k.activeSos > 0 },
              { label: 'Safe Places / Zones', value: `${k.safePoints} / ${k.zones}`, sub: 'Plus live OSM Overpass' },
              { label: 'Audit Chain', value: k.chain?.ok ? 'INTACT' : 'TAMPERED', sub: `${k.chain?.entries ?? 0} SHA-256 entries`, ok: k.chain?.ok },
            ].map(card => (
              <div key={card.label} className="card-elevated" style={{ padding: 'clamp(14px, 2.5vw, 20px)' }}>
                <div className="mono" style={{ fontSize: 11, color: 'var(--color-smoke)' }}>{card.label}</div>
                <div style={{
                  fontSize: 'clamp(1.6rem, 5vw, 2.25rem)', fontWeight: 300, letterSpacing: '-0.02em', margin: '4px 0',
                  color: card.danger ? 'var(--emergency)' : card.ok ? 'var(--safe)' : 'var(--color-ink)',
                }}>
                  {card.value}
                </div>
                <div className="mono" style={{ fontSize: 11, color: 'var(--color-ash)' }}>{card.sub}</div>
              </div>
            ))}
          </div>

          {/* Groq AI Ops Advisor + Runtime Key */}
          <div className="bento-grid bento-grid-2">
            <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Sparkle size={18} weight="fill" />
                  <h3>Groq AI Situation Brief</h3>
                </div>
                <span className={`pill ${k.groq.configured ? 'pill-safe' : 'pill-unknown'}`}>
                  {k.groq.configured ? `LIVE: ${k.groq.model}` : 'FALLBACK MODE'}
                </span>
              </div>

              {brief ? (
                <div className="card-elevated" style={{ padding: 16 }}>
                  <div className="mono" style={{ fontSize: 11, color: 'var(--color-ash)', marginBottom: 6 }}>
                    STATUS: {brief.statusLevel?.toUpperCase()} · SOURCE: {brief.source}
                  </div>
                  <p style={{ color: 'var(--color-ink)', marginBottom: 10 }}>{brief.brief}</p>
                  <ul style={{ paddingLeft: 18, fontSize: '0.88rem', color: 'var(--color-graphite)', display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {(brief.recommendations ?? []).map((r, i) => <li key={i}>{r}</li>)}
                  </ul>
                </div>
              ) : (
                <p style={{ fontSize: '0.9rem' }}>
                  Generate an operations synthesis across active SOS, queued reports, noise flags, and live telemetry.
                </p>
              )}

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <PrimaryButton className="btn-sm" loading={briefLoading} onClick={runSituationBrief}>
                  <Sparkle size={14} weight="fill" /> Generate Situation Brief
                </PrimaryButton>
                <button className="btn btn-secondary btn-sm" onClick={runAiThreatScan} disabled={scanning}>
                  {scanning ? 'Scanning Nepal…' : 'Run AI Threat Scan (All Regions)'}
                </button>
                <button className="btn btn-secondary btn-sm" onClick={triggerTelemetryReview}>
                  Sync Weather / USGS Now
                </button>
              </div>
            </div>

            <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <h3>Groq API Key Configuration</h3>
              <p style={{ fontSize: '0.875rem' }}>
                {k.groq.configured
                  ? 'GROQ_API_KEY is active. You can rotate the runtime key below.'
                  : 'Paste a Groq API key (`gsk_...`) to unlock live LLM triage & drafting right now without restarting.'}
              </p>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <input
                  className="input mono"
                  style={{ flex: '1 1 180px', minWidth: 0 }}
                  type="password"
                  placeholder="gsk_..."
                  value={groqKeyInput}
                  onChange={e => setGroqKeyInput(e.target.value)}
                />
                <PrimaryButton className="btn-sm" onClick={saveGroqKey} disabled={!groqKeyInput.trim()}>
                  Save Key
                </PrimaryButton>
              </div>

              {overview?.digests?.[0] && (
                <div className="card-elevated" style={{ padding: 14, marginTop: 'auto' }}>
                  <div className="mono" style={{ fontSize: 11, color: 'var(--color-ash)' }}>
                    HOURLY TERRAIN & WEATHER REVIEW ({new Date(overview.digests[0].generated_at).toLocaleString()})
                  </div>
                  <div className="mono" style={{ fontSize: 12, marginTop: 4 }}>
                    D={Number(overview.digests[0].signals?.D ?? 0).toFixed(2)} · Rain 3h={overview.digests[0].signals?.rain3h ?? 0}mm · Quake M{overview.digests[0].signals?.maxMag ?? 0}
                    {overview.digests[0].signals?.terrain ? ` · Elev ${overview.digests[0].signals.terrain.elevationM}m (${overview.digests[0].signals.terrain.slopeDeg}°)` : ''}
                  </div>
                  {overview.digests[0].signals?.terrain?.dominantRiskNote && (
                    <div style={{ fontSize: '0.82rem', color: 'var(--color-smoke)', marginTop: 4 }}>
                      {overview.digests[0].signals.terrain.dominantRiskNote}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Autonomous AI Threat Watchdog — Pending Confirmations & Emergency Bypass Log */}
          <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <WarningCircle size={18} weight="fill" />
                <h3>AI Watchdog — Pending Admin Confirmation ({overview?.aiPendingAlerts?.length ?? 0})</h3>
              </div>
              <span className="mono" style={{ fontSize: 11, color: 'var(--color-smoke)' }}>
                CONFIRMING SENDS STRICTLY TO AFFECTED GEO-RADIUS · CRITICAL EMERGENCIES AUTO-BYPASS
              </span>
            </div>

            {(overview?.aiPendingAlerts?.length ?? 0) === 0 ? (
              <p style={{ fontSize: '0.875rem' }}>
                No pending AI alert recommendations right now. Critical emergencies bypass automatically; Watch/Warning detections queue here for confirmation.
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {overview.aiPendingAlerts.map(a => (
                  <div key={a.id} className={`card-elevated tier-${a.tier}`} style={{ padding: 16 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                      <span className="mono" style={{ fontSize: 12, fontWeight: 600, textTransform: 'uppercase' }}>
                        {a.tier} · {a.hazard} · {a.params?.area || `${Number(a.center_lat).toFixed(3)}, ${Number(a.center_lon).toFixed(3)}`}
                      </span>
                      <span className="mono" style={{ fontSize: 11 }}>
                        Geofence radius: {((a.radius_m ?? 3000) / 1000).toFixed(1)} km · {a.auto_rule || 'proposal'}
                      </span>
                    </div>
                    <p style={{ margin: '6px 0 12px', fontSize: '0.9rem', color: 'var(--color-ink)' }}>
                      {a.reason?.reason || 'AI detected elevated hazard signals inside this geofenced area.'}
                    </p>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <PrimaryButton
                        className="btn-sm"
                        loading={confirmingId === a.id}
                        onClick={() => confirmAiAlert(a.id)}
                      >
                        <CheckCircle size={15} weight="fill" /> Confirm & Send to Affected Area Only
                      </PrimaryButton>
                      <button
                        className="btn btn-secondary btn-sm"
                        disabled={confirmingId === a.id}
                        onClick={() => rejectAiAlert(a.id)}
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {(overview?.aiBypassedAlerts?.length ?? 0) > 0 && (
              <div className="card-elevated tier-emergency" style={{ padding: 14 }}>
                <div className="mono" style={{ fontSize: 11, fontWeight: 700, marginBottom: 6 }}>
                  AUTONOMOUS AI EMERGENCY BYPASS ACTIVE ({overview.aiBypassedAlerts.length})
                </div>
                {overview.aiBypassedAlerts.map(b => (
                  <div key={b.id} style={{ fontSize: '0.875rem', marginTop: 4 }}>
                    <strong>{b.hazard?.toUpperCase()}</strong> in <strong>{b.params?.area || 'Target zone'}</strong> ({((b.radius_m ?? 3000) / 1000).toFixed(1)} km): {b.reason?.reason}
                  </div>
                ))}
              </div>
            )}

            {scanResult?.assessments?.length > 0 && (
              <div className="card-elevated" style={{ padding: 14 }}>
                <div className="mono" style={{ fontSize: 11, color: 'var(--color-smoke)', marginBottom: 8 }}>
                  LAST AI SCAN: {scanResult.scannedAreas} ACTIVE NEPAL REGIONS EVALUATED
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {scanResult.assessments.map((as, idx) => (
                    <div key={idx} className="mono" style={{ fontSize: 12, display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                      <span>
                        <strong>{as.area}</strong> ({as.hazard} · rain {as.telemetry?.rain3h ?? 0}mm · M{as.telemetry?.maxMag ?? 0})
                      </span>
                      <span>
                        action: <strong>{as.action}</strong> ({as.tier}) · {as.reasoning?.slice(0, 90)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: Zones & Safe Places w/ Interactive Map Click-to-Add */}
      {tab === 'zones' && !loading && (
        <ZonesAndSafePlacesAdmin
          safePoints={safePoints}
          zones={zones}
          onRefresh={() => loadTab('zones')}
        />
      )}

      {/* TAB 3: Users & RBAC Directory */}
      {tab === 'devices' && !loading && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <input
            className="input"
            placeholder="Search by device name, ID, or role (citizen / verifier / responder / admin)…"
            value={deviceFilter}
            onChange={e => setDeviceFilter(e.target.value)}
          />
          {devices
            .filter(d => !deviceFilter || `${d.name} ${d.id} ${d.role}`.toLowerCase().includes(deviceFilter.toLowerCase()))
            .map(d => (
              <div key={d.id} className="card-elevated" style={{ padding: 16 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <div>
                    <span style={{ fontWeight: 600 }}>{d.name ?? 'Anonymous'}</span>
                    <span className="mono" style={{ fontSize: 12, color: 'var(--color-ash)', marginLeft: 8 }}>{d.id.slice(0, 10)}</span>
                  </div>
                  <span className={`pill ${d.role === 'citizen' ? 'pill-unknown' : 'pill-safe'}`}>{d.role}</span>
                </div>
                <div className="mono" style={{ fontSize: 12, color: 'var(--color-smoke)', marginTop: 4 }}>
                  {d.lang} · trust {(d.trust * 100).toFixed(0)}% (✓{d.confirmed ?? 0}/✗{d.rejected ?? 0}) · push {d.perm_notify ? 'yes' : 'no'}
                  {d.cell_lat && ` · ${d.cell_lat.toFixed(3)}, ${d.cell_lon.toFixed(3)}`}
                </div>
                <div style={{ display: 'flex', gap: 6, marginTop: 10, flexWrap: 'wrap' }}>
                  {['citizen', 'verifier', 'responder', 'admin'].map(role => (
                    <button
                      key={role}
                      className={`btn btn-sm ${d.role === role ? 'btn-primary' : 'btn-secondary'}`}
                      style={{ minHeight: 32, padding: '0 12px', fontSize: 12 }}
                      onClick={async () => {
                        await api.setUserRole(d.id, role).catch(() => {});
                        setDevices(devs => devs.map(dev => dev.id === d.id ? { ...dev, role } : dev));
                        toast(`Updated ${d.id.slice(0, 6)} to ${role}`);
                      }}
                    >
                      {role}
                    </button>
                  ))}
                </div>
              </div>
            ))}
        </div>
      )}

      {/* TAB 4: Interactive Config Editor */}
      {tab === 'config' && !loading && (
        <ConfigEditor config={config} onUpdated={() => loadTab('config')} />
      )}

      {/* TAB 5: Audit Log */}
      {tab === 'audit' && !loading && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            {chain && (
              <div className={`card-elevated ${chain.ok ? 'pill-safe' : 'tier-emergency'}`} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 16px' }}>
                {chain.ok ? <CheckCircle size={18} weight="fill" /> : <WarningCircle size={18} weight="fill" />}
                <span className="mono" style={{ fontSize: 12 }}>
                  {chain.ok ? `HASH CHAIN VERIFIED · ${chain.entries} ENTRIES INTACT` : `CHAIN TAMPER DETECTED AT ID ${chain.tamperedId}`}
                </span>
              </div>
            )}
            <button className="btn btn-secondary btn-sm" onClick={exportAudit}>
              <DownloadSimple size={15} /> Export JSON
            </button>
          </div>

          {audit.map(row => (
            <div key={row.id} className="card-elevated" style={{ padding: '12px 16px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <span className="mono" style={{ fontSize: 12, color: 'var(--color-smoke)' }}>
                  #{row.id} · {new Date(row.at).toLocaleString()}
                </span>
                <span className="pill">{row.role ?? 'system'}</span>
              </div>
              <div style={{ fontWeight: 500, marginTop: 4 }}>{row.action}</div>
              <div className="mono" style={{ fontSize: 11, color: 'var(--color-ash)', marginTop: 2 }}>
                {row.entity} · actor {row.actor?.slice(0, 10)} · hash {row.hash?.slice(0, 14)}…
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ZonesAndSafePlacesAdmin({ safePoints, zones, onRefresh }) {
  const { state, toast } = useAppState();
  const [form, setForm] = useState({
    name: '', kind: 'evacuation',
    lat: String(state.location?.lat?.toFixed(5) || '26.51360'),
    lon: String(state.location?.lon?.toFixed(5) || '87.28080'),
    capacity: '',
  });
  const [zoneForm, setZoneForm] = useState({ name: '', lat: String(state.location?.lat?.toFixed(4) || '26.5136'), lon: String(state.location?.lon?.toFixed(4) || '87.2808'), radiusM: 15000 });
  const [saving, setSaving] = useState(false);

  const saveSafePoint = async () => {
    setSaving(true);
    try {
      await api.createSafePoint({
        name: form.name,
        name_i18n: { ne: form.name, en: form.name },
        kind: form.kind,
        lat: parseFloat(form.lat),
        lon: parseFloat(form.lon),
        capacity: form.capacity ? parseInt(form.capacity) : undefined,
      });
      toast('Verified safe point added');
      setForm(f => ({ ...f, name: '', capacity: '' }));
      onRefresh?.();
    } catch (e) {
      toast(e.message || 'Could not save safe point');
    }
    setSaving(false);
  };

  const saveZone = async () => {
    setSaving(true);
    try {
      await api.createZone({
        name: zoneForm.name,
        centerLat: parseFloat(zoneForm.lat),
        centerLon: parseFloat(zoneForm.lon),
        radiusM: parseInt(zoneForm.radiusM),
        hazards: ['flood', 'landslide', 'earthquake', 'fire'],
      });
      toast('Monitoring zone added');
      setZoneForm(z => ({ ...z, name: '' }));
      onRefresh?.();
    } catch (e) {
      toast(e.message || 'Could not create zone');
    }
    setSaving(false);
  };

  return (
    <div className="bento-grid bento-grid-2">
      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <h3>Add Safe Point (Tap Map to Pick Pin)</h3>
        <div className="card-elevated" style={{ padding: 0, height: 220, overflow: 'hidden' }}>
          <MapContainer center={[parseFloat(form.lat) || 26.5136, parseFloat(form.lon) || 87.2808]} zoom={13} style={{ width: '100%', height: '100%' }}>
            <TileLayer url="/api/tiles/{z}/{x}/{y}.png" />
            <AdminPinPicker
              pos={[parseFloat(form.lat) || 26.5136, parseFloat(form.lon) || 87.2808]}
              onPick={(la, lo) => {
                setForm(f => ({ ...f, lat: la.toFixed(5), lon: lo.toFixed(5) }));
                setZoneForm(z => ({ ...z, lat: la.toFixed(4), lon: lo.toFixed(4) }));
              }}
            />
          </MapContainer>
        </div>

        <input className="input" placeholder="Safe Place Name (e.g. Koshi Hospital Ground)" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} />
        <div className="btn-pair-grid">
          <select className="input" value={form.kind} onChange={e => setForm(f => ({ ...f, kind: e.target.value }))}>
            {['evacuation', 'hospital', 'shelter', 'high_ground', 'school', 'temple', 'open_field', 'water', 'other'].map(k => (
              <option key={k} value={k}>{k}</option>
            ))}
          </select>
          <input className="input mono" placeholder="Capacity" type="number" value={form.capacity} onChange={e => setForm(f => ({ ...f, capacity: e.target.value }))} />
        </div>
        <div className="btn-pair-grid">
          <input className="input mono" placeholder="Lat" type="number" step="0.00001" value={form.lat} onChange={e => setForm(f => ({ ...f, lat: e.target.value }))} />
          <input className="input mono" placeholder="Lon" type="number" step="0.00001" value={form.lon} onChange={e => setForm(f => ({ ...f, lon: e.target.value }))} />
        </div>
        <PrimaryButton loading={saving} onClick={saveSafePoint} disabled={!form.name || !form.lat || !form.lon}>
          <MapPin size={16} /> Save Verified Safe Point
        </PrimaryButton>

        <hr className="divider" />
        <h3>Add Monitoring Zone</h3>
        <input className="input" placeholder="Zone Name (e.g. Morang-Biratnagar Floodplain)" value={zoneForm.name} onChange={e => setZoneForm(z => ({ ...z, name: e.target.value }))} />
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input className="input mono" style={{ flex: '1 1 140px', minWidth: 0 }} placeholder="Radius (m)" type="number" value={zoneForm.radiusM} onChange={e => setZoneForm(z => ({ ...z, radiusM: e.target.value }))} />
          <PrimaryButton className="btn-sm" loading={saving} onClick={saveZone} disabled={!zoneForm.name}>Add Zone</PrimaryButton>
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="card">
          <h3 style={{ marginBottom: 10 }}>Verified Safe Points ({safePoints.length})</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {safePoints.map(sp => (
              <div key={sp.id} className="card-elevated" style={{ padding: '12px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <div>
                  <div style={{ fontWeight: 500 }}>{sp.name}</div>
                  <div className="mono" style={{ fontSize: 11, color: 'var(--color-ash)' }}>
                    {sp.kind} · {sp.lat.toFixed(4)}, {sp.lon.toFixed(4)} {sp.capacity ? `· cap ${sp.capacity}` : ''}
                  </div>
                </div>
                <button className="icon-pill-btn" onClick={async () => { await api.deleteSafePoint(sp.id); toast('Removed'); onRefresh?.(); }}>
                  <Trash size={14} />
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="card">
          <h3 style={{ marginBottom: 10 }}>Active Zones ({zones.length})</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {zones.map(z => (
              <div key={z.id} className="card-elevated" style={{ padding: '12px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <div>
                  <div style={{ fontWeight: 500 }}>{z.name}</div>
                  <div className="mono" style={{ fontSize: 11, color: 'var(--color-ash)' }}>
                    {z.center_lat.toFixed(3)}, {z.center_lon.toFixed(3)} · radius {(z.radius_m / 1000).toFixed(0)} km
                  </div>
                </div>
                <button className="icon-pill-btn" onClick={async () => { await api.deleteZone(z.id); toast('Zone deactivated'); onRefresh?.(); }}>
                  <Trash size={14} />
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function ConfigEditor({ config, onUpdated }) {
  const { toast } = useAppState();
  const [editing, setEditing] = useState({});

  const saveKey = async (key, val) => {
    try {
      await api.setConfig(key, val);
      toast(`Updated ${key}`);
      onUpdated?.();
    } catch {
      toast('Failed to update config');
    }
  };

  return (
    <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <h3>Live System Configuration</h3>
      {config.map(row => {
        const val = editing[row.key] ?? row.value;
        return (
          <div key={row.key} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 0', borderBottom: '1px solid var(--color-stone)', flexWrap: 'wrap' }}>
            <span className="mono" style={{ flex: '1 1 200px', minWidth: 0, fontWeight: 500 }}>{row.key}</span>
            <input
              className="input mono"
              style={{ flex: '1 1 160px', minWidth: 0, minHeight: 40 }}
              value={val}
              onChange={e => setEditing(ed => ({ ...ed, [row.key]: e.target.value }))}
            />
            <button
              className="btn btn-secondary btn-sm"
              disabled={val === row.value}
              onClick={() => saveKey(row.key, val)}
            >
              Save
            </button>
          </div>
        );
      })}
    </div>
  );
}
