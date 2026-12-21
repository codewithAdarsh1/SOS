// core/audience.js — Section 8A/20.11: Audience selection
import { isInAudience } from './scoring.js';

/**
 * Select devices that should receive an alert.
 * Hackathon edition: haversine distance (Section 20.11)
 * @param {Object} alert - { center_lat, center_lon, radius_m, tier }
 * @param {Array}  allDevices - all devices from DB
 * @returns {Array} devices in audience, perm_notify=1 first
 */
export function selectAudience(alert, allDevices) {
  const audience = allDevices.filter(d => {
    if (!d.cell_lat || !d.cell_lon) return false;
    return isInAudience(d, alert);
  });

  // Sort: devices with notification permission first
  audience.sort((a, b) => (b.perm_notify ?? 0) - (a.perm_notify ?? 0));

  return audience;
}
