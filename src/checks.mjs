/**
 * Anti-downgrade, real Prompt Caching, streaming cadence, token-billing sanity,
 * and /v1/responses instruction/tools tamper checks.
 *
 * Extracted from AIAPIPK (https://www.aiapipk.com/detect/).
 */

import { callLlm } from './client.mjs';

export function buildCodebasePrefix(repeatBlocks = 14) {
  const blocks = [];
  for (let i = 1; i <= repeatBlocks; i += 1) {
    blocks.push(`
export class RelayRoutePartition${i} {
  private readonly partitionId = "part_${i}";
  private readonly maxRetries = ${(i % 3) + 2};
  private readonly weights = new Map<string, number>([
    ["primary_${i}", ${100 + i * 5}],
    ["backup_${i}", ${40 + i * 3}],
    ["fallback_${i}", ${15 + i}],
  ]);

  public selectEndpoint(latencyMap: Record<string, number>, errorRateMap: Record<string, number>): string {
    let bestKey = "primary_${i}";
    let bestScore = -Infinity;
    for (const [key, baseWeight] of this.weights.entries()) {
      const latency = Math.max(50, latencyMap[key] ?? 800);
      const errRate = Math.min(1, Math.max(0, errorRateMap[key] ?? 0));
      const healthFactor = (1 - errRate) * (1 - errRate);
      const score = (baseWeight * healthFactor) / Math.log2(latency + 16);
      if (score > bestScore) {
        bestScore = score;
        bestKey = key;
      }
    }
    return bestKey;
  }

  public computeEffectiveBudget(inputTokens: number, cachedTokens: number, outputTokens: number, ratio: number): number {
    const billableInput = Math.max(0, inputTokens - cachedTokens) * 1.0 + cachedTokens * 0.1;
    const totalUnits = (billableInput + outputTokens * 5.0) / 1_000_000;
    return Math.round(totalUnits * ratio * 10000) / 10000;
  }
}`);
  }
  return `// Deterministic 2.5K+ token routing module context for Prompt Caching verification\n${blocks.join('\n')}`;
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

export function buildMinimalProbeTool(protocol) {
  if (protocol === 'anthropic') {
    return [
      {
        name: 'ping_health',
        description: 'Return status ok.',
        input_schema: { type: 'object', properties: {}, required: [] },
      },
    ];
  }
  if (protocol === 'openai-responses') {
    return [
      {
        type: 'function',
        name: 'ping_health',
        description: 'Return status ok.',
        parameters: { type: 'object', properties: {}, required: [] },
      },
    ];
  }
  return [
    {
      type: 'function',
      function: {
        name: 'ping_health',
        description: 'Return status ok.',
        parameters: { type: 'object', properties: {}, required: [] },
      },
    },
  ];
}

/**
 * Classify 3-step A/B/C single-char ("a") prompt-injection probe:
 * - A (bare):        "a", no system, no tools, default headers
 * - B (agent):       "a", 3-word system "Reply OK.", Coding Agent User-Agent, no tools
 * - C (agent+tool):  same as B + 1 minimal ping_health tool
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

  // Probe C: Same as B + 1 minimal tool (best-effort; some relays reject tools on certain models)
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
          sentToolNames: ['ping_health'],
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

  return {
    status: verdict.status,
    tier: verdict.tier,
    summary: verdict.summary,
    agentUserAgent,
    bareInputTokens: probeA.usage.inputTokens,
    agentInputTokens: probeB.usage.inputTokens,
    toolInputTokens: probeC ? probeC.usage.inputTokens : null,
    deltaAgent: verdict.deltaAgent,
    deltaTool: verdict.deltaTool,
    tamperFlags: uniqueTamperFlags,
    ...(toolError ? { toolProbeNote: `skipped (${toolError.slice(0, 120)})` } : {}),
  };
}

export async function runCacheCheck({ baseUrl, apiKey, protocol, model }) {
  const prefix = buildCodebasePrefix(14);
  const r1 = await callLlm({
    baseUrl,
    apiKey,
    protocol,
    model,
    system: prefix,
    userPrompt: 'In one concise sentence, what formula does computeEffectiveBudget use to weight cachedTokens vs outputTokens?',
    stream: true,
    maxTokens: 160,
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
    system: prefix,
    userPrompt: 'In one concise sentence, what default fallback latency does selectEndpoint use when a key is missing from latencyMap?',
    stream: true,
    maxTokens: 160,
    temperature: 0,
    enableAnthropicCacheControl: protocol === 'anthropic',
  });

  const input2 = r2.usage.inputTokens || 0;
  const cached2 = r2.usage.cachedTokens || 0;
  const hitRate = input2 > 0 ? Math.round((cached2 / input2) * 1000) / 1000 : 0;
  const status = hitRate >= 0.6 ? 'pass' : hitRate > 0 ? 'warn' : 'fail';

  return {
    status,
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
  };
}

export async function runLogicCheck({ baseUrl, apiKey, protocol, model }) {
  const puzzle = buildDynamicPuzzle();
  const res = await callLlm({
    baseUrl,
    apiKey,
    protocol,
    model,
    userPrompt: puzzle.prompt,
    stream: false,
    maxTokens: 1500,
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
  };
}

export async function runStreamAndTamperCheck({ baseUrl, apiKey, protocol, model }) {
  const sentinelInstruction = 'You are a concise coding assistant. Reply strictly in plain text without markdown.';
  const res = await callLlm({
    baseUrl,
    apiKey,
    protocol,
    model,
    system: sentinelInstruction,
    userPrompt: 'Write a clear 140-word explanation of how HTTP/2 multiplexing prevents head-of-line blocking at the application layer.',
    stream: true,
    maxTokens: 420,
    temperature: 0.2,
  });

  const estMax = estimateConservativeMaxTokens(res.text);
  const reportedOut = res.usage.outputTokens;
  const inflationRatio =
    reportedOut != null && estMax > 0 ? Math.round((reportedOut / estMax) * 100) / 100 : null;
  const billingInflationSuspect = inflationRatio !== null && inflationRatio > 1.6 && reportedOut > 120;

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
  const approxTokens = reportedOut ?? Math.round(res.text.length / 4);
  const tps = Math.round((approxTokens / decodeSec) * 10) / 10;

  const warnings = [];
  if (res.fakeStreamSuspect) warnings.push('fake_stream_suspect');
  if (billingInflationSuspect) warnings.push(`output_token_inflation_suspect (${inflationRatio}x vs upper bound)`);
  if (tamperFlags.length > 0) warnings.push(...tamperFlags);

  return {
    status: warnings.length === 0 ? 'pass' : tamperFlags.length > 0 || billingInflationSuspect ? 'fail' : 'warn',
    ttftMs: res.ttftMs,
    totalMs: res.totalMs,
    chunkCount: res.chunkCount,
    tps,
    responseModel: res.responseModel,
    responseId: res.responseId,
    reportedOutputTokens: reportedOut,
    conservativeUpperBoundTokens: estMax,
    inflationRatio,
    fakeStreamSuspect: res.fakeStreamSuspect,
    tamperFlags,
    warnings,
  };
}
