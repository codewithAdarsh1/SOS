import { describe, it, expect } from 'vitest';
import { HAZARD_RADIUS_PROFILES, clampHazardRadius, classifyTerrain } from '../src/core/hazards.js';
import { encodeStatusMeta, parseStatusMeta } from '../src/core/statusMeta.js';

describe('Hazard-specific geofence radii & terrain classifier', () => {
  it('Flood covers larger area than Landslide or Fire by default', () => {
    const floodR = clampHazardRadius('flood');
    const landslideR = clampHazardRadius('landslide');
    const fireR = clampHazardRadius('fire');
    expect(floodR).toBe(HAZARD_RADIUS_PROFILES.flood.defaultM);
    expect(landslideR).toBe(HAZARD_RADIUS_PROFILES.landslide.defaultM);
    expect(floodR).toBeGreaterThan(landslideR * 3);
    expect(fireR).toBeLessThanOrEqual(1500);
  });

  it('Clamps oversized Landslide radius down to localized slope max (3500m)', () => {
    expect(clampHazardRadius('landslide', 18000)).toBe(3500);
    expect(clampHazardRadius('flood', 500)).toBe(2500);
  });

  it('Classifies Lumbini-like flat lowland as flood-prone and Ilam-like slope as landslide-prone', () => {
    const terai = classifyTerrain({ elevationM: 95, reliefM: 5, slopeDeg: 0, soilMoisture: 0.37 });
    expect(terai.floodSusceptibility).toBe('high');
    expect(terai.landslideSusceptibility).toBe('low');

    const hill = classifyTerrain({ elevationM: 1217, reliefM: 224, slopeDeg: 13, soilMoisture: 0.35 });
    expect(hill.landslideSusceptibility).toBe('high');
    expect(hill.terrainClass).toBe('Steep Mid-Hill Slope');
  });
});

describe('Personal Danger target metadata encoding/parsing', () => {
  it('Round-trips Family-only vs Police-only vs Family+Police cleanly', () => {
    const famRaw = encodeStatusMeta({ kind: 'personal_danger', notifyTarget: 'family', text: 'Unsafe near bus stand' });
    expect(parseStatusMeta(famRaw)).toEqual({
      kind: 'personal_danger',
      notifyTarget: 'family',
      text: 'Unsafe near bus stand',
    });

    const polRaw = encodeStatusMeta({ kind: 'personal_danger', notifyTarget: 'police', text: 'Being followed' });
    expect(parseStatusMeta(polRaw)).toEqual({
      kind: 'personal_danger',
      notifyTarget: 'police',
      text: 'Being followed',
    });

    expect(parseStatusMeta('Plain disaster SOS')).toEqual({
      kind: 'disaster_sos',
      notifyTarget: 'family_and_police',
      text: 'Plain disaster SOS',
    });
  });
});
