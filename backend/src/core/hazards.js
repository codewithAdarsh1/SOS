// core/hazards.js — Hazard-specific affected-area radius physics & Nepal terrain susceptibility classifier

export const HAZARD_RADIUS_PROFILES = {
  landslide: {
    defaultM: 1200,
    minM: 400,
    maxM: 3500,
    label: 'Localized unstable slope / road cut (small affected area)',
  },
  fire: {
    defaultM: 900,
    minM: 300,
    maxM: 3000,
    label: 'Localized fire perimeter / downwind smoke zone (small affected area)',
  },
  road_blocked: {
    defaultM: 1500,
    minM: 500,
    maxM: 5000,
    label: 'Highway corridor / local bottleneck',
  },
  flood: {
    defaultM: 6500,
    minM: 2500,
    maxM: 20000,
    label: 'Wide floodplain / river catchment (larger affected area)',
  },
  earthquake: {
    defaultM: 18000,
    minM: 5000,
    maxM: 45000,
    label: 'Wide regional seismic tremor footprint',
  },
  other: {
    defaultM: 3000,
    minM: 800,
    maxM: 12000,
    label: 'General community safety radius',
  },
};

/**
 * Clamp or default an alert radius strictly to realistic physical bounds for the hazard.
 * Prevents tiny flood alerts or city-wide landslide false alarms.
 */
export function clampHazardRadius(hazard, requestedM, quakeMag = 0) {
  const profile = HAZARD_RADIUS_PROFILES[hazard] ?? HAZARD_RADIUS_PROFILES.other;
  let candidate = Number(requestedM);
  if (!Number.isFinite(candidate) || candidate <= 0) {
    candidate = profile.defaultM;
    if (hazard === 'earthquake' && quakeMag >= 5.8) candidate = 28000;
    else if (hazard === 'flood' && quakeMag === 0) candidate = profile.defaultM;
  }
  return Math.round(Math.max(profile.minM, Math.min(profile.maxM, candidate)));
}

/**
 * Derive landslide vs flood susceptibility and terrain classification from online DEM elevation + slope + soil moisture.
 */
export function classifyTerrain({ elevationM = 0, reliefM = 0, slopeDeg = 0, soilMoisture = null }) {
  const elev = Number(elevationM ?? 0);
  const relief = Number(reliefM ?? 0);
  const slope = Number(slopeDeg ?? 0);
  const moist = soilMoisture != null ? Number(soilMoisture) : null;
  const wetSoil = moist != null && moist >= 0.34;

  let terrainClass = 'Mid-Hill Valley';
  if (elev >= 2400) terrainClass = slope >= 10 ? 'Steep Himalayan Valley' : 'High Alpine Plateau';
  else if (elev >= 500) terrainClass = slope >= 10 || relief >= 140 ? 'Steep Mid-Hill Slope' : 'Mid-Hill Valley / Basin';
  else terrainClass = relief <= 35 ? 'Lowland Terai Floodplain' : 'Siwalik Foothills';

  let landslideSusceptibility = 'low';
  if (slope >= 12 || relief >= 180) {
    landslideSusceptibility = wetSoil ? 'high' : 'high';
  } else if (slope >= 7 || relief >= 90) {
    landslideSusceptibility = wetSoil ? 'high' : 'moderate';
  }

  let floodSusceptibility = 'low';
  if (elev <= 350 && relief <= 35) {
    floodSusceptibility = wetSoil ? 'high' : 'high';
  } else if (relief <= 60) {
    floodSusceptibility = 'moderate';
  }

  const moistStr = moist != null ? `, soil moisture ${moist.toFixed(2)}` : '';
  const dominantRiskNote =
    landslideSusceptibility === 'high'
      ? `Steep terrain (${Math.round(elev)}m elev, ${slope}° slope, ${Math.round(relief)}m relief${moistStr}): rain can trigger localized slope landslides (~1.2 km radius).`
      : floodSusceptibility === 'high'
        ? `Flat lowland basin (${Math.round(elev)}m elev, ${Math.round(relief)}m relief${moistStr}): heavy rain accumulates across wide floodplains (~6.5 km radius).`
        : `Moderate terrain (${Math.round(elev)}m elev, ${slope}° slope${moistStr}).`;

  return {
    elevationM: Math.round(elev),
    reliefM: Math.round(relief),
    slopeDeg: Math.round(slope),
    soilMoisture: moist != null ? Number(moist.toFixed(3)) : null,
    terrainClass,
    landslideSusceptibility,
    floodSusceptibility,
    dominantRiskNote,
  };
}
