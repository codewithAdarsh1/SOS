// store.js — Global app state (device, live geoContext, status, alerts, family, settings)
import { createContext, useContext, useReducer, useEffect, createElement } from 'react';

const AppContext = createContext(null);

export function normalizeDevice(d) {
  if (!d) return null;
  return {
    ...d,
    permNotify: Boolean(d.permNotify ?? d.perm_notify),
    audioUnlocked: Boolean(d.audioUnlocked ?? d.audio_unlocked),
    cellLat: d.cellLat ?? d.cell_lat ?? null,
    cellLon: d.cellLon ?? d.cell_lon ?? null,
  };
}

const initialState = {
  device: null,
  myStatus: 'unknown',
  statusUpdatedAt: null,
  onboarded: false,
  activeAlerts: [],
  family: [],
  pendingRequests: [],
  joinAccepted: null,
  bootstrap: null,
  geoContext: null,      // { area: { name, name_i18n }, telemetry: { D, rain3h, rain24h, maxMag }, safePoints: [] }
  location: null,        // { lat, lon }
  queueUpdate: null,
  sosAlerts: [],         // live responder/family SOS events
  dismissedAlertIds: JSON.parse(sessionStorage.getItem('dismissedAlertIds') || '[]'),
  unacknowledged: null,
  textSize: 'medium',
  highContrast: false,
  reduceMotion: false,
  readAloud: true,
  toast: null,
};

function reducer(state, action) {
  switch (action.type) {
    case 'SET_DEVICE':
      return { ...state, device: normalizeDevice(action.payload) };
    case 'SET_MY_STATUS':
      return { ...state, myStatus: action.payload.state, statusUpdatedAt: action.payload.updatedAt ?? new Date().toISOString() };
    case 'SET_ONBOARDED':
      return { ...state, onboarded: true };
    case 'SET_ALERTS':
      return { ...state, activeAlerts: action.payload };
    case 'ADD_ALERT': {
      if (action.payload?.template_key === 'any.cancelled.v1') return state;
      return {
        ...state,
        activeAlerts: [
          action.payload,
          ...state.activeAlerts.filter(a => (a.id ?? a.alertId) !== (action.payload.id ?? action.payload.alertId)),
        ],
      };
    }
    case 'REMOVE_ALERT':
      return {
        ...state,
        activeAlerts: state.activeAlerts.filter(a => (a.id ?? a.alertId) !== action.payload),
      };
    case 'SET_FAMILY':
      return { ...state, family: action.payload };
    case 'SET_PENDING_REQUESTS':
      return { ...state, pendingRequests: action.payload };
    case 'UPDATE_FAMILY_STATUS': {
      if (action.payload?.type === 'join_accepted') {
        return { ...state, joinAccepted: action.payload };
      }
      return {
        ...state,
        family: state.family.map(c => ({
          ...c,
          members: (c.members ?? []).map(m =>
            m.device_id === action.payload.deviceId
              ? {
                  ...m,
                  state: action.payload.state,
                  status_at: action.payload.updatedAt,
                  message: action.payload.message ?? m.message,
                  lat: action.payload.lat ?? m.lat,
                  lon: action.payload.lon ?? m.lon,
                  areaName: action.payload.areaName ?? m.areaName,
                  nearestSafe: action.payload.nearestSafe ?? m.nearestSafe,
                  activeAlertsNearby: action.payload.activeAlertsNearby ?? m.activeAlertsNearby,
                  preciseLocation: action.payload.precise ?? m.preciseLocation,
                }
              : m
          ),
        })),
      };
    }
    case 'DISMISS_ALERT': {
      const next = Array.from(new Set([...(state.dismissedAlertIds ?? []), action.payload]));
      try { sessionStorage.setItem('dismissedAlertIds', JSON.stringify(next)); } catch {}
      return { ...state, dismissedAlertIds: next };
    }
    case 'REMOVE_SOS_EVENT':
      return {
        ...state,
        sosAlerts: state.sosAlerts.filter(s => s.deviceId !== action.payload && s.device_id !== action.payload),
      };
    case 'ADD_JOIN_REQUEST': {
      const exists = state.pendingRequests.some(r => r.requesterId === action.payload.requesterId);
      if (exists) return state;
      return { ...state, pendingRequests: [...state.pendingRequests, action.payload] };
    }
    case 'REMOVE_JOIN_REQUEST':
      return { ...state, pendingRequests: state.pendingRequests.filter(r => r.requesterId !== action.payload) };
    case 'SET_JOIN_ACCEPTED':
      return { ...state, joinAccepted: action.payload };
    case 'SET_BOOTSTRAP':
      return {
        ...state,
        bootstrap: action.payload,
        activeAlerts: action.payload?.activeAlerts ?? state.activeAlerts,
      };
    case 'SET_GEO_CONTEXT':
      return { ...state, geoContext: action.payload };
    case 'ADD_SOS_EVENT':
      return { ...state, sosAlerts: [action.payload, ...state.sosAlerts.slice(0, 19)] };
    case 'SET_TEXT_SIZE':
      return { ...state, textSize: action.payload };
    case 'SET_HIGH_CONTRAST':
      return { ...state, highContrast: action.payload };
    case 'SET_REDUCE_MOTION':
      return { ...state, reduceMotion: action.payload };
    case 'SET_READ_ALOUD':
      return { ...state, readAloud: action.payload };
    case 'QUEUE_UPDATE':
      return { ...state, queueUpdate: action.payload };
    case 'SET_UNACKNOWLEDGED':
      return { ...state, unacknowledged: action.payload };
    case 'SET_LOCATION':
      return { ...state, location: action.payload };
    case 'SHOW_TOAST':
      return { ...state, toast: action.payload };
    case 'CLEAR_TOAST':
      return { ...state, toast: null };
    default:
      return state;
  }
}

export function AppProvider({ children }) {
  const [state, dispatch] = useReducer(reducer, {
    ...initialState,
    textSize: localStorage.getItem('textSize') || 'medium',
    highContrast: localStorage.getItem('highContrast') === 'true',
    reduceMotion: localStorage.getItem('reduceMotion') === 'true',
    readAloud: localStorage.getItem('readAloud') !== 'false',
    onboarded: ['true', '1'].includes(localStorage.getItem('onboarded')),
  });

  useEffect(() => {
    document.documentElement.dataset.textSize = state.textSize || 'medium';
    document.documentElement.dataset.contrast = state.highContrast ? 'high' : 'normal';
    document.documentElement.dataset.reduceMotion = state.reduceMotion ? 'true' : 'false';
  }, [state.textSize, state.highContrast, state.reduceMotion]);

  return createElement(AppContext.Provider, { value: { state, dispatch } }, children);
}

export function useAppState() {
  const ctx = useContext(AppContext);
  const toast = (message, duration = 4000) => {
    ctx.dispatch({ type: 'SHOW_TOAST', payload: message });
    setTimeout(() => ctx.dispatch({ type: 'CLEAR_TOAST' }), duration);
  };
  return { ...ctx, toast };
}

export function useToast() {
  const { toast } = useAppState();
  return toast;
}
