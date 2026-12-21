// api.js — API client
const BASE = '/api';

function getToken() {
  return localStorage.getItem('deviceToken');
}

async function request(method, path, body) {
  const token = getToken();
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const opts = { method, headers };
  if (body !== undefined) opts.body = JSON.stringify(body);

  const res = await fetch(BASE + path, opts);
  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    const e = new Error(data?.error?.message ?? 'Request failed');
    e.code = data?.error?.code;
    e.details = data?.error?.details;
    e.status = res.status;
    throw e;
  }
  return data;
}

export const api = {
  // Devices
  register: (body) => request('POST', '/devices/register', body),
  setRole: (code) => request('POST', '/devices/role', { code }),
  updateCell: (lat, lon, lang) => request('PUT', '/devices/cell', { lat, lon, lang }),
  getMe: () => request('GET', '/devices/me'),
  updateMe: (body) => request('PATCH', '/devices/me', body),
  deleteMe: () => request('DELETE', '/devices/me'),

  // Push
  getPushKey: () => request('GET', '/push/key'),
  subscribePush: (subscription) => request('POST', '/push/subscribe', { subscription }),
  unsubscribePush: () => request('DELETE', '/push/subscribe'),
  testPush: (delaySec = 0) => request('POST', '/push/test', { delaySec }),

  // Bootstrap & Dynamic Geo Context
  bootstrap: (lat, lon) => {
    const qs = lat && lon ? `?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}` : '';
    return request('GET', `/bootstrap${qs}`);
  },
  getGeoContext: (lat, lon) => request('GET', `/geo/context?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`),
  searchGeo: (q) => request('GET', `/geo/search?q=${encodeURIComponent(q)}`),
  getGeoRoute: (fromLat, fromLon, toLat, toLon) =>
    request('GET', `/geo/route?fromLat=${fromLat}&fromLon=${fromLon}&toLat=${toLat}&toLon=${toLon}`),

  // Groq AI
  getAiStatus: () => request('GET', '/ai/status'),
  setAiKey: (apiKey) => request('PUT', '/ai/key', { apiKey }),
  aiDraftAlert: (body) => request('POST', '/ai/draft-alert', body),
  aiSituationBrief: () => request('POST', '/ai/situation-brief', {}),
  aiScanThreats: () => request('POST', '/ai/scan-threats', {}),
  aiEvacuate: (lat, lon) => request('POST', '/ai/evacuate', { lat, lon }),
  aiSafetyAdvice: (body) => request('POST', '/ai/safety-advice', body),

  // Alerts
  getActiveAlerts: (params = '') => request('GET', `/alerts/active${params}`),
  getPendingAlerts: () => request('GET', '/alerts/pending'),
  getAlertHistory: () => request('GET', '/alerts/history'),
  getAlert: (id) => request('GET', `/alerts/${id}`),
  ackAlert: (id, action) => request('POST', `/alerts/${id}/ack`, { action }),
  createAlert: (body) => request('POST', '/alerts', body),
  approveAlert: (id) => request('POST', `/alerts/${id}/approve`),
  cancelAlert: (id, reason) => request('POST', `/alerts/${id}/cancel`, { reason }),
  getUnacknowledged: (id) => request('GET', `/alerts/${id}/unacknowledged`),

  // Reports
  createReport: (body) => request('POST', '/reports', body),
  getMyReports: () => request('GET', '/reports/mine'),
  getReportStatus: (id) => request('GET', `/reports/${id}/status`),
  getQueue: () => request('GET', '/reports/queue'),
  reviewReport: (id, body) => request('POST', `/reports/${id}/review`, body),

  // Family
  getFamily: () => request('GET', '/family'),
  createInvite: () => request('POST', '/family/invites'),
  previewInvite: (token) => request('GET', `/family/invites/preview?token=${encodeURIComponent(token)}`),
  redeemInvite: (token) => request('POST', '/family/invites/redeem', { token }),
  redeemByCode: (code) => request('POST', '/family/invites/redeem-by-code', { code }),
  acceptMember: (circleId, deviceId) => request('POST', `/family/members/${circleId}/${deviceId}/accept`),
  leaveFamilyCircle: (circleId, deviceId) => request('DELETE', `/family/members/${circleId}/${deviceId}`),

  // Status & SOS
  getStatus: () => request('GET', '/status'),
  updateStatus: (body) => request('PUT', '/status', body),
  sendSOS: (body) => request('POST', '/sos', body),
  getSOS: () => request('GET', '/sos'),

  // Door logs
  getDoorLogs: () => request('GET', '/door-logs'),
  logDoor: (body) => request('POST', '/door-logs', body),

  // Zones / Admin
  getZones: () => request('GET', '/zones'),
  getAdminOverview: () => request('GET', '/admin/overview'),
  runAdminReview: () => request('POST', '/admin/review/run', {}),
  resolveSOS: (deviceId) => request('POST', `/admin/sos/${deviceId}/resolve`, {}),
  createZone: (body) => request('POST', '/admin/zones', body),
  deleteZone: (id) => request('DELETE', `/admin/zones/${id}`),
  createSafePoint: (body) => request('POST', '/admin/safe-points', body),
  deleteSafePoint: (id) => request('DELETE', `/admin/safe-points/${id}`),
  createRoute: (body) => request('POST', '/admin/routes', body),
  deleteRoute: (id) => request('DELETE', `/admin/routes/${id}`),
  getAudit: () => request('GET', '/admin/audit'),
  getConfig: () => request('GET', '/admin/config'),
  setConfig: (key, value) => request('PUT', `/admin/config/${key}`, { value }),
  getDevices: () => request('GET', '/admin/devices'),
  setUserRole: (deviceId, role) => request('PUT', `/admin/users/${deviceId}/role`, { role }),
  getTemplates: () => request('GET', '/admin/templates'),
};

export default api;
