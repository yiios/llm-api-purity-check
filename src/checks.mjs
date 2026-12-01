/**
 * Anti-downgrade, real Prompt Caching, streaming cadence, token-billing sanity
 * (with thinking/reasoning exemption), upstream channel visibility,
 * and /v1/responses instruction/tools tamper checks.
 *
 * Extracted from AIAPIPK (https://www.aiapipk.com/detect/).
 */

import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { callLlm, isReasoningCapableModel } from './client.mjs';

export const NEUTRAL_PROBE_TOOLS = [
  { name: 'lookup_weather', description: 'Return current weather summary for a city.' },
  { name: 'check_inventory', description: 'Return stock availability for a catalog SKU.' },
  { name: 'query_timezone', description: 'Return current local time offset for a region.' },
  { name: 'fetch_exchange_rate', description: 'Return latest currency conversion rate.' },
  { name: 'get_shipping_eta', description: 'Return estimated delivery window for a parcel.' },
];

const CODEBASE_SCENARIOS = [
  {
    domain: 'order-ledger',
    header: '// TypeScript settlement reconciliation module',
    questionRound1:
      'In one concise sentence, what fee weights does computeNetReceivable apply to refundedCents vs grossCents?',
    questionRound2:
      'In one concise sentence, what default fallback settlement delay does selectSettlementRail use when a key is missing from delayMap?',
    buildBlock: (i) => `
export class OrderLedgerBatch${i} {
  private readonly batchId = "ledger_${i}";
  private readonly maxAttempts = ${(i % 3) + 2};
  private readonly railWeights = new Map<string, number>([
    ["ach_primary_${i}", ${100 + i * 5}],
    ["wire_backup_${i}", ${45 + i * 3}],
    ["card_fallback_${i}", ${18 + i}],
  ]);

  public selectSettlementRail(delayMap: Record<string, number>, disputeRateMap: Record<string, number>): string {
    let bestRail = "ach_primary_${i}";
    let bestScore = -Infinity;
    for (const [rail, baseWeight] of this.railWeights.entries()) {
      const delayMs = Math.max(40, delayMap[rail] ?? 750);
      const disputeRate = Math.min(1, Math.max(0, disputeRateMap[rail] ?? 0));
      const reliability = (1 - disputeRate) * (1 - disputeRate);
      const score = (baseWeight * reliability) / Math.log2(delayMs + 16);
      if (score > bestScore) {
        bestScore = score;
        bestRail = rail;
      }
    }
    return bestRail;
  }

  public computeNetReceivable(grossCents: number, refundedCents: number, feeBps: number, fxRate: number): number {
    const netVolume = Math.max(0, grossCents - refundedCents) * 0.985 + refundedCents * 0.05;
    const adjusted = (netVolume - (grossCents * feeBps) / 10_000) / 100;
    return Math.round(adjusted * fxRate * 10000) / 10000;
  }
}`,
  },
  {
    domain: 'inventory-planner',
    header: '// TypeScript warehouse dock scheduling module',
    questionRound1:
      'In one concise sentence, how does estimateRestockBuffer weight expeditedUnits vs standardUnits?',
    questionRound2:
      'In one concise sentence, what default fallback congestion score does allocateDockLane use when a lane is missing from congestionMap?',
    buildBlock: (i) => `
export class WarehouseSlotPlanner${i} {
  private readonly zoneId = "zone_${i}";
  private readonly shiftLimit = ${(i % 4) + 3};
  private readonly dockPriorities = new Map<string, number>([
    ["north_bay_${i}", ${110 + i * 4}],
    ["east_bay_${i}", ${50 + i * 3}],
    ["overflow_${i}", ${20 + i}],
  ]);

  public allocateDockLane(congestionMap: Record<string, number>, faultRateMap: Record<string, number>): string {
    let bestLane = "north_bay_${i}";
    let bestScore = -Infinity;
    for (const [lane, priority] of this.dockPriorities.entries()) {
      const congestion = Math.max(30, congestionMap[lane] ?? 620);
      const faultRate = Math.min(1, Math.max(0, faultRateMap[lane] ?? 0));
      const uptimeFactor = (1 - faultRate) * (1 - faultRate);
      const score = (priority * uptimeFactor) / Math.log2(congestion + 12);
      if (score > bestScore) {
        bestScore = score;
        bestLane = lane;
      }
    }
    return bestLane;
  }

  public estimateRestockBuffer(standardUnits: number, expeditedUnits: number, transitDays: number, safetyRatio: number): number {
    const weightedUnits = Math.max(0, standardUnits) * 1.0 + Math.max(0, expeditedUnits) * 2.5;
    const buffer = (weightedUnits * Math.max(1, transitDays)) / 100;
    return Math.round(buffer * safetyRatio * 1000) / 1000;
  }
}`,
  },
  {
    domain: 'metric-rollup',
    header: '// TypeScript time-series metric retention module',
    questionRound1:
      'In one concise sentence, how does computeWeightedQuota weight warmSamples vs hotSamples?',
    questionRound2:
      'In one concise sentence, what default fallback ingestion lag does selectRetentionTier use when a tier is missing from lagMap?',
    buildBlock: (i) => `
export class MetricWindowAggregator${i} {
  private readonly bucketId = "rollup_${i}";
  private readonly maxFlushRetries = ${(i % 3) + 2};
  private readonly tierCapacities = new Map<string, number>([
    ["hot_nvme_${i}", ${120 + i * 6}],
    ["warm_ssd_${i}", ${55 + i * 2}],
    ["cold_obj_${i}", ${22 + i}],
  ]);

  public selectRetentionTier(lagMap: Record<string, number>, dropRateMap: Record<string, number>): string {
    let bestTier = "hot_nvme_${i}";
    let bestScore = -Infinity;
    for (const [tier, capacity] of this.tierCapacities.entries()) {
      const lagMs = Math.max(25, lagMap[tier] ?? 910);
      const dropRate = Math.min(1, Math.max(0, dropRateMap[tier] ?? 0));
      const durability = (1 - dropRate) * (1 - dropRate);
      const score = (capacity * durability) / Math.log2(lagMs + 20);
      if (score > bestScore) {
        bestScore = score;
        bestTier = tier;
      }
    }
    return bestTier;
  }

  public computeWeightedQuota(hotSamples: number, warmSamples: number, coldSamples: number, scale: number): number {
    const activeCost = Math.max(0, hotSamples) * 1.0 + Math.max(0, warmSamples) * 0.25;
    const totalUnits = (activeCost + Math.max(0, coldSamples) * 0.05) / 100_000;
    return Math.round(totalUnits * scale * 10000) / 10000;
  }
}`,
  },
  {
    domain: 'task-dispatcher',
    header: '// TypeScript background job dispatcher module',
    questionRound1:
      'In one concise sentence, how does calculateRetryBudget weight deadLetterJobs vs activeJobs?',
    questionRound2:
      'In one concise sentence, what default fallback queue depth does pickWorkerShard use when a shard is missing from depthMap?',
    buildBlock: (i) => `
export class TaskQueueDispatcher${i} {
  private readonly poolId = "worker_pool_${i}";
  private readonly concurrencyCap = ${(i % 5) + 4};
  private readonly shardWeights = new Map<string, number>([
    ["shard_alpha_${i}", ${105 + i * 5}],
    ["shard_beta_${i}", ${48 + i * 3}],
    ["shard_gamma_${i}", ${19 + i}],
  ]);

  public pickWorkerShard(depthMap: Record<string, number>, timeoutRateMap: Record<string, number>): string {
    let bestShard = "shard_alpha_${i}";
    let bestScore = -Infinity;
    for (const [shard, weight] of this.shardWeights.entries()) {
      const depth = Math.max(20, depthMap[shard] ?? 480);
      const timeoutRate = Math.min(1, Math.max(0, timeoutRateMap[shard] ?? 0));
      const stability = (1 - timeoutRate) * (1 - timeoutRate);
      const score = (weight * stability) / Math.log2(depth + 14);
      if (score > bestScore) {
        bestScore = score;
        bestShard = shard;
      }
    }
    return bestShard;
  }

  public calculateRetryBudget(activeJobs: number, deadLetterJobs: number, backoffMs: number, factor: number): number {
    const weightedJobs = Math.max(0, activeJobs) * 1.0 + Math.max(0, deadLetterJobs) * 4.0;
    const budgetSec = (weightedJobs * Math.max(50, backoffMs)) / 60_000;
    return Math.round(budgetSec * factor * 10000) / 10000;
  }
}`,
  },
];

export function buildCodebasePrefixScenario(repeatBlocks = 14, seed) {
  const idx =
    seed !== undefined
      ? Math.abs(Math.trunc(Number(seed))) % CODEBASE_SCENARIOS.length
      : crypto.randomInt(0, CODEBASE_SCENARIOS.length);
  const scenario = CODEBASE_SCENARIOS[idx];
  const blocks = [];
  for (let i = 1; i <= repeatBlocks; i += 1) {
    blocks.push(scenario.buildBlock(i));
  }
  return {
    domain: scenario.domain,
    prefix: `${scenario.header}\n${blocks.join('\n')}`,
    questionRound1: scenario.questionRound1,
    questionRound2: scenario.questionRound2,
  };
}

export function buildCodebasePrefix(repeatBlocks = 14, seed) {
  return buildCodebasePrefixScenario(repeatBlocks, seed).prefix;
}

export function solveTwoShapePigeonhole(a1, a2, p1, p2, w1, w2) {
  let optimal = Number.POSITIVE_INFINITY;
  let bestX = 0;
  let bestY = 0;
  const maxS1 = a1 + p1 + w1;
  const maxS2 = a2 + p2 + w2;

  for (let x = 0; x <= maxS1; x += 1) {
    for (let y = 0; y <= maxS2; y += 1) {
      const canFail =
        x <= w1 ||
        y <= w2 ||
        (x <= a1 + w1 && y <= a2 + w2) ||
        (x <= p1 + w1 && y <= p2 + w2);
      if (!canFail && x + y < optimal) {
        optimal = x + y;
        bestX = x;
        bestY = y;
      }
    }
  }

  const trap =
    Math.max(a1 + a2 + w1 + w2, p1 + p2 + w1 + w2, a1 + p1 + w1 + w2, a2 + p2 + w1 + w2) + 1;

  return { optimal, bestX, bestY, trap };
}

export function buildDynamicPuzzle(seed) {
  let rngState =
    seed !== undefined ? seed >>> 0 : (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
  const nextRand = () => {
    rngState = (Math.imul(1664525, rngState) + 1013904223) >>> 0;
    return rngState / 0x100000000;
  };
  const randInt = (min, max) => min + Math.floor(nextRand() * (max - min + 1));

  let a1 = 8, a2 = 6, p1 = 10, p2 = 8, w1 = 7, w2 = 5;
  let solved = solveTwoShapePigeonhole(a1, a2, p1, p2, w1, w2);

  for (let attempt = 0; attempt < 40; attempt += 1) {
    const ca1 = randInt(5, 11);
    const ca2 = randInt(5, 10);
    const cp1 = randInt(6, 12);
    const cp2 = randInt(5, 10);
    const cw1 = randInt(5, 10);
    const cw2 = randInt(3, 8);
    const res = solveTwoShapePigeonhole(ca1, ca2, cp1, cp2, cw1, cw2);
    if (res.optimal !== 21 && res.optimal >= 17 && res.optimal <= 34 && res.trap - res.optimal >= 6) {
      a1 = ca1; a2 = ca2; p1 = cp1; p2 = cp2; w1 = cw1; w2 = cw2;
      solved = res;
      break;
    }
  }

  const prompt =
    'Do NOT use any tools or web search. An opaque box contains candies in 3 flavors (strawberry, mango, blueberry) and 2 shapes (cube, sphere). ' +
    'You can distinguish cube vs sphere purely by touch before pulling each candy out, so you can decide in advance how many cubes and how many spheres to draw. ' +
    `Counts: ${a1} strawberry cubes, ${a2} strawberry spheres, ${p1} mango cubes, ${p2} mango spheres, ${w1} blueberry cubes, ${w2} blueberry spheres. ` +
    'What is the MINIMUM total number of candies you must draw (by choosing a fixed split of cubes + spheres in advance) to GUARANTEE having both a strawberry and a mango candy of DIFFERENT shapes (either strawberry cube + mango sphere, OR strawberry sphere + mango cube)? ' +
    'Think carefully and end your response with a single final line: ANSWER: <integer>';

  return {
    prompt,
    expected: solved.optimal,
    trapAnswer: solved.trap,
    bestSplit: { cubes: solved.bestX, spheres: solved.bestY },
  };
}

export function gradeDynamicPuzzle(replyText, expected) {
  const text = String(replyText || '').trim().slice(-4000);
  if (!text) return { passed: false, parsed: null };
  const m = text.match(/ANSWER\s*[:=]\s*(-?\d+)/i);
  if (m) return { passed: Number(m[1]) === expected, parsed: Number(m[1]) };
  const exact = text.match(/^\s*(-?\d+)\s*$/);
  if (exact) return { passed: Number(exact[1]) === expected, parsed: Number(exact[1]) };
  const nums = text.match(/-?\d+/g);
  if (!nums || nums.length === 0) return { passed: false, parsed: null };
  const last = Number(nums[nums.length - 1]);
  return { passed: last === expected, parsed: last };
}

export function computeResponsesEchoDiff({ sentInstructions = '', sentToolNames = [], echoInstructions = null, echoTools = null }) {
  const tamperFlags = [];
  const sentInstr = sentInstructions.trim();
  const echoInstr = typeof echoInstructions === 'string' ? echoInstructions.trim() : null;

  if (echoInstr !== null) {
    if (!sentInstr && echoInstr.length >= 60) {
      tamperFlags.push('instructions_injected');
    } else if (sentInstr && echoInstr !== sentInstr) {
      const normSent = sentInstr.replace(/\s+/g, ' ');
      const normEcho = echoInstr.replace(/\s+/g, ' ');
      if (Math.abs(normEcho.length - normSent.length) >= 40 || (!normEcho.includes(normSent) && normEcho.length >= 40)) {
        tamperFlags.push('instructions_injected');
      }
    }
  }

  if (Array.isArray(echoTools)) {
    if (sentToolNames.length === 0 && echoTools.length > 0) {
      tamperFlags.push('tools_injected');
    } else if (sentToolNames.length > 0) {
      const echoedNames = new Set(echoTools.map((t) => String(t?.name || t?.function?.name || '').trim()).filter(Boolean));
      if (sentToolNames.some((n) => !echoedNames.has(n))) {
        tamperFlags.push('tools_deleted');
      }
    }
  }

  return tamperFlags;
}

/**
 * Conservative zero-dependency output token estimator (used to catch gross >1.6x billing inflation).
 * For exact BPE/Tiktoken recount, use the online verifier at https://www.aiapipk.com/detect/.
 */
export function estimateConservativeMaxTokens(text) {
  const s = String(text || '');
  if (!s) return 0;
  const cjk = (s.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) || []).length;
  const nonCjk = s.length - cjk;
  // Upper-bound conservative estimate: ~1.5 tok per CJK char + ~0.38 tok per ASCII/Latin char + overhead
  return Math.max(12, Math.ceil(cjk * 1.5 + nonCjk * 0.38 + 20));
}

/**
 * Server-consistent output billing evaluation with thinking/reasoning exemption:
 * 1. If upstream explicitly reports `reasoningTokens > 0`, subtract them and re-check visible ratio (>1.6x & >120 tok).
 * 2. If `reasoningTokens === 0` but thinking content (`thinkingChars > 0`) or cryptographic thinking signature
 *    (`thinkingSigPresent` / `redactedThinking`) is observed:
 *    - Allow verbose thinking streams accounted for by visible+thinking upper bound (<=1.6x);
 *    - Exempt summarized thinking / thinking-signature outputs under < 8.0x (matching Anthropic adaptive/extended thinking),
 *      while still flagging extreme >= 8.0x billing inflation.
 */
export function evaluateOutputBilling({
  text = '',
  thinkingText = '',
  reportedOutputTokens = null,
  reasoningTokens = 0,
  thinkingChars = null,
  thinkingSigPresent = false,
  redactedThinking = false,
}) {
  const estMax = estimateConservativeMaxTokens(text);
  const reportedOut =
    typeof reportedOutputTokens === 'number' && Number.isFinite(reportedOutputTokens)
      ? reportedOutputTokens
      : null;
  const reportedReasoning =
    typeof reasoningTokens === 'number' && Number.isFinite(reasoningTokens) && reasoningTokens > 0
      ? reasoningTokens
      : 0;
  const actualThinkingChars =
    typeof thinkingChars === 'number' && Number.isFinite(thinkingChars)
      ? thinkingChars
      : String(thinkingText || '').length;
  const hasThinkingSig = Boolean(thinkingSigPresent || redactedThinking);

  const rawInflationRatio =
    reportedOut !== null && estMax > 0 ? Math.round((reportedOut / estMax) * 100) / 100 : null;

  let effectiveReportedOut = reportedOut;
  let effectiveInflationRatio = rawInflationRatio;
  let thinkingExempt = false;
  let thinkingExemptReason = null;
  let billingInflationSuspect = false;

  if (reportedOut !== null && estMax > 0) {
    if (reportedReasoning > 0) {
      effectiveReportedOut = Math.max(0, reportedOut - reportedReasoning);
      effectiveInflationRatio = Math.round((effectiveReportedOut / estMax) * 100) / 100;
      if (effectiveInflationRatio > 1.6 && effectiveReportedOut > 120) {
        billingInflationSuspect = true;
      } else if (rawInflationRatio !== null && rawInflationRatio > 1.6 && reportedOut > 120) {
        thinkingExempt = true;
        thinkingExemptReason = 'reasoning_tokens_subtracted';
      }
    } else if (actualThinkingChars > 0 || hasThinkingSig) {
      const estThinkingMax = thinkingText
        ? estimateConservativeMaxTokens(thinkingText)
        : actualThinkingChars > 0
        ? Math.max(12, Math.ceil(actualThinkingChars * 0.45 + 20))
        : 0;
      const combinedUpper = estMax + estThinkingMax;
      const combinedRatio =
        combinedUpper > 0 ? Math.round((reportedOut / combinedUpper) * 100) / 100 : rawInflationRatio;

      if (combinedRatio !== null && combinedRatio <= 1.6) {
        billingInflationSuspect = false;
        if (rawInflationRatio !== null && rawInflationRatio > 1.6 && reportedOut > 120) {
          thinkingExempt = true;
          thinkingExemptReason = 'thinking_text_accounted';
        }
      } else if (rawInflationRatio !== null && rawInflationRatio < 8.0) {
        billingInflationSuspect = false;
        if (rawInflationRatio > 1.6 && reportedOut > 120) {
          thinkingExempt = true;
          thinkingExemptReason = 'thinking_content_or_signature_exempt';
        }
      } else if (reportedOut > 120) {
        billingInflationSuspect = true;
      }
    } else {
      billingInflationSuspect = rawInflationRatio !== null && rawInflationRatio > 1.6 && reportedOut > 120;
    }
  }

  return {
    conservativeUpperBoundTokens: estMax,
    reportedOutputTokens: reportedOut,
    reasoningTokens: reportedReasoning,
    effectiveReportedOutputTokens: effectiveReportedOut,
    inflationRatio: rawInflationRatio,
    effectiveInflationRatio,
    thinkingChars: actualThinkingChars,
    thinkingSigPresent: hasThinkingSig,
    thinkingExempt,
    thinkingExemptReason,
    billingInflationSuspect,
  };
}

export function getProbeToolName(toolObj) {
  if (!toolObj || typeof toolObj !== 'object') return '';
  return String(toolObj.name || toolObj.function?.name || '').trim();
}

export function buildMinimalProbeTool(protocol, opts = {}) {
  let picked = opts.tool;
  if (!picked) {
    const idx =
      opts.toolIndex !== undefined
        ? Math.abs(Math.trunc(Number(opts.toolIndex))) % NEUTRAL_PROBE_TOOLS.length
        : opts.seed !== undefined
        ? Math.abs(Math.trunc(Number(opts.seed))) % NEUTRAL_PROBE_TOOLS.length
        : crypto.randomInt(0, NEUTRAL_PROBE_TOOLS.length);
    picked = NEUTRAL_PROBE_TOOLS[idx];
  }

  if (protocol === 'anthropic') {
    return [
      {
        name: picked.name,
        description: picked.description,
        input_schema: { type: 'object', properties: {}, required: [] },
      },
    ];
  }
  if (protocol === 'openai-responses') {
    return [
      {
        type: 'function',
        name: picked.name,
        description: picked.description,
        parameters: { type: 'object', properties: {}, required: [] },
      },
    ];
  }
  return [
    {
      type: 'function',
      function: {
        name: picked.name,
        description: picked.description,
        parameters: { type: 'object', properties: {}, required: [] },
      },
    },
  ];
}

/**
 * Classify 3-step A/B/C single-char ("a") prompt-injection probe:
 * - A (bare):        "a", no system, no tools, default headers
 * - B (agent):       "a", 3-word system "Reply OK.", Coding Agent User-Agent, no tools
 * - C (agent+tool):  same as B + 1 minimal neutral business function tool
 *
 * Accounts for Anthropic's native ~260-360 token tool-use system preamble so direct
 * official Anthropic endpoints do not trigger false positives.
 */
export function classifyInjectionProbe({
  protocol = 'openai-chat',
  bareInputTokens,
  agentInputTokens,
  toolInputTokens = null,
  tamperFlags = [],
}) {
  const bare = typeof bareInputTokens === 'number' && Number.isFinite(bareInputTokens) ? bareInputTokens : null;
  const agent = typeof agentInputTokens === 'number' && Number.isFinite(agentInputTokens) ? agentInputTokens : null;
  const tool = typeof toolInputTokens === 'number' && Number.isFinite(toolInputTokens) ? toolInputTokens : null;

  const deltaAgent = bare !== null && agent !== null ? agent - bare : null;
  const deltaTool = agent !== null && tool !== null ? tool - agent : null;
  const toolDeltaFailThreshold = protocol === 'anthropic' ? 750 : 300;
  const toolDeltaWarnThreshold = protocol === 'anthropic' ? 520 : 180;

  if (tamperFlags.length > 0) {
    return {
      status: 'fail',
      tier: 'tamper_detected',
      deltaAgent,
      deltaTool,
      summary: `Response echo tamper detected (${tamperFlags.join(', ')})`,
    };
  }

  if (bare === null && agent === null) {
    return {
      status: 'warn',
      tier: 'unknown',
      deltaAgent: null,
      deltaTool: null,
      summary: 'Upstream omitted usage.input_tokens; cannot measure prompt injection baseline',
    };
  }

  if ((bare !== null && bare > 220) || (agent !== null && agent > 600 && (bare === null || bare > 35))) {
    return {
      status: 'fail',
      tier: 'heavy_injection',
      deltaAgent,
      deltaTool,
      summary: `Global heavy system prompt injection suspected (bare=${bare ?? '?'} tok, agent=${agent ?? '?'} tok)`,
    };
  }

  if (bare !== null && bare <= 35 && deltaAgent !== null && deltaAgent > 180) {
    return {
      status: 'fail',
      tier: 'conditional_injection',
      deltaAgent,
      deltaTool,
      summary: `Conditional UA/system prompt injection detected: bare=${bare} tok jumped +${deltaAgent} tok on agent probe`,
    };
  }

  if (deltaTool !== null && deltaTool > toolDeltaFailThreshold) {
    return {
      status: 'fail',
      tier: 'conditional_tool_injection',
      deltaAgent,
      deltaTool,
      summary: `Conditional tool-triggered prompt injection detected (+${deltaTool} tok for 1 minimal tool)`,
    };
  }

  if (
    (bare !== null && bare > 35) ||
    (deltaAgent !== null && deltaAgent > 60) ||
    (deltaTool !== null && deltaTool > toolDeltaWarnThreshold)
  ) {
    return {
      status: 'warn',
      tier: 'micro_injection',
      deltaAgent,
      deltaTool,
      summary: `Mild extra input token overhead detected (bare=${bare ?? '?'} tok, deltaAgent=${deltaAgent ?? '?'}, deltaTool=${deltaTool ?? '?'})`,
    };
  }

  return {
    status: 'pass',
    tier: 'zero',
    deltaAgent,
    deltaTool,
    summary: 'Clean baseline — no hidden system prompt or conditional injection detected',
  };
}

export async function runInjectionProbe({ baseUrl, apiKey, protocol, model }) {
  const agentUserAgent =
    protocol === 'anthropic' ? 'claude-cli/2.1.0 (external, cli)' : 'codex_cli_rs/0.114.0';
  const tinySystem = 'Reply OK.';
  const minimalTools = buildMinimalProbeTool(protocol);
  const probeToolName = getProbeToolName(minimalTools[0]);

  // Probe A: Bare single-character baseline (no system, no tools, default UA)
  const probeA = await callLlm({
    baseUrl,
    apiKey,
    protocol,
    model,
    userPrompt: 'a',
    stream: false,
    maxTokens: 8,
    temperature: 0,
  });

  // Probe B: Same single-char + tiny 3-word system + Coding Agent User-Agent
  const probeB = await callLlm({
    baseUrl,
    apiKey,
    protocol,
    model,
    system: tinySystem,
    userPrompt: 'a',
    stream: false,
    maxTokens: 8,
    temperature: 0,
    extraHeaders: { 'user-agent': agentUserAgent },
  });

  // Probe C: Same as B + 1 minimal neutral tool (best-effort; some relays reject tools on certain models)
  let probeC = null;
  let toolError = null;
  try {
    probeC = await callLlm({
      baseUrl,
      apiKey,
      protocol,
      model,
      system: tinySystem,
      userPrompt: 'a',
      stream: false,
      maxTokens: 8,
      temperature: 0,
      tools: minimalTools,
      extraHeaders: { 'user-agent': agentUserAgent },
    });
  } catch (err) {
    toolError = err.message;
  }

  const tamperFlags = [];
  if (protocol === 'openai-responses') {
    tamperFlags.push(
      ...computeResponsesEchoDiff({
        sentInstructions: tinySystem,
        sentToolNames: [],
        echoInstructions: probeB.echoInstructions,
        echoTools: probeB.echoTools,
      })
    );
    if (probeC) {
      tamperFlags.push(
        ...computeResponsesEchoDiff({
          sentInstructions: tinySystem,
          sentToolNames: probeToolName ? [probeToolName] : [],
          echoInstructions: probeC.echoInstructions,
          echoTools: probeC.echoTools,
        })
      );
    }
  }
  const uniqueTamperFlags = Array.from(new Set(tamperFlags));

  const verdict = classifyInjectionProbe({
    protocol,
    bareInputTokens: probeA.usage.inputTokens,
    agentInputTokens: probeB.usage.inputTokens,
    toolInputTokens: probeC ? probeC.usage.inputTokens : null,
    tamperFlags: uniqueTamperFlags,
  });

  const upstreamChannel =
    probeA.upstreamChannel?.channel !== 'unknown'
      ? probeA.upstreamChannel
      : probeB.upstreamChannel || probeA.upstreamChannel || null;

  return {
    status: verdict.status,
    tier: verdict.tier,
    summary: verdict.summary,
    agentUserAgent,
    probeToolName,
    bareInputTokens: probeA.usage.inputTokens,
    agentInputTokens: probeB.usage.inputTokens,
    toolInputTokens: probeC ? probeC.usage.inputTokens : null,
    deltaAgent: verdict.deltaAgent,
    deltaTool: verdict.deltaTool,
    tamperFlags: uniqueTamperFlags,
    upstreamChannel,
    ...(toolError ? { toolProbeNote: `skipped (${toolError.slice(0, 120)})` } : {}),
  };
}

export async function runCacheCheck({ baseUrl, apiKey, protocol, model }) {
  const scenario = buildCodebasePrefixScenario(14);
  const maxTokens = isReasoningCapableModel(model) ? 800 : 160;
  const r1 = await callLlm({
    baseUrl,
    apiKey,
    protocol,
    model,
    system: scenario.prefix,
    userPrompt: scenario.questionRound1,
    stream: true,
    maxTokens,
    temperature: 0,
    enableAnthropicCacheControl: protocol === 'anthropic',
  });

  // Brief pause to let upstream cache settle
  await new Promise((r) => setTimeout(r, 1200));

  const r2 = await callLlm({
    baseUrl,
    apiKey,
    protocol,
    model,
    system: scenario.prefix,
    userPrompt: scenario.questionRound2,
    stream: true,
    maxTokens,
    temperature: 0,
    enableAnthropicCacheControl: protocol === 'anthropic',
  });

  const input2 = r2.usage.inputTokens || 0;
  const cached2 = r2.usage.cachedTokens || 0;
  const hitRate = input2 > 0 ? Math.round((cached2 / input2) * 1000) / 1000 : 0;
  const status = hitRate >= 0.6 ? 'pass' : hitRate > 0 ? 'warn' : 'fail';

  return {
    status,
    scenarioDomain: scenario.domain,
    round1: {
      ttftMs: r1.ttftMs,
      totalMs: r1.totalMs,
      inputTokens: r1.usage.inputTokens,
      cachedTokens: r1.usage.cachedTokens,
      cacheCreationTokens: r1.usage.cacheCreationTokens,
    },
    round2: {
      ttftMs: r2.ttftMs,
      totalMs: r2.totalMs,
      inputTokens: r2.usage.inputTokens,
      cachedTokens: r2.usage.cachedTokens,
    },
    cacheHitRate: hitRate,
    upstreamChannel: r2.upstreamChannel || r1.upstreamChannel || null,
  };
}

export async function runLogicCheck({ baseUrl, apiKey, protocol, model }) {
  const puzzle = buildDynamicPuzzle();
  const maxTokens = isReasoningCapableModel(model) ? 4096 : 1500;
  const res = await callLlm({
    baseUrl,
    apiKey,
    protocol,
    model,
    userPrompt: puzzle.prompt,
    stream: false,
    maxTokens,
  });
  const graded = gradeDynamicPuzzle(res.text, puzzle.expected);
  const hitTrap = graded.parsed === puzzle.trapAnswer;
  return {
    status: graded.passed ? 'pass' : 'fail',
    expected: puzzle.expected,
    trapAnswer: puzzle.trapAnswer,
    parsed: graded.parsed,
    hitTrap,
    totalMs: res.totalMs,
    upstreamChannel: res.upstreamChannel || null,
  };
}

export async function runStreamAndTamperCheck({ baseUrl, apiKey, protocol, model }) {
  const sentinelInstruction = 'You are a concise coding assistant. Reply strictly in plain text without markdown.';
  const maxTokens = isReasoningCapableModel(model) ? 2048 : 420;
  const res = await callLlm({
    baseUrl,
    apiKey,
    protocol,
    model,
    system: sentinelInstruction,
    userPrompt: 'Write a clear 140-word explanation of how HTTP/2 multiplexing prevents head-of-line blocking at the application layer.',
    stream: true,
    maxTokens,
    temperature: 0.2,
  });

  const billing = evaluateOutputBilling({
    text: res.text,
    thinkingText: res.thinkingText,
    reportedOutputTokens: res.usage.outputTokens,
    reasoningTokens: res.usage.reasoningTokens,
    thinkingChars: res.thinkingChars,
    thinkingSigPresent: res.thinkingSigPresent,
    redactedThinking: res.redactedThinking,
  });

  const tamperFlags =
    protocol === 'openai-responses'
      ? computeResponsesEchoDiff({
          sentInstructions: sentinelInstruction,
          sentToolNames: [],
          echoInstructions: res.echoInstructions,
          echoTools: res.echoTools,
        })
      : [];

  const decodeSec = Math.max(0.05, (res.decodeMs || res.totalMs) / 1000);
  const approxTokens = billing.reportedOutputTokens ?? Math.round(res.text.length / 4);
  const tps = Math.round((approxTokens / decodeSec) * 10) / 10;

  const warnings = [];
  if (res.fakeStreamSuspect) warnings.push('fake_stream_suspect');
  if (billing.billingInflationSuspect) {
    warnings.push(
      `output_token_inflation_suspect (${billing.effectiveInflationRatio ?? billing.inflationRatio}x vs upper bound)`
    );
  }
  if (tamperFlags.length > 0) warnings.push(...tamperFlags);

  return {
    status: warnings.length === 0 ? 'pass' : tamperFlags.length > 0 || billing.billingInflationSuspect ? 'fail' : 'warn',
    ttftMs: res.ttftMs,
    totalMs: res.totalMs,
    chunkCount: res.chunkCount,
    tps,
    responseModel: res.responseModel,
    responseId: res.responseId,
    reportedOutputTokens: billing.reportedOutputTokens,
    reasoningTokens: billing.reasoningTokens,
    thinkingChars: billing.thinkingChars,
    thinkingSigPresent: billing.thinkingSigPresent,
    conservativeUpperBoundTokens: billing.conservativeUpperBoundTokens,
    inflationRatio: billing.inflationRatio,
    effectiveInflationRatio: billing.effectiveInflationRatio,
    thinkingExempt: billing.thinkingExempt,
    thinkingExemptReason: billing.thinkingExemptReason,
    billingInflationSuspect: billing.billingInflationSuspect,
    fakeStreamSuspect: res.fakeStreamSuspect,
    tamperFlags,
    warnings,
    upstreamChannel: res.upstreamChannel || null,
    responseHeaders: res.responseHeaders || {},
    ...(res.thinkingSignature && res.thinkingText
      ? {
          _signatureTrace: {
            system: sentinelInstruction,
            userPrompt:
              'Write a clear 140-word explanation of how HTTP/2 multiplexing prevents head-of-line blocking at the application layer.',
            thinkingText: res.thinkingText,
            thinkingSignature: res.thinkingSignature,
            visibleText: res.text,
          },
        }
      : {}),
  };
}

/**
 * Flip a single interior character of an Anthropic thinking signature to verify
 * whether the upstream endpoint performs real cryptographic signature validation.
 */
export function mutateThinkingSignature(signature) {
  const sig = String(signature || '');
  if (sig.length < 4) return sig ? `${sig}X` : 'X';
  const idx = Math.floor(sig.length / 2);
  const origChar = sig[idx];
  const flipped = origChar === 'A' ? 'B' : 'A';
  return `${sig.slice(0, idx)}${flipped}${sig.slice(idx + 1)}`;
}

/**
 * Cryptographic Anthropic Thinking signature roundtrip check:
 * - Reuses Turn-1 thinkingText + thinkingSignature
 * - Probe 1: Sends intact thinking block + signature with short "Reply OK." (maxTokens=16)
 * - Probe 2: Sends 1-char mutated signature with short "Reply OK." (maxTokens=16)
 *
 * Verdicts:
 * - `verified` (pass): intact accepted (200) AND tampered rejected (400/422)
 * - `tampered_accepted` (fail): tampered signature accepted (200) -> high-risk forged/stripped signature
 * - `intact_rejected` (warn): intact signature rejected (400/422) -> possible routing mismatch / block corruption
 * - `skipped` (info): missing signature or non-Anthropic protocol -> never penalized
 * - `error` (error): non-signature transport/auth/rate-limit error
 */
export async function verifyAnthropicSignatureRoundtrip({
  baseUrl,
  apiKey,
  model,
  system = '',
  originalUserPrompt = 'What is 17 * 23? Reply with the integer only.',
  thinkingText = '',
  thinkingSignature = '',
  visibleText = '',
}) {
  if (!thinkingText || !thinkingSignature || String(thinkingSignature).length < 16) {
    return {
      status: 'info',
      verdict: 'skipped',
      reason: 'no_thinking_signature_present',
      summary: 'No Anthropic thinking signature present; skipped without penalty.',
    };
  }

  const makeFollowUpMessages = (sig) => [
    { role: 'user', content: originalUserPrompt },
    {
      role: 'assistant',
      content: [
        { type: 'thinking', thinking: thinkingText, signature: sig },
        { type: 'text', text: visibleText || 'Done.' },
      ],
    },
    { role: 'user', content: 'Reply OK.' },
  ];

  // Probe 1: Intact signature must be accepted
  let intactRes = null;
  try {
    intactRes = await callLlm({
      baseUrl,
      apiKey,
      protocol: 'anthropic',
      model,
      system,
      messages: makeFollowUpMessages(thinkingSignature),
      stream: false,
      maxTokens: 16,
      disableCompatRetry: true,
    });
  } catch (err) {
    if (err?.httpStatus === 400 || err?.httpStatus === 422) {
      return {
        status: 'warn',
        verdict: 'intact_rejected',
        intactHttpStatus: err.httpStatus,
        summary: 'Intact Turn-1 thinking signature was rejected on follow-up (possible relay routing drift or corrupted thinking block).',
        detail: err.message,
      };
    }
    return {
      status: 'error',
      verdict: 'error',
      errorKind: err?.errorKind || 'request_error',
      httpStatus: err?.httpStatus ?? null,
      error: err?.message || String(err),
      ...(err?.hint ? { hint: err.hint } : {}),
    };
  }

  // Probe 2: 1-char tampered signature must be rejected by real Anthropic verification
  const tamperedSig = mutateThinkingSignature(thinkingSignature);
  try {
    await callLlm({
      baseUrl,
      apiKey,
      protocol: 'anthropic',
      model,
      system,
      messages: makeFollowUpMessages(tamperedSig),
      stream: false,
      maxTokens: 16,
      disableCompatRetry: true,
    });
    return {
      status: 'fail',
      verdict: 'tampered_accepted',
      intactHttpStatus: 200,
      tamperedHttpStatus: 200,
      summary: 'HIGH RISK: 1-character tampered thinking signature was accepted (HTTP 200) — upstream ignores or forges Anthropic thinking signatures.',
      upstreamChannel: intactRes.upstreamChannel || null,
    };
  } catch (err) {
    if (err?.httpStatus === 400 || err?.httpStatus === 422) {
      return {
        status: 'pass',
        verdict: 'verified',
        intactHttpStatus: 200,
        tamperedHttpStatus: err.httpStatus,
        summary: 'Verified: intact thinking signature accepted (200) and 1-char tampered signature rejected.',
        upstreamChannel: intactRes.upstreamChannel || null,
      };
    }
    return {
      status: 'error',
      verdict: 'error',
      errorKind: err?.errorKind || 'request_error',
      httpStatus: err?.httpStatus ?? null,
      error: err?.message || String(err),
      ...(err?.hint ? { hint: err.hint } : {}),
    };
  }
}

export async function runSignatureRoundtripCheck({
  baseUrl,
  apiKey,
  protocol,
  model,
  seedTrace = null,
}) {
  if (protocol !== 'anthropic') {
    return {
      status: 'info',
      verdict: 'skipped',
      reason: 'non_anthropic_protocol',
      summary: 'Anthropic thinking signature roundtrip applies to Anthropic protocol only; skipped.',
    };
  }

  if (seedTrace?.thinkingText && seedTrace?.thinkingSignature && seedTrace.thinkingSignature.length >= 16) {
    return verifyAnthropicSignatureRoundtrip({
      baseUrl,
      apiKey,
      model,
      system: seedTrace.system || '',
      originalUserPrompt: seedTrace.userPrompt,
      thinkingText: seedTrace.thinkingText,
      thinkingSignature: seedTrace.thinkingSignature,
      visibleText: seedTrace.visibleText,
    });
  }

  // Acquire Turn-1 thinking + signature with a minimal extended-thinking prompt
  const turn1Prompt = 'Compute 17 * 23 step by step, then reply with only the integer result.';
  let turn1;
  try {
    turn1 = await callLlm({
      baseUrl,
      apiKey,
      protocol: 'anthropic',
      model,
      userPrompt: turn1Prompt,
      thinking: { type: 'enabled', budget_tokens: 1024 },
      stream: false,
      maxTokens: 1536,
      disableCompatRetry: true,
    });
  } catch (err) {
    if (err?.httpStatus === 400 || err?.httpStatus === 422) {
      return {
        status: 'info',
        verdict: 'skipped',
        reason: 'thinking_not_supported',
        summary: 'Model/endpoint rejected extended thinking parameter; skipped without penalty.',
      };
    }
    return {
      status: 'error',
      verdict: 'error',
      errorKind: err?.errorKind || 'request_error',
      httpStatus: err?.httpStatus ?? null,
      error: err?.message || String(err),
      ...(err?.hint ? { hint: err.hint } : {}),
    };
  }

  if (!turn1.thinkingText || !turn1.thinkingSignature || turn1.thinkingSignature.length < 16) {
    return {
      status: 'info',
      verdict: 'skipped',
      reason: 'no_thinking_signature_present',
      summary: 'Upstream returned no thinking signature on Turn 1; skipped without penalty.',
      upstreamChannel: turn1.upstreamChannel || null,
    };
  }

  return verifyAnthropicSignatureRoundtrip({
    baseUrl,
    apiKey,
    model,
    originalUserPrompt: turn1Prompt,
    thinkingText: turn1.thinkingText,
    thinkingSignature: turn1.thinkingSignature,
    visibleText: turn1.text,
  });
}

// ============================================================================
// Zero-dependency 4-color rotating 64x64 solid PNG multimodal probe (zlib)
// ============================================================================

export const MULTIMODAL_COLORS = [
  { name: 'red', rgb: [220, 38, 38], aliases: ['red', 'crimson', 'scarlet', '红', '红色'] },
  { name: 'blue', rgb: [37, 99, 235], aliases: ['blue', 'azure', 'cobalt', '蓝', '蓝色'] },
  { name: 'green', rgb: [22, 163, 74], aliases: ['green', 'emerald', '绿', '绿色'] },
  { name: 'yellow', rgb: [234, 179, 8], aliases: ['yellow', 'gold', 'amber', '黄', '黄色'] },
];

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

/**
 * Dynamically generate a valid RFC-2083 24-bit RGB PNG image filled with a solid color
 * using Node's built-in `zlib.deflateSync` (zero external dependencies).
 */
export function generateSolidColorPngBuffer(rgb, width = 64, height = 64) {
  const [r, g, b] = rgb;
  const w = Math.max(1, Math.trunc(width));
  const h = Math.max(1, Math.trunc(height));

  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth: 8
  ihdr[9] = 2; // color type: Truecolor RGB
  ihdr[10] = 0; // compression: deflate
  ihdr[11] = 0; // filter: adaptive
  ihdr[12] = 0; // interlace: none

  const rowStride = 1 + w * 3;
  const raw = Buffer.alloc(rowStride * h);
  for (let y = 0; y < h; y += 1) {
    const rowStart = y * rowStride;
    raw[rowStart] = 0; // filter type 0 (None)
    for (let x = 0; x < w; x += 1) {
      const px = rowStart + 1 + x * 3;
      raw[px] = r & 0xff;
      raw[px + 1] = g & 0xff;
      raw[px + 2] = b & 0xff;
    }
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', compressed),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

export function generateSolidColorPngBase64(rgb, width = 64, height = 64) {
  return generateSolidColorPngBuffer(rgb, width, height).toString('base64');
}

export function buildMultimodalColorProbe(seed) {
  const idx =
    seed !== undefined
      ? Math.abs(Math.trunc(Number(seed))) % MULTIMODAL_COLORS.length
      : crypto.randomInt(0, MULTIMODAL_COLORS.length);
  const spec = MULTIMODAL_COLORS[idx];
  const pngBuffer = generateSolidColorPngBuffer(spec.rgb, 64, 64);
  return {
    expectedColor: spec.name,
    rgb: spec.rgb,
    width: 64,
    height: 64,
    pngBytes: pngBuffer.length,
    pngBase64: pngBuffer.toString('base64'),
    prompt:
      'Look at the attached solid-color image and identify its dominant primary color as exactly one of: red, blue, green, or yellow. ' +
      'End your response with a single line: COLOR: <red|blue|green|yellow>',
  };
}

export function gradeColorReply(replyText, expectedColor) {
  const text = String(replyText || '').trim();
  const lower = text.toLowerCase();
  const canonicalFromToken = (tok) => {
    const t = String(tok || '').toLowerCase();
    for (const c of MULTIMODAL_COLORS) {
      if (c.aliases.some((a) => a === t)) return c.name;
    }
    return null;
  };

  const explicit = text.match(
    /COLOR\s*[:=：]\s*[*_`"'[<（(\s]*(red|blue|green|yellow|crimson|scarlet|azure|cobalt|emerald|gold|amber|红色?|蓝色?|绿色?|黄色?)/i
  );
  if (explicit) {
    const parsed = canonicalFromToken(explicit[1]);
    return {
      passed: parsed === expectedColor,
      detectedColor: parsed,
      detectedColors: parsed ? [parsed] : [],
      expectedColor,
      wrongColorDetected: Boolean(parsed && parsed !== expectedColor),
    };
  }

  const detectedColors = [];
  for (const c of MULTIMODAL_COLORS) {
    const hit = c.aliases.some((alias) => {
      if (/^[a-z]+$/.test(alias)) {
        return new RegExp(`\\b${alias}\\b`, 'i').test(lower);
      }
      return text.includes(alias);
    });
    if (hit) detectedColors.push(c.name);
  }

  const passed = detectedColors.length === 1 && detectedColors[0] === expectedColor;
  const detectedColor = detectedColors.length === 1 ? detectedColors[0] : detectedColors[0] || null;
  return {
    passed,
    detectedColor,
    detectedColors,
    expectedColor,
    wrongColorDetected: detectedColors.some((c) => c !== expectedColor),
  };
}

export async function runMultimodalCheck({ baseUrl, apiKey, protocol, model, seed }) {
  const probe = buildMultimodalColorProbe(seed);
  const maxTokens = isReasoningCapableModel(model) ? 512 : 64;
  let res;
  try {
    res = await callLlm({
      baseUrl,
      apiKey,
      protocol,
      model,
      userPrompt: probe.prompt,
      imageBase64: probe.pngBase64,
      imageMediaType: 'image/png',
      stream: false,
      maxTokens,
      temperature: 0,
    });
  } catch (err) {
    if (
      (err?.httpStatus === 400 || err?.httpStatus === 422) &&
      /image|vision|multimodal|content.*must be.*string|not support/i.test(String(err.message || ''))
    ) {
      return {
        status: 'warn',
        reason: 'vision_unsupported',
        expectedColor: probe.expectedColor,
        detectedColor: null,
        passed: false,
        pngBytes: probe.pngBytes,
        summary: 'Upstream/model rejected multimodal image input (vision unsupported or stripped).',
        detail: err.message,
      };
    }
    throw err;
  }

  const graded = gradeColorReply(res.text, probe.expectedColor);
  return {
    status: graded.passed ? 'pass' : 'fail',
    expectedColor: probe.expectedColor,
    detectedColor: graded.detectedColor,
    detectedColors: graded.detectedColors,
    passed: graded.passed,
    wrongColorDetected: graded.wrongColorDetected,
    pngDimensions: `${probe.width}x${probe.height}`,
    pngBytes: probe.pngBytes,
    totalMs: res.totalMs,
    upstreamChannel: res.upstreamChannel || null,
  };
}
