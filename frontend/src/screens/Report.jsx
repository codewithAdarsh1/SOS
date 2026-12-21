// screens/Report.jsx — 3-step hazard report with interactive mini map pin & My Reports history
import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Waves, Mountains, Heartbeat, Fire, Prohibit, Warning, ArrowLeft, Crosshair, CheckCircle } from '@phosphor-icons/react';
import { MapContainer, TileLayer, Marker, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { PrimaryButton, ScoreBadge } from '../components/index.jsx';
import api from '../api.js';
import { useAppState } from '../store.js';
import { useNavigate } from 'react-router-dom';

const HAZARDS = [
  { key: 'flood',        labelKey: 'report.hazard.flood',        Icon: Waves },
  { key: 'landslide',    labelKey: 'report.hazard.landslide',    Icon: Mountains },
  { key: 'earthquake',   labelKey: 'report.hazard.earthquake',   Icon: Heartbeat },
  { key: 'fire',         labelKey: 'report.hazard.fire',         Icon: Fire },
  { key: 'road_blocked', labelKey: 'report.hazard.road_blocked', Icon: Prohibit },
  { key: 'other',        labelKey: 'report.hazard.other',        Icon: Warning },
];

const pinIcon = L.divIcon({
  html: `<div style="background:#b3141b;border:3px solid #fff;border-radius:9999px;width:22px;height:22px;box-shadow:0 3px 12px rgba(0,0,0,0.35)"></div>`,
  className: '',
  iconSize: [22, 22],
  iconAnchor: [11, 11],
});

function PinPicker({ position, onPick }) {
  useMapEvents({
    click(e) {
      onPick(e.latlng.lat, e.latlng.lng);
    },
  });
  return position ? <Marker position={position} icon={pinIcon} /> : null;
}

export default function Report() {
  const { t } = useTranslation();
  const { state, toast } = useAppState();
  const navigate = useNavigate();

  const defaultLat = state.location?.lat ?? state.device?.cellLat ?? 27.7172;
  const defaultLon = state.location?.lon ?? state.device?.cellLon ?? 85.3240;

  const [step, setStep] = useState(1);
  const [hazard, setHazard] = useState(null);
  const [lat, setLat] = useState(defaultLat);
  const [lon, setLon] = useState(defaultLon);
  const [description, setDescription] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(null);
  const [error, setError] = useState(null);
  const [myReports, setMyReports] = useState([]);

  const loadMine = () => {
    api.getMyReports().then(d => setMyReports(d.reports ?? [])).catch(() => {});
  };

  useEffect(() => { loadMine(); }, []);

  const proceedToStep2 = () => {
    navigator.geolocation?.getCurrentPosition(
      pos => { setLat(pos.coords.latitude); setLon(pos.coords.longitude); },
      () => {}
    );
    setStep(2);
  };

  const send = async () => {
    setSending(true);
    setError(null);
    try {
      const res = await api.createReport({
        hazard,
        lat: Number(lat),
        lon: Number(lon),
        devLat: state.location?.lat ?? state.device?.cellLat ?? undefined,
        devLon: state.location?.lon ?? state.device?.cellLon ?? undefined,
        description: description.trim() || undefined,
        clientCreatedAt: new Date().toISOString(),
      });
      setSent(res);
      loadMine();
      toast(t('report.sent.title'));
    } catch (e) {
      setError(e.code === 'report_rate_limited' ? t('report.rate_limited') : (e.message || t('error.generic')));
    }
    setSending(false);
  };

  if (sent) {
    return (
      <div className="screen screen-narrow" style={{ alignItems: 'center', justifyContent: 'center', textAlign: 'center', minHeight: '60vh' }}>
        <div className="card" style={{ width: '100%', maxWidth: 460 }}>
          <CheckCircle size={48} weight="fill" color="var(--safe)" style={{ marginBottom: 14 }} />
          <h2 style={{ marginBottom: 8 }}>{t('report.sent.title')}</h2>
          <p style={{ marginBottom: 16 }}>{t('report.sent.body')}</p>
          <div style={{ display: 'flex', justifyContent: 'center', gap: 10, marginBottom: 24 }}>
            <ScoreBadge score={sent.score ?? 0} />
            <span className="pill">{sent.tier}</span>
          </div>
          <PrimaryButton onClick={() => navigate('/')}>{t('common.done')}</PrimaryButton>
        </div>
      </div>
    );
  }

  return (
    <div className="screen screen-narrow" style={{ gap: 24 }}>
      <div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
          <button
            className="icon-pill-btn"
            onClick={() => step === 1 ? navigate(-1) : setStep(step - 1)}
            aria-label={t('common.back')}
          >
            <ArrowLeft size={18} />
          </button>
          <h1>{t('report.title')}</h1>
        </div>

        <div style={{ display: 'flex', gap: 6 }}>
          {[1, 2, 3].map(s => (
            <div key={s} style={{
              flex: 1, height: 3, borderRadius: 9999,
              background: s <= step ? 'var(--color-ink)' : 'var(--color-stone)',
            }} />
          ))}
        </div>
      </div>

      {step === 1 && (
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <h2>{t('report.step1.title')}</h2>
          <div className="tile-grid">
            {HAZARDS.map(({ key, labelKey, Icon }) => (
              <button
                key={key}
                className={`tile${hazard === key ? ' selected' : ''}`}
                onClick={() => setHazard(key)}
                aria-pressed={hazard === key}
              >
                <Icon size={32} weight={hazard === key ? 'fill' : 'regular'} />
                <span>{t(labelKey)}</span>
              </button>
            ))}
          </div>
          <PrimaryButton disabled={!hazard} onClick={proceedToStep2}>
            {t('common.next')}
          </PrimaryButton>
        </div>
      )}

      {step === 2 && (
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <div>
              <h2>{t('report.step2.title')}</h2>
              <p style={{ fontSize: '0.875rem', marginTop: 4 }}>{t('report.step2.adjust')}</p>
            </div>
            <button
              className="btn btn-secondary btn-sm"
              onClick={() => navigator.geolocation?.getCurrentPosition(p => { setLat(p.coords.latitude); setLon(p.coords.longitude); }, () => {})}
            >
              <Crosshair size={15} />
              {t('map.recenter')}
            </button>
          </div>

          <div className="card-elevated" style={{ padding: 0, height: 'clamp(220px, 38dvh, 280px)', overflow: 'hidden' }}>
            <MapContainer center={[lat, lon]} zoom={15} style={{ width: '100%', height: '100%' }}>
              <TileLayer url="/api/tiles/{z}/{x}/{y}.png" attribution="&copy; OSM &copy; CARTO" />
              <PinPicker position={[lat, lon]} onPick={(a, b) => { setLat(a); setLon(b); }} />
            </MapContainer>
          </div>

          <div className="mono" style={{ textAlign: 'center', color: 'var(--color-graphite)' }}>
            {lat.toFixed(5)}° N, {lon.toFixed(5)}° E
          </div>

          <PrimaryButton onClick={() => setStep(3)}>{t('common.next')}</PrimaryButton>
        </div>
      )}

      {step === 3 && (
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <h2>{t('report.step3.title')}</h2>
          <textarea
            className="input"
            placeholder={t('report.description.placeholder')}
            value={description}
            onChange={e => setDescription(e.target.value.slice(0, 500))}
          />
          <div className="mono" style={{ textAlign: 'right', color: 'var(--color-ash)', fontSize: 12 }}>
            {description.length} / 500
          </div>
          {error && <div className="card tier-emergency">{error}</div>}
          <PrimaryButton loading={sending} onClick={send}>{t('report.send')}</PrimaryButton>
        </div>
      )}

      {/* My Submitted Reports */}
      {myReports.length > 0 && (
        <section>
          <h3 style={{ marginBottom: 12 }}>{t('report.my_reports')}</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {myReports.map(r => (
              <div key={r.id} className="card-elevated" style={{ padding: '12px 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                <div>
                  <div style={{ fontWeight: 500 }}>{t(`report.hazard.${r.hazard}`)}</div>
                  <div className="mono" style={{ fontSize: 12, color: 'var(--color-ash)' }}>
                    {new Date(r.created_at).toLocaleString()}
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  {r.score != null && <ScoreBadge score={r.score} />}
                  <span className="pill">{t(`report.status.${r.status}`)}</span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
