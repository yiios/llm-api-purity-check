/**
 * 1-355 Numerical Distribution Model Fingerprinting Engine (38-model symmetric M2 engine)
 *
 * Statistical attribution (Hellinger + symmetric nuisance-projected Ordered-block + Jensen-Shannon similarity)
 * built on MIT-licensed open-source methods from xqy2006/ModelTrace & kiss-kedaya/chanshui,
 * packaged for standalone CLI use by AIAPIPK (https://www.aiapipk.com/detect/).
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inferCanonicalBankFamily, normalizeModelSlug } from './modelIdNormalize.mjs';

export const FP_VALUE_MIN = 1;
export const FP_VALUE_MAX = 355;
export const FP_DIMENSION = FP_VALUE_MAX - FP_VALUE_MIN + 1;
const FP_ALPHA = 0.5;
const SYMMETRIC_OB_WEIGHT = 0.4;
const MERGED_BETA_BY_ROUNDS = { 1: 3.5, 2: 4.5, 3: 5.0 };
const STALE_BASELINE_DAYS = 90;

/**
 * Empirically verified same-family sibling clusters whose 1-355 priors overlap closely.
 * Landing within the same sibling cluster with combined probability >= 0.60 counts as matched.
 */
export const SIBLING_MODEL_GROUPS = [
  ['gpt-6.1-sol', 'gpt-6-astra'],
  ['deepseek-v4-flash', 'deepseek-v4.1-flash-0910', 'deepseek-v4.1-flash-1017'],
  ['gemini-4-argon', 'gemini-4-carbon'],
  ['kimi-k3', 'kimi-k3.1-pro'],
];

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_BANK_PATH = path.resolve(__dirname, '../data/bank.generated.json');

let cachedNumericBank = null;

export function clearFingerprintBankCache() {
  cachedNumericBank = null;
}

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

/**
 * Inspect whether a parsed 1..355 sequence is degenerate (e.g., counting 1..300,
 * constant/stuck repetitions, or collapsed tiny value vocabulary).
 */
export function inspectSequenceDegeneracy(nums) {
  if (!Array.isArray(nums) || nums.length < 2) {
    return {
      degenerate: true,
      reason: 'too_short',
      stepOneRatio: 0,
      adjacentRepeatRatio: 0,
      uniqueCount: Array.isArray(nums) ? nums.length : 0,
      minUnique: 2,
    };
  }
  let stepOneCount = 0;
  let adjacentRepeatCount = 0;
  const unique = new Set();
  unique.add(nums[0]);
  for (let i = 1; i < nums.length; i += 1) {
    unique.add(nums[i]);
    if (nums[i] === nums[i - 1]) adjacentRepeatCount += 1;
    else if (Math.abs(nums[i] - nums[i - 1]) === 1) stepOneCount += 1;
  }
  const transitions = nums.length - 1;
  const stepOneRatio = Math.round((stepOneCount / transitions) * 10000) / 10000;
  const adjacentRepeatRatio = Math.round((adjacentRepeatCount / transitions) * 10000) / 10000;
  const uniqueCount = unique.size;
  const minUnique = Math.min(30, nums.length * 0.15);

  let reason = null;
  if (stepOneRatio > 0.35) reason = 'monotonic_step_one';
  else if (adjacentRepeatRatio > 0.35) reason = 'adjacent_repeat';
  else if (uniqueCount < minUnique) reason = 'low_unique_diversity';

  return {
    degenerate: reason !== null,
    reason,
    stepOneRatio,
    adjacentRepeatRatio,
    uniqueCount,
    minUnique,
  };
}

export function isDegenerateSequence(nums) {
  return inspectSequenceDegeneracy(nums).degenerate;
}

function computePositionalOverlap(a, b) {
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 0;
  const minLen = Math.min(a.length, b.length);
  let same = 0;
  for (let i = 0; i < minLen; i += 1) {
    if (a[i] === b[i]) same += 1;
  }
  return same / maxLen;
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

/**
 * Infer expected bank family for claimed model across the 7 covered families.
 * Uncovered families (e.g. Grok, Llama, Mistral) return null so they do not trigger false family_mismatch.
 */
export function inferExpectedBankFamily(modelName) {
  return inferCanonicalBankFamily(modelName);
}

export { normalizeModelSlug };

export function classifyBaselineProvenance(modelDef, nowMs = Date.now()) {
  if (!modelDef) return { tier: 'unknown', stale: false, ageDays: null };
  const src = String(modelDef.reference_source || '').toLowerCase();
  let tier = 'official_direct';
  if (!src || src === 'modeltrace_base' || src.includes('official') || src.includes('openai-direct') || src.includes('api.deepseek.com')) {
    tier = 'official_direct';
  } else if (src.includes('langbase.netease.com') || src.includes('aigw-int') || src.includes('verified_gateway')) {
    tier = 'verified_gateway';
  } else {
    tier = 'third_party_relay';
  }
  let stale = false;
  let ageDays = null;
  if (modelDef.captured_at) {
    const ts = Date.parse(modelDef.captured_at);
    if (Number.isFinite(ts)) {
      ageDays = Math.floor((nowMs - ts) / (24 * 3600 * 1000));
      stale = ageDays > STALE_BASELINE_DAYS;
    }
  }
  return { tier, stale, ageDays };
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

function usesSymmetricNuisanceOB(bank) {
  const ob = bank.robust?.ordered_blocks;
  if (bank.merged_symmetric || bank.robust?.symmetric_nuisance_ob) return true;
  if (bank.models.length > 18) return true;
  if (!Array.isArray(ob?.environment_centroids) || ob.environment_centroids.length === 0) return true;
  return false;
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
  const rawH = h.centroids.map((c) => dot(hp, c));
  const hell = standardizeScalar(rawH);

  if (!ob) {
    return { scores: hell, rawH, rawOB: new Array(n).fill(0) };
  }

  const os = standardizeWithStats(orderedBlockFeature(nums), ob.feature_mean, ob.feature_scale);
  const op = unit(projectOut(os, ob.nuisance_basis));
  const rawOB = ob.centroids.map((c) => dot(op, c));

  if (usesSymmetricNuisanceOB(bank)) {
    const weight = SYMMETRIC_OB_WEIGHT;
    const ordered = standardizeScalar(rawOB);
    const scores = hell.map((hv, i) => (1 - weight) * hv + weight * ordered[i]);
    return { scores, rawH, rawOB };
  }

  const weight = Number(ob.weight || 0);
  if (weight === 0) return { scores: hell, rawH, rawOB };

  const osUnit = unit(os);
  const templateRaw = new Array(n);
  for (let c = 0; c < n; c += 1) {
    let best = -Infinity;
    for (const env of ob.environment_centroids) {
      const val = dot(osUnit, env[c]);
      if (val > best) best = val;
    }
    templateRaw[c] = Number.isFinite(best) ? best : 0;
  }
  const template = standardizeScalar(templateRaw);
  const nuisance = standardizeScalar(rawOB);
  const ordered = standardizeScalar(template.map((t, i) => 0.5 * t + 0.5 * nuisance[i]));
  const scores = hell.map((hv, i) => (1 - weight) * hv + weight * ordered[i]);
  return { scores, rawH, rawOB };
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
  // Strict loose matching: only allow snapshot/version suffix tails (e.g. -20251001, -latest, -v1),
  // never allow cross-tier prefix collisions like glm-5.3-flash matching glm-5.3 or gpt-5-mini matching gpt-5.
  for (const m of bank.models) {
    const normId = normalizeModelSlug(m.id);
    if (normId.startsWith(req) || req.startsWith(normId)) {
      const tail = req.length >= normId.length ? req.slice(normId.length) : normId.slice(req.length);
      if (/^-(?:202\d{5}|latest|v\d+(?:-\d+)?)$/i.test(tail)) {
        return m;
      }
    }
  }
  return null;
}

export function attributeFingerprint(outputs, claimedModel, bankPathOrOptions = DEFAULT_BANK_PATH) {
  const opts =
    typeof bankPathOrOptions === 'string'
      ? { bankPath: bankPathOrOptions }
      : { bankPath: DEFAULT_BANK_PATH, ...(bankPathOrOptions || {}) };
  const bank = opts.bank || loadFingerprintBank(opts.bankPath || DEFAULT_BANK_PATH);
  const nowMs = typeof opts.nowMs === 'number' ? opts.nowMs : Date.now();
  const minValid = bank.minimum_valid_numbers || 80;
  const valid = [];
  const diagnostics = [];
  let degenerateRejectedCount = 0;
  let duplicateRejectedCount = 0;

  outputs.forEach((o, index) => {
    const nums = parseModelTraceNumbers(o?.text);
    const minimum = o?.expectedCount ? Math.max(minValid, Math.ceil(o.expectedCount * 0.55)) : minValid;
    if (nums.length < minimum) {
      diagnostics.push({
        index,
        parsedNumbers: nums.length,
        minimumNumbers: minimum,
        accepted: false,
        rejectReason: 'too_short',
      });
      return;
    }

    const deg = inspectSequenceDegeneracy(nums);
    if (deg.degenerate) {
      degenerateRejectedCount += 1;
      diagnostics.push({
        index,
        parsedNumbers: nums.length,
        minimumNumbers: minimum,
        accepted: false,
        rejectReason: `degenerate:${deg.reason}`,
      });
      return;
    }

    const isDuplicate = valid.some((prev) => computePositionalOverlap(nums, prev.nums) > 0.9);
    if (isDuplicate) {
      duplicateRejectedCount += 1;
      diagnostics.push({
        index,
        parsedNumbers: nums.length,
        minimumNumbers: minimum,
        accepted: false,
        rejectReason: 'duplicate_round',
      });
      return;
    }

    const scored = robustScoreNumbers(nums, bank);
    diagnostics.push({
      index,
      parsedNumbers: nums.length,
      minimumNumbers: minimum,
      accepted: true,
      rejectReason: null,
    });
    valid.push({
      nums,
      counts: countNumbers355(nums),
      scores: scored.scores,
      rawH: scored.rawH,
      rawOB: scored.rawOB,
    });
  });

  const claimedDef = findClaimedModelInBank(claimedModel, bank);
  const claimedExpectedFamily = claimedDef?.family || inferExpectedBankFamily(claimedModel);
  const verdictPath = [];

  if (valid.length === 0) {
    verdictPath.push(
      `valid_rounds=0/${outputs.length}(deg=${degenerateRejectedCount},dup=${duplicateRejectedCount})`,
      'status=insufficient'
    );
    return {
      bankModelCount: bank.models.length,
      usedOutputs: 0,
      diagnostics,
      prediction: null,
      predictionName: null,
      probability: 0,
      lowConfidence: true,
      familyPrediction: null,
      familyPredictionName: null,
      familyProbability: 0,
      familyProbabilities: [],
      topCandidates: [],
      claimedInBank: Boolean(claimedDef),
      claimedCanonicalId: claimedDef?.id || null,
      claimedExpectedFamily,
      claimedModelRank: null,
      claimedModelProb: null,
      claimedMatchStatus: 'insufficient',
      cvAccuracy: null,
      topRawH: null,
      topRawOB: null,
      topJsSimilarity: null,
      degenerateRejectedCount,
      duplicateRejectedCount,
      siblingClusterMatched: false,
      verdictPath,
      baselineProvenanceWarning: null,
    };
  }

  const n = bank.models.length;
  const combinedScores = new Array(n).fill(0);
  const combinedRawH = new Array(n).fill(0);
  const combinedRawOB = new Array(n).fill(0);
  for (const v of valid) {
    for (let c = 0; c < n; c += 1) {
      combinedScores[c] += v.scores[c];
      combinedRawH[c] += v.rawH[c];
      combinedRawOB[c] += v.rawOB[c];
    }
  }
  for (let c = 0; c < n; c += 1) {
    combinedScores[c] /= valid.length;
    combinedRawH[c] /= valid.length;
    combinedRawOB[c] /= valid.length;
  }

  const calibRound = Math.min(valid.length, 3);
  const calibKey = String(calibRound);
  const symmetricMode = usesSymmetricNuisanceOB(bank);
  const defaultBeta = symmetricMode ? MERGED_BETA_BY_ROUNDS[calibRound] : 7.0;
  const calib = bank.calibration?.[calibKey] || { beta: defaultBeta, cv_accuracy: null };
  const beta = symmetricMode ? MERGED_BETA_BY_ROUNDS[calibRound] : calib.beta;
  const probs = softmax(beta, combinedScores);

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
      rawH: Math.round(combinedRawH[idx] * 10000) / 10000,
      rawOB: Math.round(combinedRawOB[idx] * 10000) / 10000,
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
  const topModelDef = bank.models.find((m) => m.id === top.modelId) || null;
  const winFam = familyProbabilities[0];
  const lowConfidence = top.probability < 0.6;
  const topRawH = top.rawH;
  const topRawOB = top.rawOB;
  const topJsSimilarity = top.jsSimilarity;

  let claimedModelRank = null;
  let claimedModelProb = null;
  if (claimedDef) {
    const idx = allResults.findIndex((r) => r.modelId === claimedDef.id);
    if (idx >= 0) {
      claimedModelRank = idx + 1;
      claimedModelProb = allResults[idx].probability;
    }
  }

  const siblingGroup = claimedDef ? SIBLING_MODEL_GROUPS.find((g) => g.includes(claimedDef.id)) : null;
  const siblingMatched = (() => {
    if (!claimedDef || !siblingGroup || !siblingGroup.includes(top.modelId)) return false;
    const combinedSiblingProb = allResults
      .filter((r) => siblingGroup.includes(r.modelId))
      .reduce((sum, r) => sum + r.probability, 0);
    return combinedSiblingProb >= 0.6;
  })();
  const siblingClusterMatched = Boolean(siblingMatched && (top.modelId !== claimedDef.id || lowConfidence));

  verdictPath.push(
    `valid_rounds=${valid.length}/${outputs.length}`,
    `top=${top.modelId}(p=${top.probability},rawH=${topRawH},rawOB=${topRawOB},js=${topJsSimilarity})`
  );

  let claimedMatchStatus = 'not_in_bank';
  if (!claimedDef) {
    const passesOodFitGate =
      Boolean(claimedExpectedFamily) &&
      Boolean(winFam) &&
      winFam.family !== claimedExpectedFamily &&
      winFam.probability >= 0.85 &&
      topRawH >= 0.3 &&
      topRawOB >= 0.3 &&
      topJsSimilarity >= 0.78;
    if (passesOodFitGate) {
      claimedMatchStatus = 'family_mismatch';
      verdictPath.push(`ood_gate=passed(fam=${winFam.family}:${winFam.probability})`, 'status=family_mismatch');
    } else {
      claimedMatchStatus = 'not_in_bank';
      verdictPath.push('ood_gate=conservative_reject', 'status=not_in_bank');
    }
  } else if (siblingMatched) {
    claimedMatchStatus = 'matched';
    verdictPath.push(siblingClusterMatched ? 'sibling_cluster=matched' : 'exact_top1=matched', 'status=matched');
  } else if (lowConfidence) {
    claimedMatchStatus = 'low_confidence';
    verdictPath.push(`low_conf(p=${top.probability}<0.6)`, 'status=low_confidence');
  } else if (claimedModelRank === 1 || (claimedModelProb !== null && claimedModelProb >= 0.25)) {
    claimedMatchStatus = 'matched';
    verdictPath.push(`claimed_rank=${claimedModelRank}(p=${claimedModelProb})`, 'status=matched');
  } else if (top.probability >= 0.72 && (claimedModelProb ?? 0) < 0.15) {
    claimedMatchStatus = 'mismatch';
    verdictPath.push(`claimed_rank=${claimedModelRank}(p=${claimedModelProb})`, 'candidate=mismatch');
  } else {
    claimedMatchStatus = 'low_confidence';
    verdictPath.push('ambiguous_margin', 'status=low_confidence');
  }

  let baselineProvenanceWarning = null;
  const claimedProv = classifyBaselineProvenance(claimedDef, nowMs);
  const topProv = classifyBaselineProvenance(topModelDef, nowMs);
  const nonDirectOrStaleClaimed = claimedDef && (claimedProv.tier === 'third_party_relay' || claimedProv.stale);
  const nonDirectOrStaleTop = topModelDef && (topProv.tier === 'third_party_relay' || topProv.stale);

  if (claimedMatchStatus === 'mismatch') {
    const sameFamily = claimedDef && top.family === claimedDef.family;
    if ((sameFamily && nonDirectOrStaleClaimed) || nonDirectOrStaleTop) {
      const reasons = [];
      if (nonDirectOrStaleClaimed) {
        reasons.push(
          `claimed baseline "${claimedDef.id}" is ${claimedProv.tier}${claimedProv.stale ? ` (${claimedProv.ageDays}d stale)` : ''}`
        );
      }
      if (nonDirectOrStaleTop) {
        reasons.push(
          `winning baseline "${top.modelId}" is ${topProv.tier}${topProv.stale ? ` (${topProv.ageDays}d stale)` : ''}`
        );
      }
      baselineProvenanceWarning = `Downgraded mismatch to low_confidence: ${reasons.join('; ')}`;
      claimedMatchStatus = 'low_confidence';
      verdictPath.push('provenance_guard=downgraded_to_low_confidence');
    } else {
      verdictPath.push('status=mismatch');
    }
  } else if (nonDirectOrStaleClaimed) {
    baselineProvenanceWarning = `Reference baseline "${claimedDef.id}" sourced from ${claimedProv.tier}${claimedProv.stale ? ` (${claimedProv.ageDays}d old)` : ''}`;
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
    familyPredictionName: winFam?.displayName || null,
    familyProbability: winFam?.probability || 0,
    familyProbabilities,
    topCandidates: allResults.slice(0, 5),
    claimedInBank: Boolean(claimedDef),
    claimedCanonicalId: claimedDef?.id || null,
    claimedExpectedFamily,
    claimedModelRank,
    claimedModelProb,
    claimedMatchStatus,
    cvAccuracy: calib.cv_accuracy ?? null,
    topRawH,
    topRawOB,
    topJsSimilarity,
    degenerateRejectedCount,
    duplicateRejectedCount,
    siblingClusterMatched,
    verdictPath,
    baselineProvenanceWarning,
  };
}
