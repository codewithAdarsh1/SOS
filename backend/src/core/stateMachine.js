// core/stateMachine.js — Section 8D: Incident state machine
export const INCIDENT_STATES = ['watching', 'warning', 'emergency', 'resolved', 'cancelled'];

const EXPIRY_HOURS = { watch: 3, warning: 6, emergency: 12 };

/**
 * Returns the allowed next states from the current state
 */
export function allowedTransitions(currentStatus) {
  switch (currentStatus) {
    case 'watching': return ['warning', 'resolved', 'cancelled'];
    case 'warning': return ['emergency', 'resolved', 'cancelled'];
    case 'emergency': return ['resolved', 'cancelled'];
    case 'resolved': return [];
    case 'cancelled': return [];
    default: return ['watching'];
  }
}

/**
 * Compute when an alert expires based on tier (Section 8D)
 */
export function alertExpiresAt(tier, cfg) {
  const hours = (cfg?.expiry_hours ?? EXPIRY_HOURS)[tier] ?? EXPIRY_HOURS[tier] ?? 6;
  const ms = hours * 60 * 60 * 1000;
  return new Date(Date.now() + ms).toISOString();
}

/**
 * Map tier to incident status
 */
export function tierToStatus(tier) {
  if (tier === 'watch') return 'watching';
  if (tier === 'warning') return 'warning';
  if (tier === 'emergency') return 'emergency';
  return 'watching';
}

/**
 * Check if two Verifier approvals are from distinct devices (for Emergency)
 */
export function checkEmergencyApprovals(approvals, deviceId) {
  const verifierApprovals = approvals.filter(a => a.role === 'verifier' && a.device_id !== deviceId);
  const hasResponder = approvals.some(a => a.role === 'responder');
  const twoVerifiers = verifierApprovals.length >= 1; // 1 existing + this new one = 2 distinct
  return hasResponder || twoVerifiers;
}
