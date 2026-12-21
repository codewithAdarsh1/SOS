// App.jsx — Root shell with strict separation: Citizen Shell vs Dedicated Staff Command Portal
import { useEffect, useRef, useState } from 'react';
import { BrowserRouter, Routes, Route, NavLink, Link, Navigate, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { House, Users, MapTrifold, BellRinging, GearSix, ShieldCheck } from '@phosphor-icons/react';

import { AppProvider, useAppState } from './store.js';
import api from './api.js';
import { connectSSE, disconnectSSE } from './sse.js';
import { ToastContainer } from './components/index.jsx';
import PermissionGate from './components/PermissionGate.jsx';
import {
  initHapticsAndAudioUnlock,
  playCivilSiren,
  startEmergencyVibrationLoop,
  triggerSwNotificationAlert,
  vibrateSOSBurst,
} from './utils/haptics.js';
import { getFullReadiness, syncPushSubscriptionIfGranted } from './utils/permissions.js';

import Onboarding from './screens/Onboarding.jsx';
import Home from './screens/Home.jsx';
import Family from './screens/Family.jsx';
import AddFamily from './screens/AddFamily.jsx';
import MapScreen from './screens/MapScreen.jsx';
import Report from './screens/Report.jsx';
import AlertDetail, { AlertHistory } from './screens/AlertDetail.jsx';
import Settings from './screens/Settings.jsx';
import StaffLogin from './screens/StaffLogin.jsx';
import ConsolePage from './console/index.jsx';

function mirrorTokenToIndexedDB(token) {
  if (!token || !('indexedDB' in window)) return;
  try {
    const req = indexedDB.open('chetawani', 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
    };
    req.onsuccess = () => {
      const tx = req.result.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(token, 'chetawani_token');
    };
  } catch {}
}

function Inner() {
  const { state, dispatch, toast } = useAppState();
  const { t, i18n } = useTranslation();
  const [bootstrapped, setBootstrapped] = useState(false);
  const [readiness, setReadiness] = useState(null);
  const [gateBypassed, setGateBypassed] = useState(() => sessionStorage.getItem('chetawaniGateBypassed') === '1');
  const sseRef = useRef(null);
  const lastGeoCellRef = useRef('');
  const audioUnlockedRef = useRef(false);
  audioUnlockedRef.current = Boolean(state.device?.audioUnlocked || state.device?.audio_unlocked);

  const refreshReadiness = async () => {
    const r = await getFullReadiness();
    setReadiness(r);
    return r;
  };

  const loadGeoContext = async (lat, lon) => {
    const cellKey = `${Number(lat).toFixed(2)},${Number(lon).toFixed(2)}`;
    if (lastGeoCellRef.current === cellKey) return;
    lastGeoCellRef.current = cellKey;
    try {
      const [geo, boot] = await Promise.all([
        api.getGeoContext(lat, lon),
        api.bootstrap(lat, lon),
      ]);
      dispatch({ type: 'SET_GEO_CONTEXT', payload: geo });
      dispatch({ type: 'SET_BOOTSTRAP', payload: boot });
    } catch {}
  };

  useEffect(() => {
    initHapticsAndAudioUnlock();

    const onBeforeInstall = (e) => {
      e.preventDefault();
      window.__chetawaniInstallPrompt = e;
      window.dispatchEvent(new Event('chetawani-install-ready'));
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);

    const onSwMsg = (evt) => {
      if (evt.data?.type === 'PUSH_ALERT' && evt.data.payload) {
        const p = evt.data.payload;
        if (p.alertId || p.tier === 'emergency') {
          dispatch({
            type: 'ADD_ALERT',
            payload: {
              ...p,
              id: p.alertId || (p.kind === 'test' ? 'preview-test-alarm' : `push-${Date.now()}`),
              hazard: p.hazard || 'flood',
            },
          });
        }
        startEmergencyVibrationLoop({ title: p.title || 'Chetawani Alert', body: p.body || '' });
        if (audioUnlockedRef.current) playCivilSiren();
      }
    };
    navigator.serviceWorker?.addEventListener('message', onSwMsg);

    (async () => {
      let token = localStorage.getItem('deviceToken');
      let deviceId = localStorage.getItem('deviceId');

      if (!token) {
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const lang = ['ne', 'en'].includes(navigator.language?.slice(0, 2)) ? navigator.language.slice(0, 2) : 'ne';
            const data = await api.register({ lang });
            token = data.token;
            deviceId = data.deviceId;
            localStorage.setItem('deviceToken', token);
            localStorage.setItem('deviceId', deviceId);
            break;
          } catch {
            await new Promise(r => setTimeout(r, 500));
          }
        }
      }

      if (token) mirrorTokenToIndexedDB(token);

      const [bootRes, meRes, statusRes, famRes] = await Promise.allSettled([
        api.bootstrap(),
        api.getMe(),
        api.getStatus(),
        api.getFamily(),
      ]);

      if (bootRes.status === 'fulfilled') {
        dispatch({ type: 'SET_BOOTSTRAP', payload: bootRes.value });
      }
      if (meRes.status === 'fulfilled' && meRes.value?.device) {
        dispatch({ type: 'SET_DEVICE', payload: meRes.value.device });
        if (meRes.value.device.cell_lat && meRes.value.device.cell_lon) {
          loadGeoContext(meRes.value.device.cell_lat, meRes.value.device.cell_lon);
        }
      }
      if (statusRes.status === 'fulfilled' && statusRes.value?.status) {
        dispatch({ type: 'SET_MY_STATUS', payload: statusRes.value.status });
      }
      if (famRes.status === 'fulfilled' && famRes.value) {
        dispatch({ type: 'SET_FAMILY', payload: famRes.value.circles ?? [] });
        dispatch({ type: 'SET_PENDING_REQUESTS', payload: famRes.value.pendingRequests ?? [] });
      }

      await syncPushSubscriptionIfGranted().catch(() => {});
      await refreshReadiness().catch(() => {});
      setBootstrapped(true);
    })();

    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      navigator.serviceWorker?.removeEventListener('message', onSwMsg);
    };
  }, []);

  // SSE live connection
  useEffect(() => {
    if (!bootstrapped) return;
    const token = localStorage.getItem('deviceToken');
    if (!token) return;

    const handlers = {
      alert: (data) => {
        dispatch({ type: 'ADD_ALERT', payload: data });
        const vib = vibrateSOSBurst();
        if (!vib) {
          triggerSwNotificationAlert({
            title: `Chetawani ${(data?.tier || 'alert').toUpperCase()}`,
            body: 'Emergency or warning alert active in your area — open Chetawani.',
            tag: data?.id ? `alert-${data.id}` : 'chetawani-sse-alert',
            url: data?.id ? `/alert/${data.id}` : '/',
            emergency: data?.tier === 'emergency' || data?.tier === 'warning',
          });
        }
        if (audioUnlockedRef.current && data?.tier !== 'watch') {
          playCivilSiren();
        }
      },
      alert_cancelled: (data) => {
        if (data?.id) dispatch({ type: 'REMOVE_ALERT', payload: data.id });
        toast('Alert cancelled by verifier');
      },
      active_alerts: (data) => {
        if (Array.isArray(data)) data.forEach(a => dispatch({ type: 'ADD_ALERT', payload: a }));
      },
      family_status: (data) => {
        dispatch({ type: 'UPDATE_FAMILY_STATUS', payload: data });
        if (data?.state === 'need_help') {
          const vib = vibrateSOSBurst();
          if (!vib) {
            triggerSwNotificationAlert({
              title: `${data.dangerKind === 'personal_danger' ? 'PERSONAL DANGER' : 'URGENT SOS'}: ${data.name || 'Family member'}`,
              body: `Needs help${data.areaName ? ` in ${data.areaName}` : ''}`,
              tag: `sos-fam-${data.deviceId || 'member'}`,
              url: data.lat != null ? `/map?focusLat=${data.lat}&focusLon=${data.lon}` : '/family',
              emergency: true,
            });
          }
          if (audioUnlockedRef.current) playCivilSiren();
          const tag = data.dangerKind === 'personal_danger' ? 'PERSONAL DANGER' : 'URGENT SOS';
          toast(`${tag}: ${data.name || 'Family member'} needs help${data.areaName ? ` in ${data.areaName}` : ''}!`, 7000);
          api.getFamily().then(fam => {
            dispatch({ type: 'SET_FAMILY', payload: fam.circles ?? [] });
          }).catch(() => {});
        } else if (data?.state === 'safe') {
          toast(`${data.name || 'Family member'} marked Safe`);
        }
      },
      sos_alert: (data) => {
        dispatch({ type: 'ADD_SOS_EVENT', payload: data });
        const vib = vibrateSOSBurst();
        if (!vib) {
          triggerSwNotificationAlert({
            title: `${data.dangerKind === 'personal_danger' ? 'PERSONAL DANGER' : 'SOS Alert'}: ${data.name || 'Citizen'}`,
            body: `Needs help${data.areaName ? ` (${data.areaName})` : ''}`,
            tag: `sos-staff-${data.deviceId || 'citizen'}`,
            url: '/staff/responder',
            emergency: true,
          });
        }
        if (audioUnlockedRef.current) playCivilSiren();
        const tag = data.dangerKind === 'personal_danger' ? 'PERSONAL DANGER' : 'SOS alert';
        toast(`${tag}: ${data.name || 'Citizen'} needs help${data.areaName ? ` (${data.areaName})` : ''}`);
      },
      sos_resolved: (data) => {
        if (data?.deviceId) dispatch({ type: 'REMOVE_SOS_EVENT', payload: data.deviceId });
      },
      join_request: (data) => {
        dispatch({ type: 'ADD_JOIN_REQUEST', payload: data });
        toast(t('family.join_request', { name: data.requesterName || 'Someone' }));
      },
      join_accepted: (data) => {
        dispatch({ type: 'SET_JOIN_ACCEPTED', payload: data });
        api.getFamily().then(fam => {
          dispatch({ type: 'SET_FAMILY', payload: fam.circles ?? [] });
          dispatch({ type: 'SET_PENDING_REQUESTS', payload: fam.pendingRequests ?? [] });
        }).catch(() => {});
        toast(t('family.add.accepted'));
      },
      queue_update: (data) => dispatch({ type: 'QUEUE_UPDATE', payload: data }),
      unacknowledged: (data) => dispatch({ type: 'SET_UNACKNOWLEDGED', payload: data }),
    };

    sseRef.current = connectSSE(token, handlers);
    return () => {
      if (sseRef.current) disconnectSSE(sseRef.current);
    };
  }, [bootstrapped]);

  // Real GPS watch + automatic dynamic geo-context load for anywhere in Nepal
  useEffect(() => {
    if (!bootstrapped || !navigator.geolocation) return;
    const id = navigator.geolocation.watchPosition(
      (pos) => {
        const { latitude, longitude } = pos.coords;
        dispatch({ type: 'SET_LOCATION', payload: { lat: latitude, lon: longitude } });
        const lang = i18n.language?.slice(0, 2) === 'en' ? 'en' : 'ne';
        api.updateCell(latitude, longitude, lang).catch(() => {});
        loadGeoContext(latitude, longitude);
      },
      () => {},
      { enableHighAccuracy: false, maximumAge: 60000 }
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [bootstrapped]);

  if (!bootstrapped) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100dvh', flexDirection: 'column', gap: 16 }}>
        <div className="pulse-orb" style={{ width: 52, height: 52 }} />
        <span className="mono" style={{ color: 'var(--color-smoke)' }}>CHETAWANI · LOADING</span>
      </div>
    );
  }

  const onboarded = state.onboarded || ['true', '1'].includes(localStorage.getItem('onboarded'));
  if (!onboarded) {
    return (
      <>
        <Onboarding
          onComplete={() => {
            localStorage.setItem('onboarded', 'true');
            dispatch({ type: 'SET_ONBOARDED' });
          }}
        />
        <ToastContainer />
      </>
    );
  }

  // Show mandatory PermissionGate on launch until Notifications (with Push) & GPS are active (except staff/invite flows)
  const pathname = typeof window !== 'undefined' ? window.location.pathname : '/';
  const skipGatePath =
    pathname.startsWith('/staff') ||
    pathname.startsWith('/console') ||
    pathname.startsWith('/i/') ||
    pathname.startsWith('/add-family');
  const missingCriticalPerm = readiness && (!readiness.pushSubscribed || readiness.geoPerm !== 'granted');

  if (!skipGatePath && !gateBypassed && missingCriticalPerm) {
    return (
      <>
        <PermissionGate
          readiness={readiness}
          onRefreshReadiness={refreshReadiness}
          onBypass={() => {
            sessionStorage.setItem('chetawaniGateBypassed', '1');
            setGateBypassed(true);
          }}
        />
        <ToastContainer />
      </>
    );
  }

  const isStaff = ['verifier', 'responder', 'admin'].includes(state.device?.role);

  return (
    <BrowserRouter>
      <ShellRouter isStaff={isStaff} />
      <ToastContainer />
    </BrowserRouter>
  );
}

function ShellRouter({ isStaff }) {
  const location = useLocation();
  const inStaffRoute = location.pathname.startsWith('/staff') || location.pathname.startsWith('/console');

  // If accessing /staff/* (Command Mode) and not staff login: use dedicated Staff Portal Shell
  if (inStaffRoute && location.pathname !== '/staff-login') {
    return (
      <Routes>
        <Route path="/staff" element={<ConsolePage />} />
        <Route path="/staff/queue" element={<ConsolePage initialTab="queue" />} />
        <Route path="/staff/compose" element={<ConsolePage initialTab="compose" />} />
        <Route path="/staff/responder" element={<ConsolePage initialTab="responder" />} />
        <Route path="/staff/admin" element={<ConsolePage initialTab="admin" />} />
        <Route path="/console" element={<Navigate to="/staff" replace />} />
        <Route path="/console/queue" element={<Navigate to="/staff/queue" replace />} />
        <Route path="/console/compose" element={<Navigate to="/staff/compose" replace />} />
        <Route path="/console/responder" element={<Navigate to="/staff/responder" replace />} />
        <Route path="/console/admin" element={<Navigate to="/staff/admin" replace />} />
        <Route path="*" element={<Navigate to={isStaff ? '/staff' : '/staff-login'} replace />} />
      </Routes>
    );
  }

  return <CitizenShell isStaff={isStaff} />;
}

function CitizenShell({ isStaff }) {
  const { t, i18n } = useTranslation();
  const { state } = useAppState();
  const location = useLocation();
  const isEn = i18n.language?.startsWith('en');

  const toggleLanguage = () => {
    const nextLang = isEn ? 'ne' : 'en';
    i18n.changeLanguage(nextLang);
    api.updateMe({ lang: nextLang }).catch(() => {});
  };

  const params = new URLSearchParams(location.search);
  const inviteParam = params.get('invite');
  if (inviteParam && location.pathname === '/') {
    return <Navigate to={`/add-family?invite=${encodeURIComponent(inviteParam)}`} replace />;
  }

  return (
    <div className="app-shell">
      <div className="prototype-strip">
        <span style={{ width: 6, height: 6, borderRadius: 9999, background: state.activeAlerts.length > 0 ? 'var(--warning)' : 'var(--safe)' }} />
        <span>{t('app.prototype')}</span>
      </div>

      {/* Pure Citizen Top Bar — ZERO staff clutter for citizens; subtle Staff badge only if authenticated as staff */}
      <header className="top-nav">
        <div className="top-nav-inner">
          <Link to="/" className="brand-wordmark">
            <span className="brand-dot" />
            <span>Chetawani</span>
          </Link>

          <nav className="desktop-nav-links" aria-label="Citizen navigation">
            <NavLink to="/" end className={({ isActive }) => `nav-pill-link ${isActive ? 'active' : ''}`}>
              <House size={16} />
              <span>{t('nav.home')}</span>
            </NavLink>
            <NavLink to="/family" className={({ isActive }) => `nav-pill-link ${isActive ? 'active' : ''}`}>
              <Users size={16} />
              <span>{t('nav.family')}</span>
            </NavLink>
            <NavLink to="/map" className={({ isActive }) => `nav-pill-link ${isActive ? 'active' : ''}`}>
              <MapTrifold size={16} />
              <span>{t('nav.map')}</span>
            </NavLink>
            <NavLink to="/alerts" className={({ isActive }) => `nav-pill-link ${isActive ? 'active' : ''}`}>
              <BellRinging size={16} />
              <span>{t('nav.alerts')}</span>
            </NavLink>
          </nav>

          <div className="top-nav-actions">
            {isStaff && (
              <Link to="/staff" className="icon-pill-btn mono" style={{ background: '#000', color: '#fff', borderColor: '#000', padding: '0 10px' }}>
                <ShieldCheck size={14} weight="fill" />
                <span>{state.device?.role?.toUpperCase()}</span>
              </Link>
            )}
            <button className="icon-pill-btn mono" onClick={toggleLanguage} title="Switch language">
              {isEn ? 'ने' : 'EN'}
            </button>
            <NavLink
              to="/settings"
              className={({ isActive }) => `icon-pill-btn hide-on-mobile ${isActive ? 'active' : ''}`}
              aria-label={t('nav.settings')}
              title={t('nav.settings')}
            >
              <GearSix size={16} />
              <span>{t('nav.settings')}</span>
            </NavLink>
          </div>
        </div>
      </header>

      <main className="page-main">
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/family" element={<Family />} />
          <Route path="/add-family" element={<AddFamily />} />
          <Route path="/i/:token" element={<InviteForward />} />
          <Route path="/map" element={<MapScreen />} />
          <Route path="/report" element={<Report />} />
          <Route path="/alerts" element={<AlertHistory />} />
          <Route path="/alert/:id" element={<AlertDetail />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/staff-login" element={<StaffLogin />} />
          <Route path="*" element={<Home />} />
        </Routes>
      </main>

      <nav className="bottom-dock-wrap" aria-label="Mobile citizen navigation">
        <div className="bottom-dock">
          <NavLink to="/" end className={({ isActive }) => (isActive ? 'active' : '')}>
            <House size={19} weight="fill" />
            <span>{t('nav.home')}</span>
          </NavLink>
          <NavLink to="/family" className={({ isActive }) => (isActive ? 'active' : '')}>
            <Users size={19} weight="fill" />
            <span>{t('nav.family')}</span>
          </NavLink>
          <NavLink to="/map" className={({ isActive }) => (isActive ? 'active' : '')}>
            <MapTrifold size={19} weight="fill" />
            <span>{t('nav.map')}</span>
          </NavLink>
          <NavLink to="/alerts" className={({ isActive }) => (isActive ? 'active' : '')}>
            <BellRinging size={19} weight="fill" />
            <span>{t('nav.alerts')}</span>
          </NavLink>
          <NavLink to="/settings" className={({ isActive }) => (isActive ? 'active' : '')}>
            <GearSix size={19} weight="fill" />
            <span>{t('nav.settings')}</span>
          </NavLink>
        </div>
      </nav>
    </div>
  );
}

function InviteForward() {
  const location = useLocation();
  const token = location.pathname.split('/i/')[1];
  return <Navigate to={`/add-family?invite=${encodeURIComponent(token || '')}`} replace />;
}

export default function App() {
  return (
    <AppProvider>
      <Inner />
    </AppProvider>
  );
}
