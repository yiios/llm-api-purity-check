#!/usr/bin/env node
/**
 * Build-time fingerprint bank synchronization script.
 *
 * Reads (read-only) from ../api-monitor-server/src/data/fingerprintBank/:
 *   - bank.generated.json (18 base GPT/Claude reference models + nuisance projection basis)
 *   - local.references.json (20 additional multi-family models: DeepSeek, Gemini, Qwen, Kimi, GLM, GPT-6, Claude)
 *
 * Produces a compact, symmetric 38-model offline bank at data/bank.generated.json (< 250 KB):
 *   - Strips unused `behavioral` (17.9 KB) dead data and raw per-sample arrays
 *   - Drops asymmetric 12-vs-1 `ordered_blocks.environment_centroids` (329+ KB) in favor of
 *     symmetric nuisance-projected ordered_blocks centroids (w = 0.4, hellinger = 0.6)
 *   - Stores calibrated merged-bank softmax temperatures (1r: 3.5, 2r: 4.5, 3r+: 5.0)
 *   - Rounds float vectors to 6 decimal places (~1e-6 precision) for compact npm distribution
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI_ROOT = path.resolve(__dirname, '..');
const DEFAULT_SERVER_BANK = path.resolve(
  CLI_ROOT,
  '../api-monitor-server/src/data/fingerprintBank/bank.generated.json'
);
const DEFAULT_LOCAL_REFS = path.resolve(
  CLI_ROOT,
  '../api-monitor-server/src/data/fingerprintBank/local.references.json'
);
const DEFAULT_OUT_PATH = path.resolve(CLI_ROOT, 'data/bank.generated.json');

const FP_VALUE_MIN = 1;
const FP_VALUE_MAX = 355;
const FP_DIMENSION = FP_VALUE_MAX - FP_VALUE_MIN + 1;
const FP_ALPHA = 0.5;
const MAX_TARGET_BYTES = 250 * 1024;

function dot(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i += 1) s += a[i] * b[i];
  return s;
}

function unit(v) {
  const n = Math.max(Math.sqrt(dot(v, v)), 1e-12);
  return v.map((x) => x / n);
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

function countNumbers355(nums) {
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

function isDegenerateSample(nums) {
  if (!Array.isArray(nums) || nums.length < 2) return true;
  let stepOne = 0;
  let adjacentRepeat = 0;
  const unique = new Set();
  unique.add(nums[0]);
  for (let i = 1; i < nums.length; i += 1) {
    unique.add(nums[i]);
    if (nums[i] === nums[i - 1]) adjacentRepeat += 1;
    else if (Math.abs(nums[i] - nums[i - 1]) === 1) stepOne += 1;
  }
  const transitions = nums.length - 1;
  if (stepOne / transitions > 0.35) return true;
  if (adjacentRepeat / transitions > 0.35) return true;
  if (unique.size < Math.min(30, nums.length * 0.15)) return true;
  return false;
}

function roundVec(vec, digits = 6) {
  const factor = 10 ** digits;
  return vec.map((v) => Math.round(v * factor) / factor);
}

function parseCliArgs(argv) {
  const opts = {
    serverBank: DEFAULT_SERVER_BANK,
    localRefs: DEFAULT_LOCAL_REFS,
    outPath: DEFAULT_OUT_PATH,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--server-bank') opts.serverBank = path.resolve(argv[++i] || '');
    else if (a === '--local-refs') opts.localRefs = path.resolve(argv[++i] || '');
    else if (a === '--out') opts.outPath = path.resolve(argv[++i] || '');
    else throw new Error(`Unknown argument: ${a}`);
  }
  return opts;
}

export function buildCompactSyncedBank({
  serverBankPath = DEFAULT_SERVER_BANK,
  localRefsPath = DEFAULT_LOCAL_REFS,
  outPath = DEFAULT_OUT_PATH,
} = {}) {
  if (!fs.existsSync(serverBankPath)) {
    throw new Error(`Source bank.generated.json not found at ${serverBankPath}`);
  }
  if (!fs.existsSync(localRefsPath)) {
    throw new Error(`Source local.references.json not found at ${localRefsPath}`);
  }

  const rawBase = JSON.parse(fs.readFileSync(serverBankPath, 'utf-8'));
  const baseNumeric = rawBase.numeric;
  if (!baseNumeric || !Array.isArray(baseNumeric.models) || !baseNumeric.robust) {
    throw new Error(`Invalid base bank schema in ${serverBankPath}`);
  }

  const localRefs = JSON.parse(fs.readFileSync(localRefsPath, 'utf-8'));
  if (!Array.isArray(localRefs)) {
    throw new Error(`Invalid local.references.json schema in ${localRefsPath}`);
  }

  const minValid = baseNumeric.minimum_valid_numbers || 80;
  const baseH = baseNumeric.robust.hellinger;
  const baseOB = baseNumeric.robust.ordered_blocks;

  // Clone base models with only inference-required metadata
  const models = baseNumeric.models.map((m) => ({
    id: m.id,
    display_name: m.display_name || m.id,
    family: m.family,
    family_name: m.family_name || m.family,
    counts: m.counts,
    ...(Array.isArray(m.aliases) && m.aliases.length > 0 ? { aliases: m.aliases } : {}),
    reference_source: 'modeltrace_base',
  }));

  const modelOrder = baseNumeric.robust.model_order.slice();
  const hCentroids = baseH.centroids.map((c) => c.slice());
  const obCentroids = baseOB.centroids.map((c) => c.slice());

  let mergedLocalCount = 0;
  let skippedDegenerateSamples = 0;

  for (const ref of localRefs) {
    if (!ref || !ref.id || !Array.isArray(ref.samples) || ref.samples.length < 20) continue;

    const validLengthSamples = ref.samples.filter(
      (nums) => Array.isArray(nums) && nums.length >= minValid
    );
    const cleanSamples = validLengthSamples.filter((nums) => !isDegenerateSample(nums));
    const chosenSamples = cleanSamples.length >= 20 ? cleanSamples : validLengthSamples;
    skippedDegenerateSamples += validLengthSamples.length - chosenSamples.length;
    if (chosenSamples.length < 20) continue;

    const hc = new Array(FP_DIMENSION).fill(0);
    const oc = new Array(baseOB.feature_mean.length).fill(0);
    const counts = new Array(FP_DIMENSION).fill(0);

    for (const nums of chosenSamples) {
      for (const n of nums) {
        if (n >= FP_VALUE_MIN && n <= FP_VALUE_MAX) counts[n - FP_VALUE_MIN] += 1;
      }
      const hv = unit(
        projectOut(
          standardizeWithStats(hellingerFeature(countNumbers355(nums)), baseH.feature_mean, baseH.feature_scale),
          baseH.nuisance_basis
        )
      );
      const ovProj = unit(
        projectOut(
          standardizeWithStats(orderedBlockFeature(nums), baseOB.feature_mean, baseOB.feature_scale),
          baseOB.nuisance_basis
        )
      );
      for (let i = 0; i < hc.length; i += 1) hc[i] += hv[i];
      for (let i = 0; i < oc.length; i += 1) oc[i] += ovProj[i];
    }

    const modelDef = {
      id: ref.id,
      display_name: ref.display_name || ref.id,
      family: ref.family,
      family_name: ref.family_name || ref.family,
      counts,
      ...(Array.isArray(ref.aliases) && ref.aliases.length > 0 ? { aliases: ref.aliases } : {}),
      ...(ref.source ? { reference_source: ref.source } : {}),
      ...(ref.captured_at ? { captured_at: ref.captured_at } : {}),
      reference_samples: chosenSamples.length,
    };

    const existingIdx = models.findIndex((m) => m.id === ref.id);
    if (existingIdx >= 0) {
      models[existingIdx] = modelDef;
      modelOrder[existingIdx] = ref.id;
      hCentroids[existingIdx] = unit(hc);
      obCentroids[existingIdx] = unit(oc);
    } else {
      models.push(modelDef);
      modelOrder.push(ref.id);
      hCentroids.push(unit(hc));
      obCentroids.push(unit(oc));
    }
    mergedLocalCount += 1;
  }

  // Construct compact output (no behavioral dead data, no environment_centroids 12-vs-1 bias, no raw samples)
  const compactBank = {
    numeric: {
      version: 2,
      merged_symmetric: true,
      minimum_valid_numbers: minValid,
      models,
      robust: {
        model_order: modelOrder,
        symmetric_nuisance_ob: true,
        hellinger: {
          feature_mean: roundVec(baseH.feature_mean, 6),
          feature_scale: roundVec(baseH.feature_scale, 6),
          nuisance_basis: baseH.nuisance_basis.map((v) => roundVec(v, 6)),
          centroids: hCentroids.map((v) => roundVec(v, 6)),
        },
        ordered_blocks: {
          weight: 0.4,
          feature_mean: roundVec(baseOB.feature_mean, 6),
          feature_scale: roundVec(baseOB.feature_scale, 6),
          nuisance_basis: baseOB.nuisance_basis.map((v) => roundVec(v, 6)),
          centroids: obCentroids.map((v) => roundVec(v, 6)),
        },
      },
      calibration: {
        '1': { beta: 3.5, cv_accuracy: null },
        '2': { beta: 4.5, cv_accuracy: null },
        '3': { beta: 5.0, cv_accuracy: null },
      },
    },
    source: {
      ...(rawBase.source && typeof rawBase.source === 'object' ? rawBase.source : {}),
      merged_models: models.length,
      local_models: mergedLocalCount,
      synced_by: 'scripts/sync-bank.mjs',
    },
  };

  const serialized = JSON.stringify(compactBank);
  const byteSize = Buffer.byteLength(serialized, 'utf-8');
  if (byteSize >= MAX_TARGET_BYTES) {
    throw new Error(
      `Synced bank exceeds target 250KB budget: ${byteSize} bytes (${(byteSize / 1024).toFixed(1)} KB)`
    );
  }

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, serialized, 'utf-8');

  const familyCounts = {};
  for (const m of models) {
    familyCounts[m.family] = (familyCounts[m.family] || 0) + 1;
  }

  return {
    outPath,
    modelCount: models.length,
    mergedLocalCount,
    skippedDegenerateSamples,
    byteSize,
    familyCounts,
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const opts = parseCliArgs(process.argv.slice(2));
  const summary = buildCompactSyncedBank({
    serverBankPath: opts.serverBank,
    localRefsPath: opts.localRefs,
    outPath: opts.outPath,
  });
  console.log(
    `[sync-bank] Wrote ${summary.modelCount} models (+${summary.mergedLocalCount} local refs, ` +
      `${summary.skippedDegenerateSamples} degenerate sample(s) filtered) -> ${summary.outPath}`
  );
  console.log(
    `[sync-bank] Size: ${summary.byteSize} bytes (${(summary.byteSize / 1024).toFixed(1)} KB < 250 KB)`
  );
  console.log(`[sync-bank] Families: ${JSON.stringify(summary.familyCounts)}`);
}
