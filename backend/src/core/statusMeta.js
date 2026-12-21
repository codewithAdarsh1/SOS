// core/statusMeta.js — Zero-schema-migration structured metadata for Disaster SOS vs Personal Danger targeting

const PREFIX = '__PD__:';

export function encodeStatusMeta({ kind = 'disaster_sos', notifyTarget = 'family_and_police', text = '' }) {
  const cleanText = String(text || '').trim();
  if (kind === 'disaster_sos' && notifyTarget === 'family_and_police') {
    return cleanText || 'SOS help requested';
  }
  return PREFIX + JSON.stringify({
    k: kind,
    t: notifyTarget,
    m: cleanText || (kind === 'personal_danger' ? 'Personal danger alert' : 'SOS help requested'),
  });
}

export function parseStatusMeta(raw) {
  if (!raw || typeof raw !== 'string') {
    return { kind: 'disaster_sos', notifyTarget: 'family_and_police', text: '' };
  }
  if (!raw.startsWith(PREFIX)) {
    return { kind: 'disaster_sos', notifyTarget: 'family_and_police', text: raw };
  }
  try {
    const obj = JSON.parse(raw.slice(PREFIX.length));
    const kind = obj.k === 'personal_danger' ? 'personal_danger' : 'disaster_sos';
    const notifyTarget = ['family', 'police', 'family_and_police'].includes(obj.t) ? obj.t : 'family_and_police';
    return { kind, notifyTarget, text: String(obj.m || '') };
  } catch {
    return { kind: 'disaster_sos', notifyTarget: 'family_and_police', text: raw };
  }
}
