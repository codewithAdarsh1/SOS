// test/scoring.test.js — Section 8B test vectors (all must pass)
import { describe, it, expect } from 'vitest';
import { scoreCluster, computeTrust, computeCorroboration, freshnessFeature, proximityFeature } from '../src/core/scoring.js';

const W = { n: 30, t: 20, p: 10, d: 20, m: 10, f: 10 };

describe('Section 8B: Report scoring test vectors', () => {
  it('Case 1: n=1, T=0.5, P=0.9, D=0, M=0, F=1 → score=35, Watch', () => {
    const result = scoreCluster({
      distinctReporters: 1, meanTrust: 0.5, meanProximity: 0.9,
      corroborationD: 0, mediaScore: 0, freshness: 1, penalty: 0, weights: W,
    });
    expect(Math.round(result.score)).toBe(35);
    expect(result.tier).toBe('watch');
  });

  it('Case 2: n=3, T=0.6, P=0.8, D=0.5, M=0.5, F=0.8 → score=61, Auto Warning', () => {
    const result = scoreCluster({
      distinctReporters: 3, meanTrust: 0.6, meanProximity: 0.8,
      corroborationD: 0.5, mediaScore: 0.5, freshness: 0.8, penalty: 0, weights: W,
    });
    // Expected: 30*(3/5) + 20*0.6 + 10*0.8 + 20*0.5 + 10*0.5 + 10*0.8 = 18+12+8+10+5+8 = 61
    expect(Math.round(result.score)).toBe(61);
    expect(result.tier).toBe('auto_warning');
    expect(result.corroborated).toBe(true);
  });

  it('Case 3: n=5, T=0.9, P=0.9, D=1, M=1, F=1 → score=97, Emergency candidate', () => {
    const result = scoreCluster({
      distinctReporters: 5, meanTrust: 0.9, meanProximity: 0.9,
      corroborationD: 1, mediaScore: 1, freshness: 1, penalty: 0, weights: W,
    });
    // Expected: 30+18+9+20+10+10 = 97
    expect(Math.round(result.score)).toBe(97);
    expect(result.tier).toBe('emergency_candidate');
  });

  it('Case 4: n=3, T=0.6, P=0.8, D=0.5, M=0.5, F=0.8, penalty=30 → score=31, Watch', () => {
    const result = scoreCluster({
      distinctReporters: 3, meanTrust: 0.6, meanProximity: 0.8,
      corroborationD: 0.5, mediaScore: 0.5, freshness: 0.8, penalty: 30, weights: W,
    });
    expect(Math.round(result.score)).toBe(31);
    expect(result.tier).toBe('watch');
  });

  it('Score is always clamped between 0 and 100', () => {
    const high = scoreCluster({ distinctReporters: 10, meanTrust: 1, meanProximity: 1, corroborationD: 1, mediaScore: 1, freshness: 1, penalty: 0, weights: W });
    expect(high.score).toBeLessThanOrEqual(100);
    const low = scoreCluster({ distinctReporters: 0, meanTrust: 0, meanProximity: 0, corroborationD: 0, mediaScore: 0, freshness: 0, penalty: 100, weights: W });
    expect(low.score).toBeGreaterThanOrEqual(0);
  });
});

describe('Section 8C: Trust score', () => {
  it('(0 confirmed, 0 rejected) → 0.5', () => {
    expect(computeTrust(0, 0)).toBeCloseTo(0.5);
  });
  it('(8, 0) → 0.9', () => {
    expect(computeTrust(8, 0)).toBeCloseTo(9 / 10, 2);
  });
  it('(2, 6) → 0.3', () => {
    expect(computeTrust(2, 6)).toBeCloseTo(3 / 10, 2);
  });
  it('(0, 40) → 0.05 (clamped)', () => {
    expect(computeTrust(0, 40)).toBeCloseTo(0.05);
  });
  it('Staff trust is at least 0.8', () => {
    expect(computeTrust(0, 0, true)).toBeGreaterThanOrEqual(0.8);
  });
});

describe('Section 8E: Corroboration value D', () => {
  it('3h rain 60mm (threshold 50), no quake, 2 news → D=1.0', () => {
    const { D } = computeCorroboration({ rain3hMm: 60, rain24hMm: 0, maxQuakeMag: 0, newsItems: 2, cfg: { rain_3h_mm: 50, rain_24h_mm: 120, quake_watch_mag: 4.5, quake_alert_mag: 5.5 } });
    expect(D).toBeCloseTo(1.0, 1);
  });

  it('24h rain 130mm (threshold 120), no quake, 0 news → D=0.5', () => {
    const { D } = computeCorroboration({ rain3hMm: 0, rain24hMm: 130, maxQuakeMag: 0, newsItems: 0, cfg: { rain_3h_mm: 50, rain_24h_mm: 120, quake_watch_mag: 4.5, quake_alert_mag: 5.5 } });
    expect(D).toBeCloseTo(0.5, 1);
  });

  it('No weather or quake, 1 news item → D≈0.05', () => {
    const { D } = computeCorroboration({ rain3hMm: 0, rain24hMm: 0, maxQuakeMag: 0, newsItems: 1, cfg: { rain_3h_mm: 50, rain_24h_mm: 120, quake_watch_mag: 4.5, quake_alert_mag: 5.5 } });
    expect(D).toBeCloseTo(0.05, 2);
  });
});

describe('Feature functions', () => {
  it('freshnessFeature: age 0 → 1.0', () => {
    expect(freshnessFeature(0)).toBeCloseTo(1.0);
  });
  it('freshnessFeature: age 30 → 0.5', () => {
    expect(freshnessFeature(30)).toBeCloseTo(0.5);
  });
  it('proximityFeature: same location → 1.0', () => {
    expect(proximityFeature(27.7, 85.3, 27.7, 85.3)).toBeCloseTo(1.0);
  });
  it('proximityFeature: 2000m away → 0.0', () => {
    expect(proximityFeature(27.7, 85.3, 27.718, 85.3)).toBeLessThanOrEqual(0.05);
  });
});
