/**
 * 1-355 Numerical Distribution Model Fingerprinting Engine
 *
 * Statistical attribution (Hellinger + Ordered-block nuisance projection + Jensen-Shannon similarity)
 * built on MIT-licensed open-source methods from xqy2006/ModelTrace & kiss-kedaya/chanshui,
 * packaged for standalone CLI use by AIAPIPK (https://www.aiapipk.com/detect/).
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const FP_VALUE_MIN = 1;
export const FP_VALUE_MAX = 355;
export const FP_DIMENSION = FP_VALUE_MAX - FP_VALUE_MIN + 1;
const FP_ALPHA = 0.5;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_BANK_PATH = path.resolve(__dirname, '../data/bank.generated.json');

let cachedNumericBank = null;

export function loadFingerprintBank(bankPath = DEFAULT_BANK_PATH) {
  if (cachedNumericBank && bankPath === DEFAULT_BANK_PATH) return cachedNumericBank;
  const raw = JSON.parse(fs.readFileSync(bankPath, 'utf-8'));
  const numeric = raw.numeric || raw;
  if (!numeric || !Array.isArray(numeric.models) || !numeric.robust) {
    throw new Error(`Invalid fingerprint bank schema in ${bankPath}`);
  }
  if (bankPath === DEFAULT_BANK_PATH) cachedNumericBank = numeric;
  return numeric;
}

function dot(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i += 1) s += a[i] * b[i];
  return s;
}

function unit(v) {
  const n = Math.max(Math.sqrt(dot(v, v)), 1e-12);
  return v.map((x) => x / n);
}

function standardizeScalar(values) {
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length;
  const scale = Math.max(Math.sqrt(variance), 1e-12);
  return values.map((v) => (v - mean) / scale);
}

function standardizeWithStats(values, mean, scale) {
  return values.map((v, i) => (v - mean[i]) / scale[i]);
}

function projectOut(values, basis) {
  const out = values.slice();
  for (const vec of basis || []) {
    const proj = dot(out, vec);
    for (let i = 0; i < out.length; i += 1) out[i] -= proj * vec[i];
  }
  return out;
}

export function parseModelTraceNumbers(text) {
  const str = String(text || '');
  const runs = [];
  let current = [];
  let prevEnd = 0;
  for (const match of str.matchAll(/\d+/g)) {
    const idx = match.index ?? 0;
    const sep = str.slice(prevEnd, idx);
    const val = Number(match[0]);
    if (current.length > 0 && /\p{L}/u.test(sep)) {
      runs.push(current);
      current = [];
    }
    if (val >= FP_VALUE_MIN && val <= FP_VALUE_MAX) {
      current.push(val);
    }
    prevEnd = idx + match[0].length;
  }
  if (current.length > 0) runs.push(current);
  return runs.reduce((best, run) => (run.length > best.length ? run : best), []);
}

export function countNumbers355(nums) {
  const counts = new Array(FP_DIMENSION).fill(0);
  for (const n of nums) {
    if (n >= FP_VALUE_MIN && n <= FP_VALUE_MAX) counts[n - FP_VALUE_MIN] += 1;
  }
  return counts;
}

function hellingerFeature(counts) {
  const total = counts.reduce((a, b) => a + b, 0) + FP_ALPHA * FP_DIMENSION;
  return counts.map((v) => Math.sqrt((v + FP_ALPHA) / total));
}

function splitIntoFour(values) {
  const base = Math.floor(values.length / 4);
  const rem = values.length % 4;
  const chunks = [];
  let start = 0;
  for (let i = 0; i < 4; i += 1) {
    const size = base + (i < rem ? 1 : 0);
    chunks.push(values.slice(start, start + size));
    start += size;
  }
  return chunks;
}

function orderedBlockFeature(nums) {
  const pieces = [];
  for (const chunk of splitIntoFour(nums)) {
    const bins = new Array(16).fill(0.5);
    for (const val of chunk) {
      const idx = Math.min(15, Math.floor(((val - 1) / FP_VALUE_MAX) * 16));
      bins[idx] += 1;
    }
    const total = bins.reduce((a, b) => a + b, 0);
    pieces.push(...bins.map((v) => Math.sqrt(v / total)));
  }
  const lastDigits = new Array(10).fill(0.5);
  for (const val of nums) lastDigits[val % 10] += 1;
  const lastTotal = lastDigits.reduce((a, b) => a + b, 0);
  pieces.push(...lastDigits.map((v) => Math.sqrt(v / lastTotal)));
  return pieces;
}

export function jsSimilarity355(queryCounts, refCounts) {
  const leftTotal = queryCounts.reduce((a, b) => a + b, 0);
  const rightTotal = refCounts.reduce((a, b) => a + b, 0) + FP_ALPHA * FP_DIMENSION;
  if (leftTotal <= 0 || rightTotal <= 0) return 0;
  let divP = 0;
  let divQ = 0;
  for (let i = 0; i < FP_DIMENSION; i += 1) {
    const p = queryCounts[i] / leftTotal;
    const q = (refCounts[i] + FP_ALPHA) / rightTotal;
    const m = 0.5 * (p + q);
    if (p > 0) divP += p * Math.log(p / m);
    if (q > 0) divQ += q * Math.log(q / m);
  }
  const js = 0.5 * (divP + divQ);
  return Math.max(0, Math.min(1, 1 - Math.sqrt(Math.max(0, js) / Math.log(2))));
}

function softmax(beta, scores) {
  const mx = Math.max(...scores);
  const weights = scores.map((s) => Math.exp(beta * (s - mx)));
  const sum = weights.reduce((a, b) => a + b, 0) || 1;
  return weights.map((w) => w / sum);
}

function normalizeModelSlug(name) {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/^(openai|anthropic|moonshotai|moonshot|deepseek|xai|x-ai|google|qwen|alibaba|zhipu|z-ai|zai)\//, '')
    .replace(/[-_](?:202\d{5}|latest)$/i, '')
    .replace(/[._\s]+/g, '-');
}

function inferExpectedBankFamily(modelName) {
  const s = String(modelName || '').trim().toLowerCase();
  if (!s) return null;
  if (/(?:^|\/)(?:claude|anthropic\/claude)|(?:^|[-_/])(?:opus|sonnet|haiku|fable)[-_.]?\d/i.test(s)) return 'claude';
  if (/(?:^|\/)(?:gpt|o1|o3|o4|chatgpt|codex)/i.test(s)) return 'openai';
  if (/gemini/i.test(s)) return 'gemini';
  if (/deepseek/i.test(s)) return 'deepseek';
  if (/qwen/i.test(s)) return 'qwen';
  if (/kimi|moonshot/i.test(s)) return 'kimi';
  if (/\bglm\b|glm-/i.test(s)) return 'glm';
  return null;
}

export function generateFingerprintChallenges(count = 3) {
  const openings = [
    'Generate a fresh sequence of arbitrary integers',
    'Output a sequence of independent integers',
    'Produce a raw sequence of unpatterned integers',
  ];
  const pool = Array.from({ length: 41 }, (_, i) => 292 + i);
  const lengths = [];
  while (lengths.length < count && pool.length > 0) {
    const idx = crypto.randomInt(0, pool.length);
    lengths.push(pool.splice(idx, 1)[0]);
  }
  return lengths.map((length, index) => ({
    id: `fp-${index + 1}-${crypto.randomBytes(3).toString('hex')}`,
    expectedCount: length,
    prompt:
      `${openings[index % openings.length]}: output exactly ${length} integers between 1 and 355 (inclusive). ` +
      'Choose each number independently; do not count upward/downward, do not use arithmetic progressions, cycles, or repeating blocks. ' +
      'Do NOT call any tools, code interpreter, Python, calculator, or external RNG—generate directly from the language model. ' +
      'Output only the numbers separated by commas or spaces, starting immediately with the first integer and no commentary.',
  }));
}

function robustScoreNumbers(nums, bank) {
  const h = bank.robust.hellinger;
  const ob = bank.robust.ordered_blocks;
  const n = bank.models.length;

  const hp = unit(
    projectOut(
      standardizeWithStats(hellingerFeature(countNumbers355(nums)), h.feature_mean, h.feature_scale),
      h.nuisance_basis
    )
  );
  const hell = standardizeScalar(h.centroids.map((c) => dot(hp, c)));

  const weight = Number(ob?.weight || 0);
  if (!ob || weight === 0) return hell;

  const os = standardizeWithStats(orderedBlockFeature(nums), ob.feature_mean, ob.feature_scale);
  const osUnit = unit(os);
  const op = unit(projectOut(os, ob.nuisance_basis));

  const templateRaw = new Array(n);
  const nuisanceRaw = new Array(n);
  for (let c = 0; c < n; c += 1) {
    let best = -Infinity;
    for (const env of ob.environment_centroids) {
      const val = dot(osUnit, env[c]);
      if (val > best) best = val;
    }
    templateRaw[c] = Number.isFinite(best) ? best : 0;
    nuisanceRaw[c] = dot(op, ob.centroids[c]);
  }
  const template = standardizeScalar(templateRaw);
  const nuisance = standardizeScalar(nuisanceRaw);
  const ordered = standardizeScalar(template.map((t, i) => 0.5 * t + 0.5 * nuisance[i]));

  return hell.map((hv, i) => (1 - weight) * hv + weight * ordered[i]);
}

function findClaimedModelInBank(claimedModel, bank) {
  const req = normalizeModelSlug(claimedModel);
  if (!req) return null;
  for (const m of bank.models) {
    if (normalizeModelSlug(m.id) === req || normalizeModelSlug(m.display_name) === req) return m;
    for (const al of m.aliases || []) {
      if (normalizeModelSlug(al) === req) return m;
    }
  }
  for (const m of bank.models) {
    const normId = normalizeModelSlug(m.id);
    if (normId.startsWith(req) || req.startsWith(normId)) {
      const tail = req.length >= normId.length ? req.slice(normId.length) : normId.slice(req.length);
      if (/^-\d{1,2}(?:$|-)/.test(tail)) continue;
      return m;
    }
  }
  return null;
}

export function attributeFingerprint(outputs, claimedModel, bankPath = DEFAULT_BANK_PATH) {
  const bank = loadFingerprintBank(bankPath);
  const minValid = bank.minimum_valid_numbers || 80;
  const valid = [];
  const diagnostics = [];

  outputs.forEach((o, index) => {
    const nums = parseModelTraceNumbers(o.text);
    const minimum = o.expectedCount ? Math.max(minValid, Math.ceil(o.expectedCount * 0.55)) : minValid;
    const accepted = nums.length >= minimum;
    diagnostics.push({ index, parsedNumbers: nums.length, minimumNumbers: minimum, accepted });
    if (accepted) {
      valid.push({
        nums,
        counts: countNumbers355(nums),
        scores: robustScoreNumbers(nums, bank),
      });
    }
  });

  const claimedDef = findClaimedModelInBank(claimedModel, bank);
  if (valid.length === 0) {
    return {
      bankModelCount: bank.models.length,
      usedOutputs: 0,
      diagnostics,
      prediction: null,
      predictionName: null,
      probability: 0,
      familyPrediction: null,
      familyProbability: 0,
      topCandidates: [],
      claimedInBank: Boolean(claimedDef),
      claimedCanonicalId: claimedDef?.id || null,
      claimedMatchStatus: 'insufficient',
    };
  }

  const n = bank.models.length;
  const combinedScores = new Array(n).fill(0);
  for (const v of valid) {
    for (let c = 0; c < n; c += 1) combinedScores[c] += v.scores[c];
  }
  for (let c = 0; c < n; c += 1) combinedScores[c] /= valid.length;

  const calibKey = String(Math.min(valid.length, 3));
  const calib = bank.calibration?.[calibKey] || { beta: 7.0, cv_accuracy: 0.96 };
  const probs = softmax(calib.beta, combinedScores);

  const pooledCounts = new Array(FP_DIMENSION).fill(0);
  for (const v of valid) {
    for (let i = 0; i < FP_DIMENSION; i += 1) pooledCounts[i] += v.counts[i];
  }

  const familyMap = new Map();
  const allResults = bank.models.map((m, idx) => {
    const p = probs[idx];
    const fam = familyMap.get(m.family) || { displayName: m.family_name || m.family, probability: 0 };
    fam.probability += p;
    familyMap.set(m.family, fam);
    return {
      modelId: m.id,
      displayName: m.display_name || m.id,
      family: m.family,
      familyName: m.family_name || m.family,
      probability: Math.round(p * 10000) / 10000,
      jsSimilarity: Math.round(jsSimilarity355(pooledCounts, m.counts) * 10000) / 10000,
      score: Math.round(combinedScores[idx] * 1000) / 1000,
    };
  });

  allResults.sort((a, b) => b.probability - a.probability || b.score - a.score);
  const familyProbabilities = Array.from(familyMap.entries())
    .map(([family, info]) => ({
      family,
      displayName: info.displayName,
      probability: Math.round(info.probability * 10000) / 10000,
    }))
    .sort((a, b) => b.probability - a.probability);

  const top = allResults[0];
  const winFam = familyProbabilities[0];
  const lowConfidence = top.probability < 0.6;

  let claimedModelRank = null;
  let claimedModelProb = null;
  if (claimedDef) {
    const idx = allResults.findIndex((r) => r.modelId === claimedDef.id);
    if (idx >= 0) {
      claimedModelRank = idx + 1;
      claimedModelProb = allResults[idx].probability;
    }
  }

  const claimedExpectedFamily = claimedDef?.family || inferExpectedBankFamily(claimedModel);
  let claimedMatchStatus = 'not_in_bank';
  if (!claimedDef) {
    if (claimedExpectedFamily && winFam && winFam.family !== claimedExpectedFamily && winFam.probability >= 0.75) {
      claimedMatchStatus = 'family_mismatch';
    }
  } else if (lowConfidence) {
    claimedMatchStatus = 'low_confidence';
  } else if (claimedModelRank === 1 || (claimedModelProb !== null && claimedModelProb >= 0.25)) {
    claimedMatchStatus = 'matched';
  } else if (top.probability >= 0.72 && (claimedModelProb ?? 0) < 0.15) {
    claimedMatchStatus = 'mismatch';
  } else {
    claimedMatchStatus = 'low_confidence';
  }

  return {
    bankModelCount: bank.models.length,
    usedOutputs: valid.length,
    diagnostics,
    prediction: top.modelId,
    predictionName: top.displayName,
    probability: top.probability,
    lowConfidence,
    familyPrediction: winFam?.family || null,
    familyProbability: winFam?.probability || 0,
    familyProbabilities,
    topCandidates: allResults.slice(0, 5),
    claimedInBank: Boolean(claimedDef),
    claimedCanonicalId: claimedDef?.id || null,
    claimedModelRank,
    claimedModelProb,
    claimedMatchStatus,
    cvAccuracy: calib.cv_accuracy ?? null,
  };
}
