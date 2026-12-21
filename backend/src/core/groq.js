// core/groq.js — Groq AI intelligence — Workers-compatible (env passed per-call, no process.env)
import { HAZARD_RADIUS_PROFILES, clampHazardRadius } from './hazards.js';

const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';

const FALLBACK_MODELS = [
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b',
  'qwen/qwen3.8-27b',
  'llama-3.3-70b-versatile',
];

// Module-level state: persists within an isolate's lifetime (acceptable)
let _lastKeyValid = null;
let _workingModel = null;

export function isGroqConfigured(env) {
  return Boolean(env?.GROQ_API_KEY && env.GROQ_API_KEY.trim().length > 10) && _lastKeyValid !== false;
}

export function resetGroqAuthStatus() {
  _lastKeyValid = null;
  _workingModel = null;
}

export function getGroqModel(env) {
  return _workingModel || env?.GROQ_MODEL || 'openai/gpt-oss-120b';
}

async function callGroqJson(env, systemPrompt, userPrompt, maxTokens = 950) {
  const apiKey = (env?.GROQ_API_KEY || '').trim();
  if (apiKey.length <= 10 || _lastKeyValid === false) return null;

  const preferred = _workingModel || env?.GROQ_MODEL || 'openai/gpt-oss-120b';
  const candidates = [preferred, ...FALLBACK_MODELS.filter(m => m !== preferred)];

  for (const model of candidates) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 14000);
    try {
      const resp = await fetch(GROQ_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model, temperature: 0.2, max_tokens: maxTokens,
          response_format: { type: 'json_object' },
          messages: [{ role: 'system', content: systemPrompt }, { role: 'user', content: userPrompt }],
        }),
        signal: ctrl.signal,
      });
      clearTimeout(timer);

      if (resp.status === 401 || resp.status === 403) { _lastKeyValid = false; return null; }
      if (resp.status === 404) continue;
      if (!resp.ok) continue;

      const data = await resp.json();
      let content = data?.choices?.[0]?.message?.content;
      if (!content) continue;
      content = content.trim().replace(/^```json\s*/i, '').replace(/```$/, '').trim();
      const parsed = JSON.parse(content);
      _lastKeyValid = true;
      _workingModel = model;
      return { ...parsed, _model: model };
    } catch { clearTimeout(timer); }
  }
  return null;
}

export async function triageReportWithAI(env, { hazard, description, lat, lon, distinctReporters = 1, corroborationD = 0 }) {
  const cleanDesc = (description || '').trim();
  const systemPrompt = `You are a Nepal community disaster-verification AI for Chetawani.
Analyze the citizen hazard report carefully. Detect prank/spam/test noise ("test", gibberish, ads) to avoid unnecessary alarms, while catching genuine life-threatening disasters.
Reply strictly with compact JSON matching:
{
  "isLikelySpam": boolean,
  "spamConfidence": number (0-100),
  "penaltySuggested": number (0 to 35),
  "recommendedTier": "none" | "watch" | "warning" | "emergency",
  "urgencySummary": "concise 1-sentence reason",
  "suggestedAction": "concise 1-sentence citizen instruction"
}`;

  const ai = await callGroqJson(env, systemPrompt, JSON.stringify({ hazard, description: cleanDesc, lat, lon, distinctReporters, corroborationD }), 850);

  if (ai && typeof ai.isLikelySpam === 'boolean') {
    return {
      source: 'groq', model: ai._model || getGroqModel(env),
      isLikelySpam: Boolean(ai.isLikelySpam),
      spamConfidence: Math.max(0, Math.min(100, Number(ai.spamConfidence ?? 0))),
      penaltySuggested: Math.max(0, Math.min(35, Number(ai.penaltySuggested ?? (ai.isLikelySpam ? 30 : 0)))),
      recommendedTier: ['none', 'watch', 'warning', 'emergency'].includes(ai.recommendedTier) ? ai.recommendedTier : 'watch',
      urgencySummary: String(ai.urgencySummary || '').slice(0, 240),
      suggestedAction: String(ai.suggestedAction || '').slice(0, 240),
    };
  }

  const lower = cleanDesc.toLowerCase();
  const isSpamWords = /^(test|asdf|hello|hi|spam|fake|123+|qwerty)/.test(lower) || (cleanDesc.length > 0 && cleanDesc.length < 4);
  const urgentWords = /(trapped|collapsed|rising fast|swept|injured|fire spreading|blocked highway|inundated|submerged)/.test(lower);
  let recommendedTier = 'watch';
  if (distinctReporters >= 3 && corroborationD >= 0.5) recommendedTier = 'warning';
  if (urgentWords && distinctReporters >= 2) recommendedTier = 'warning';
  if (isSpamWords) recommendedTier = 'none';

  return {
    source: 'heuristic', model: 'rule-fallback',
    isLikelySpam: isSpamWords,
    spamConfidence: isSpamWords ? 82 : 10,
    penaltySuggested: isSpamWords ? 30 : 0,
    recommendedTier,
    urgencySummary: isSpamWords
      ? 'Short/test-like text flagged for verifier review.'
      : `${hazard.replace('_', ' ')} report (${distinctReporters} reporter(s), D=${Number(corroborationD).toFixed(2)}).`,
    suggestedAction: 'Verifier should cross-check nearby reports or rainfall/seismic signals before dispatching.',
  };
}

export async function evaluateAreaThreatWithAI(env, { areaName, lat, lon, telemetry, clusterReports = [], activeSosCount = 0, bypassAllowed = true }) {
  const maxScore = Math.max(0, ...clusterReports.map(r => Number(r.score ?? 0)));
  const rain3h = Number(telemetry?.rain3h ?? 0);
  const rain24h = Number(telemetry?.rain24h ?? 0);
  const forecastRain6h = Number(telemetry?.forecastRain6h ?? 0);
  const windMaxKmh = Number(telemetry?.windMaxKmh ?? 0);
  const stormRisk = Boolean(telemetry?.stormRisk);
  const maxMag = Number(telemetry?.maxMag ?? 0);
  const D = Number(telemetry?.D ?? 0);
  const terrain = telemetry?.terrain ?? null;
  const activeFires = Number(telemetry?.activeFires ?? 0);
  const riverDischargeMax = telemetry?.riverDischargeMax ?? null;
  const riverFloodRisk = Boolean(telemetry?.riverFloodRisk);
  const gdacsAlert = telemetry?.gdacsAlert ?? null;
  const gdacsLevel = gdacsAlert?.level ?? 'green';

  if (D < 0.3 && maxScore < 30 && rain3h < 20 && forecastRain6h < 35 && windMaxKmh < 60 && !stormRisk && maxMag < 4.2 && activeSosCount < 2 && activeFires === 0 && !riverFloodRisk && gdacsLevel === 'green') {
    return {
      action: 'none', tier: 'none', hazard: 'other', confidence: 95,
      reasoning: `All-clear across ${areaName} (D=${D.toFixed(2)}, rain3h=${rain3h}mm, M${maxMag}, fires=0, GDACS=green).`,
      source: 'telemetry-gate',
    };
  }

  const systemPrompt = `You are Chetawani's autonomous disaster & terrain threat evaluator for ALL regions of Nepal.
Check ALL signals including TERRAIN data, rain, 6h forecast, wind gusts, earthquakes, SOS distress pins, and reports.
NEW SIGNALS — also check: activeFires (NASA FIRMS count within 50 km), riverDischargeMax (m³/s), gdacsAlert (level/title).
CRITICAL GEOFENCING — Hazard-specific affected radius:
- "landslide": 400–3500m (default ~1200m)
- "fire": 300–3000m (default ~900m)
- "road_blocked": 500–5000m (default ~1500m)
- "flood": 2500–20000m (default ~6500m)
- "earthquake": 5000–45000m (default ~18000m)
Decide: "none" | "propose_admin" | "auto_emergency_bypass"
Reply strictly with JSON: { "action", "tier", "hazard", "radiusM", "confidence", "reasoning", "headlineEn", "actionEn" }`;

  const ai = await callGroqJson(env, systemPrompt, JSON.stringify({
    areaName, lat, lon, telemetry, terrain, hazardRadiusProfiles: HAZARD_RADIUS_PROFILES, activeSosCount, bypassAllowed,
    newSignals: { activeFires, riverDischargeMax, riverFloodRisk, gdacsAlert },
    reports: clusterReports.slice(0, 6).map(r => ({ hazard: r.hazard, score: r.score, desc: r.description, aiSpam: r.ai?.isLikelySpam })),
  }), 1050);

  if (ai && ['none', 'propose_admin', 'auto_emergency_bypass'].includes(ai.action)) {
    const chosenAction = (!bypassAllowed && ai.action === 'auto_emergency_bypass') ? 'propose_admin' : ai.action;
    const hazard = ['flood', 'landslide', 'earthquake', 'fire', 'road_blocked', 'other'].includes(ai.hazard) ? ai.hazard : 'other';
    return {
      source: 'groq', model: ai._model || getGroqModel(env),
      action: chosenAction,
      tier: ['watch', 'warning', 'emergency'].includes(ai.tier) ? ai.tier : 'watch',
      hazard,
      radiusM: clampHazardRadius(hazard, ai.radiusM, maxMag),
      confidence: Math.max(0, Math.min(100, Number(ai.confidence ?? 70))),
      reasoning: String(ai.reasoning || '').slice(0, 350),
      headlineEn: String(ai.headlineEn || ''),
      actionEn: String(ai.actionEn || ''),
    };
  }

  // Deterministic fail-safe
  const nonSpam = clusterReports.filter(r => !r.ai?.isLikelySpam);
  const topReport = nonSpam.sort((a, b) => (b.score ?? 0) - (a.score ?? 0))[0];
  if (maxMag >= 5.8 || rain3h >= 85 || (maxScore >= 80 && D >= 0.5) || (activeSosCount >= 3 && (rain3h >= 30 || maxMag >= 4.5)) || activeFires >= 5 || (riverDischargeMax != null && riverDischargeMax >= 800) || gdacsLevel === 'red') {
    const hz = maxMag >= 5.8 ? 'earthquake' : (activeFires >= 5 ? 'fire' : (topReport?.hazard ?? (terrain?.landslideSusceptibility === 'high' ? 'landslide' : 'flood')));
    return { source: 'heuristic', model: 'rule-fallback', action: bypassAllowed ? 'auto_emergency_bypass' : 'propose_admin', tier: 'emergency', hazard: hz, radiusM: clampHazardRadius(hz, null, maxMag), confidence: 92, reasoning: `Critical threshold exceeded in ${areaName}.` };
  }
  if (D >= 0.5 || maxScore >= 45 || forecastRain6h >= 40 || windMaxKmh >= 65 || activeSosCount >= 2 || activeFires >= 1 || riverFloodRisk || gdacsLevel === 'orange') {
    const inferredRainHz = terrain?.landslideSusceptibility === 'high' ? 'landslide' : 'flood';
    const hazard = maxMag >= 4.5 ? 'earthquake' : (activeFires >= 1 ? 'fire' : (topReport?.hazard ?? (rain3h >= 25 || rain24h >= 75 || forecastRain6h >= 35 ? inferredRainHz : 'other')));
    return { source: 'heuristic', model: 'rule-fallback', action: 'propose_admin', tier: (maxScore >= 60 || D >= 0.75) ? 'warning' : 'watch', hazard, radiusM: clampHazardRadius(hazard, null, maxMag), confidence: 76, reasoning: `Elevated signals in ${areaName} — D=${D.toFixed(2)}, forecast6h=${forecastRain6h}mm, fires=${activeFires}.` };
  }
  return { source: 'heuristic', model: 'rule-fallback', action: 'none', tier: 'none', hazard: 'other', confidence: 80, reasoning: `Signals below alert threshold in ${areaName}.` };
}

export async function draftAlertWithAI(env, { hazard, tier, areaName, reports = [], telemetry = {} }) {
  const systemPrompt = `You are a cautious disaster-communications editor for Nepal (Chetawani).
Prevent unnecessary public panic. Reply strictly with JSON:
{ "necessary": boolean, "necessityReason": string, "suggestedTier": "watch"|"warning"|"emergency", "headlineEn": string, "headlineNe": string, "actionEn": string, "actionNe": string }`;
  const ai = await callGroqJson(env, systemPrompt, JSON.stringify({ hazard, requestedTier: tier, areaName, reportSummaries: reports.slice(0, 5).map(r => ({ desc: r.description, score: r.score })), telemetry }), 950);
  if (ai && ai.headlineEn) return { source: 'groq', model: ai._model || getGroqModel(env), ...ai };
  const rain3h = telemetry?.rain3h ?? 0;
  const maxMag = telemetry?.maxMag ?? 0;
  const weakForEmergency = tier === 'emergency' && reports.length < 2 && rain3h < 20 && maxMag < 5.0;
  return {
    source: 'heuristic', model: 'rule-fallback',
    necessary: !weakForEmergency,
    necessityReason: weakForEmergency ? `Only ${reports.length} report(s) and calm telemetry. Consider Watch tier first.` : `Signals match ${tier} guidance for ${areaName || 'target area'}.`,
    suggestedTier: weakForEmergency ? 'watch' : tier,
    headlineEn: `${hazard.replace('_', ' ').toUpperCase()} ${tier.toUpperCase()}: ${areaName || 'Local Area'}`,
    headlineNe: `${areaName || 'स्थानीय क्षेत्र'}: ${hazard} सतर्कता सूचना`,
    actionEn: 'Move away from hazard zones toward the nearest open ground or verified shelter.',
    actionNe: 'जोखिम क्षेत्रबाट टाढा नजिकको खुला मैदान वा सुरक्षित स्थलतर्फ जानुहोस्।',
  };
}

export async function buildSituationBriefWithAI(env, { stats, pendingReports, activeAlerts, recentDigests }) {
  const systemPrompt = `You are the Chetawani Operations Advisor for Nepal Disaster Response admins.
Summarize operational readiness, flag noise/duplicates, recommend next actions.
Reply strictly with JSON: { "statusLevel": "calm"|"elevated"|"critical", "brief": string, "recommendations": string[] }`;
  const ai = await callGroqJson(env, systemPrompt, JSON.stringify({ stats, pendingReports: pendingReports.slice(0, 8), activeAlerts, recentDigests }), 950);
  if (ai && ai.brief) return { source: 'groq', model: ai._model || getGroqModel(env), ...ai };
  const pendingCount = pendingReports.length;
  const sosCount = stats?.activeSos ?? 0;
  const statusLevel = sosCount > 0 || (stats?.activeEmergency ?? 0) > 0 ? 'critical' : pendingCount > 0 ? 'elevated' : 'calm';
  return {
    source: 'heuristic', model: 'rule-fallback', statusLevel,
    brief: `${stats?.totalDevices ?? 0} device(s) · ${pendingCount} pending report(s) · ${stats?.activeAlerts ?? 0} active alert(s) · ${sosCount} active SOS.`,
    recommendations: [
      sosCount > 0 ? 'Dispatch nearest Responder to active SOS pins.' : 'No active SOS.',
      pendingCount > 0 ? `Review ${pendingCount} queued report(s).` : 'Verification queue clear.',
      !isGroqConfigured(env) ? 'Set GROQ_API_KEY secret to enable live LLM synthesis.' : 'Groq AI active.',
    ],
  };
}

export async function getSafetyAdviceWithAI(env, { areaName, hazard = 'flood', nearestSafeName, distanceText }) {
  const systemPrompt = `Give practical, calm, concise Nepal disaster preparedness/response steps (max 4 short bullets). Reply strictly with JSON: { "tips": ["..."], "summary": "..." }`;
  const ai = await callGroqJson(env, systemPrompt, JSON.stringify({ areaName, hazard, nearestSafeName, distanceText }), 800);
  if (ai && Array.isArray(ai.tips)) return { source: 'groq', model: ai._model || getGroqModel(env), ...ai };
  const tipsByHazard = {
    flood: ['Avoid walking through moving floodwater.', nearestSafeName ? `Head toward ${nearestSafeName} (${distanceText || 'nearby'}) or higher ground.` : 'Move to higher ground.', 'Mark yourself Safe in Chetawani once settled.'],
    earthquake: ['Drop, cover, hold until shaking stops.', nearestSafeName ? `Evacuate to ${nearestSafeName} (${distanceText || 'nearby'}).` : 'Move to open area clear of buildings.', 'Expect aftershocks.'],
    landslide: ['Move laterally out of the landslide path.', 'Listen for cracking trees or boulder movement.', nearestSafeName ? `Assemble at ${nearestSafeName}.` : 'Warn neighbours downhill.'],
  };
  return { source: 'heuristic', model: 'rule-fallback', summary: `Preparedness guidance for ${areaName || 'your area'} (${hazard}).`, tips: tipsByHazard[hazard] ?? tipsByHazard.flood };
}

export async function suggestEvacuationWithAI(env, { areaName, lat, lon, telemetry = {}, activeAlerts = [], safePoints = [] }) {
  const candidates = safePoints.slice(0, 10).map(sp => ({ id: sp.id, name: sp.name, kind: sp.kind, distM: Math.round(sp.dist ?? 0) }));
  const rain3h = Number(telemetry?.rain3h ?? 0);
  const forecastRain6h = Number(telemetry?.forecastRain6h ?? 0);
  const windMaxKmh = Number(telemetry?.windMaxKmh ?? 0);
  const maxMag = Number(telemetry?.maxMag ?? 0);
  const activeFires = Number(telemetry?.activeFires ?? 0);
  const riverFloodRisk = Boolean(telemetry?.riverFloodRisk);
  const gdacsLevel = telemetry?.gdacsAlert?.level ?? 'green';
  const primaryAlertHazard = activeAlerts[0]?.hazard;
  let inferredHazard = primaryAlertHazard || 'general';
  if (!primaryAlertHazard) {
    if (maxMag >= 4.2) inferredHazard = 'earthquake';
    else if (rain3h >= 20 || forecastRain6h >= 25 || riverFloodRisk) inferredHazard = 'flood';
    else if (activeFires >= 1) inferredHazard = 'fire';
    else if (windMaxKmh >= 55) inferredHazard = 'storm';
    else if (gdacsLevel === 'red' || gdacsLevel === 'orange') inferredHazard = 'other';
  }
  const pickBest = () => {
    if (!candidates.length) return null;
    const rank = (p) => {
      let bonus = 0;
      if (inferredHazard === 'earthquake' && ['open_field', 'shelter', 'school', 'evacuation'].includes(p.kind)) bonus -= 900;
      else if (inferredHazard === 'flood' && ['high_ground', 'shelter', 'school', 'evacuation', 'open_field'].includes(p.kind)) bonus -= 700;
      else if (inferredHazard === 'storm' && ['shelter', 'hospital', 'school'].includes(p.kind)) bonus -= 700;
      else if (p.kind === 'hospital') bonus -= 400;
      return p.distM + bonus;
    };
    return [...candidates].sort((a, b) => rank(a) - rank(b))[0];
  };

  if (isGroqConfigured(env) && (activeAlerts.length > 0 || rain3h >= 8 || forecastRain6h >= 12 || windMaxKmh >= 40 || maxMag >= 3.5 || activeFires >= 1 || riverFloodRisk || candidates.length > 0)) {
    const systemPrompt = `You are Chetawani's nationwide Nepal AI Evacuation Planner. Check all safety signals including activeFires, riverDischargeMax, gdacsAlert. Recommend the single safest shelter from candidates or null.
Reply strictly with JSON: { "safetyStatus": "calm"|"caution"|"evacuate", "primaryThreat": string, "aiSafetyCheck": string, "recommendedPointId": string|null, "whyThisShelter": string, "evacuationSteps": string[] }`;
    const ai = await callGroqJson(env, systemPrompt, JSON.stringify({ areaName, lat, lon, telemetry, newSignals: { activeFires, riverFloodRisk, riverDischargeMax: telemetry?.riverDischargeMax ?? null, gdacsAlert: telemetry?.gdacsAlert ?? null }, activeAlerts: activeAlerts.map(a => ({ tier: a.tier, hazard: a.hazard, radiusM: a.radius_m })), candidates }), 900);
    if (ai && ai.aiSafetyCheck) {
      const chosen = candidates.find(c => c.id === ai.recommendedPointId) || pickBest();
      return {
        source: 'groq', model: ai._model || getGroqModel(env),
        safetyStatus: ['calm', 'caution', 'evacuate'].includes(ai.safetyStatus) ? ai.safetyStatus : (activeAlerts.length ? 'evacuate' : 'calm'),
        primaryThreat: ai.primaryThreat || inferredHazard,
        aiSafetyCheck: String(ai.aiSafetyCheck).slice(0, 280),
        recommendedPointId: chosen?.id ?? null,
        recommendedPointName: chosen?.name ?? 'Nearest open high ground',
        recommendedDistM: chosen?.distM ?? null,
        whyThisShelter: String(ai.whyThisShelter || '').slice(0, 240),
        evacuationSteps: Array.isArray(ai.evacuationSteps) ? ai.evacuationSteps.slice(0, 3) : [],
      };
    }
  }

  const best = pickBest();
  const safetyStatus = activeAlerts.some(a => a.tier === 'emergency' || a.tier === 'warning') ? 'evacuate' : (rain3h >= 20 || forecastRain6h >= 25 || maxMag >= 4.2 || windMaxKmh >= 55 || activeAlerts.length > 0 || activeFires >= 1 || riverFloodRisk ? 'caution' : 'calm');
  return {
    source: 'heuristic', model: 'rule-fallback', safetyStatus,
    primaryThreat: inferredHazard === 'general' ? 'none' : inferredHazard,
    aiSafetyCheck: `Checked ${areaName || 'location'}: 3h rain ${rain3h}mm, 6h forecast ${forecastRain6h}mm, wind ${windMaxKmh}km/h, quake M${maxMag}, ${activeAlerts.length} alert(s), ${activeFires} fire(s), GDACS=${gdacsLevel}.`,
    recommendedPointId: best?.id ?? null,
    recommendedPointName: best?.name ?? 'Open high ground away from rivers/slopes',
    recommendedDistM: best?.distM ?? null,
    whyThisShelter: best ? `${best.name} (${best.kind}, ${(best.distM / 1000).toFixed(1)} km away).` : 'Sparse map tags — move to elevated open ground away from steep hillslopes.',
    evacuationSteps: [best ? `Follow walking route toward ${best.name}.` : 'Move to wide open ground uphill away from water channels.', 'Carry water, torch, whistle, ID, and essential medicines.', 'Mark yourself Safe in Chetawani once settled.'],
  };
}
