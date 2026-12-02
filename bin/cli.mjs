#!/usr/bin/env node
import { callLlm, inferProtocol, isReasoningCapableModel } from '../src/client.mjs';
import {
  attributeFingerprint,
  generateFingerprintChallenges,
  loadFingerprintBank,
} from '../src/fingerprint.mjs';
import {
  runCacheCheck,
  runInjectionProbe,
  runLogicCheck,
  runMultimodalCheck,
  runSignatureRoundtripCheck,
  runStreamAndTamperCheck,
} from '../src/checks.mjs';
import { buildContextualFooter } from '../src/links.mjs';
import { formatMarkdownReport } from '../src/markdown.mjs';

const HELP = `
llm-api-purity-check — Audit third-party LLM API proxies for hidden prompt injection,
model substitution, downgrade, fake Prompt Caching, instruction/tools tampering & token inflation.

Online zero-install web verifier (38-model bank + SVG visual comparison + live 400+ provider benchmark):
  https://www.aiapipk.com/detect/  |  https://www.aiapipk.com/

Usage:
  npx llm-api-purity-check --base-url <url> --api-key <key> --model <model> [options]

Options:
  --base-url <url>       API base URL (e.g. https://api.example.com or https://api.example.com/v1)
  --api-key <key>        API key (or set env LLM_API_KEY / OPENAI_API_KEY / ANTHROPIC_API_KEY)
  --model <name>         Claimed model name (e.g. claude-sonnet-4-5, gpt-5, deepseek-chat)
  --protocol <type>      openai-chat | openai-responses | anthropic (auto-inferred if omitted)
  --checks <list>        Comma-separated: inject,stream,cache,logic,fingerprint,signature,multimodal (default: all)
  --rounds <n>           Number of 1-355 fingerprint sampling rounds (default: 3, range: 1-5)
  --verify-signature     Run optional Anthropic Thinking cryptographic signature roundtrip check
  --multimodal           Run optional 4-color rotating 64x64 solid PNG vision pass-through check
  --markdown             Emit a forum-ready Markdown report card (Linux.do / V2EX / NodeSeek / GitHub Issue)
  --json                 Emit machine-readable JSON report to stdout
  --list-models          List reference models bundled in the 1-355 fingerprint bank
  -h, --help             Show this help message

Examples:
  node bin/cli.mjs --base-url https://api.example.com --api-key sk-xxx --model claude-sonnet-4-5
  node bin/cli.mjs --base-url https://api.example.com --api-key sk-xxx --model claude-sonnet-4-5 --checks inject,stream --markdown
  node bin/cli.mjs --base-url https://api.example.com --api-key sk-xxx --model claude-opus-4-6 --checks inject,stream --verify-signature
  node bin/cli.mjs --base-url https://api.example.com --api-key sk-xxx --model gpt-5 --protocol openai-responses --checks inject,cache,stream --multimodal
  node bin/cli.mjs --list-models
`;

function parseArgs(argv) {
  const opts = {
    baseUrl: process.env.LLM_BASE_URL || '',
    apiKey: process.env.LLM_API_KEY || process.env.OPENAI_API_KEY || process.env.ANTHROPIC_API_KEY || '',
    model: process.env.LLM_MODEL || '',
    protocol: '',
    checks: 'all',
    rounds: 3,
    verifySignature: false,
    multimodal: false,
    markdown: false,
    json: false,
    listModels: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '--json') opts.json = true;
    else if (a === '--markdown') opts.markdown = true;
    else if (a === '--list-models') opts.listModels = true;
    else if (a === '--verify-signature') opts.verifySignature = true;
    else if (a === '--multimodal') opts.multimodal = true;
    else if (a === '--base-url') opts.baseUrl = argv[++i] || '';
    else if (a === '--api-key') opts.apiKey = argv[++i] || '';
    else if (a === '--model') opts.model = argv[++i] || '';
    else if (a === '--protocol') opts.protocol = argv[++i] || '';
    else if (a === '--checks') opts.checks = argv[++i] || 'all';
    else if (a === '--rounds') opts.rounds = Math.max(1, Math.min(5, Number(argv[++i]) || 3));
    else throw new Error(`Unknown option: ${a}`);
  }
  return opts;
}

function formatCheckError(err) {
  return {
    status: 'error',
    errorKind: err?.errorKind || 'request_error',
    httpStatus: err?.httpStatus ?? null,
    error: err?.message || String(err),
    ...(err?.hint ? { hint: err.hint } : {}),
    ...(err?.upstreamChannel ? { upstreamChannel: err.upstreamChannel } : {}),
  };
}

function pickBestUpstreamChannel(results) {
  let fallback = null;
  for (const r of Object.values(results || {})) {
    const ch = r?.upstreamChannel;
    if (!ch) continue;
    if (ch.channel && ch.channel !== 'unknown') return ch;
    if (!fallback) fallback = ch;
  }
  return fallback || { channel: 'unknown', label: 'Unknown / Generic Relay', confidence: 'none', signals: [] };
}

async function runFingerprintCheck({ baseUrl, apiKey, protocol, model, rounds, log }) {
  const challenges = generateFingerprintChallenges(rounds);
  const maxTokens = isReasoningCapableModel(model) ? 4096 : 1600;
  const outputs = [];
  let upstreamChannel = null;
  for (let i = 0; i < challenges.length; i += 1) {
    const ch = challenges[i];
    log(`  [fingerprint] round ${i + 1}/${challenges.length} (requesting ${ch.expectedCount} integers 1..355)...`);
    const res = await callLlm({
      baseUrl,
      apiKey,
      protocol,
      model,
      userPrompt: ch.prompt,
      stream: false,
      maxTokens,
    });
    if (!upstreamChannel || (upstreamChannel.channel === 'unknown' && res.upstreamChannel?.channel !== 'unknown')) {
      upstreamChannel = res.upstreamChannel || null;
    }
    outputs.push({ text: res.text, expectedCount: ch.expectedCount });
  }
  const attr = attributeFingerprint(outputs, model);
  const status =
    attr.claimedMatchStatus === 'matched'
      ? 'pass'
      : attr.claimedMatchStatus === 'mismatch' || attr.claimedMatchStatus === 'family_mismatch'
      ? 'fail'
      : 'warn';
  return { status, ...attr, upstreamChannel };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(HELP.trim());
    process.exit(0);
  }
  if (opts.listModels) {
    const bank = loadFingerprintBank();
    console.log(`Bundled 1-355 Fingerprint Reference Bank (${bank.models.length} models):`);
    for (const m of bank.models) {
      console.log(`  - ${m.id.padEnd(34)} [${m.family}] ${m.display_name || ''}`);
    }
    console.log(`\nFull ${bank.models.length}-model live bank + SVG downgrade comparison: https://www.aiapipk.com/detect/`);
    process.exit(0);
  }

  if (opts.json && opts.markdown) {
    console.error('Error: --json and --markdown cannot be used together.');
    process.exit(2);
  }

  if (!opts.baseUrl || !opts.apiKey || !opts.model) {
    console.error('Error: --base-url, --api-key (or env var), and --model are required.\n');
    console.log(HELP.trim());
    process.exit(2);
  }

  const protocol = inferProtocol(opts.model, opts.protocol);
  const enabled =
    opts.checks === 'all'
      ? new Set(['inject', 'stream', 'cache', 'logic', 'fingerprint'])
      : new Set(opts.checks.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));
  if (opts.verifySignature) enabled.add('signature');
  if (opts.multimodal) enabled.add('multimodal');

  const log = opts.json || opts.markdown ? () => {} : (msg) => console.log(msg);
  log(`\nAIAPIPK llm-api-purity-check`);
  log(`Target   : ${opts.baseUrl}`);
  log(`Model    : ${opts.model} (${protocol})`);
  log(`Checks   : ${Array.from(enabled).join(', ')}\n`);

  const report = {
    tool: 'llm-api-purity-check',
    onlineVerifier: 'https://www.aiapipk.com/detect/',
    benchmark: 'https://www.aiapipk.com/',
    target: opts.baseUrl,
    model: opts.model,
    protocol,
    timestamp: new Date().toISOString(),
    results: {},
  };

  let capturedSignatureTrace = null;

  if (enabled.has('inject')) {
    log('1) Running 10-second A/B/C single-char prompt-injection probe...');
    try {
      report.results.inject = await runInjectionProbe({
        baseUrl: opts.baseUrl,
        apiKey: opts.apiKey,
        protocol,
        model: opts.model,
      });
    } catch (err) {
      report.results.inject = formatCheckError(err);
    }
  }

  if (enabled.has('stream')) {
    log('2) Running streaming cadence, metadata & tamper check...');
    try {
      const streamRes = await runStreamAndTamperCheck({
        baseUrl: opts.baseUrl,
        apiKey: opts.apiKey,
        protocol,
        model: opts.model,
      });
      if (streamRes._signatureTrace) {
        capturedSignatureTrace = streamRes._signatureTrace;
        delete streamRes._signatureTrace;
      }
      report.results.stream = streamRes;
    } catch (err) {
      report.results.stream = formatCheckError(err);
    }
  }

  if (enabled.has('cache')) {
    log('3) Running two-round real Prompt Caching check (2.5K+ token prefix)...');
    try {
      report.results.cache = await runCacheCheck({
        baseUrl: opts.baseUrl,
        apiKey: opts.apiKey,
        protocol,
        model: opts.model,
      });
    } catch (err) {
      report.results.cache = formatCheckError(err);
    }
  }

  if (enabled.has('logic')) {
    log('4) Running randomized anti-downgrade pigeonhole reasoning puzzle...');
    try {
      report.results.logic = await runLogicCheck({
        baseUrl: opts.baseUrl,
        apiKey: opts.apiKey,
        protocol,
        model: opts.model,
      });
    } catch (err) {
      report.results.logic = formatCheckError(err);
    }
  }

  if (enabled.has('fingerprint')) {
    log(`5) Running ${opts.rounds}-round 1-355 numerical fingerprinting check...`);
    try {
      report.results.fingerprint = await runFingerprintCheck({
        baseUrl: opts.baseUrl,
        apiKey: opts.apiKey,
        protocol,
        model: opts.model,
        rounds: opts.rounds,
        log,
      });
    } catch (err) {
      report.results.fingerprint = formatCheckError(err);
    }
  }

  if (enabled.has('signature')) {
    log('6) Running Anthropic Thinking cryptographic signature roundtrip check...');
    try {
      report.results.signature = await runSignatureRoundtripCheck({
        baseUrl: opts.baseUrl,
        apiKey: opts.apiKey,
        protocol,
        model: opts.model,
        seedTrace: capturedSignatureTrace,
      });
    } catch (err) {
      report.results.signature = formatCheckError(err);
    }
  }

  if (enabled.has('multimodal')) {
    log('7) Running 4-color 64x64 solid PNG multimodal vision pass-through check...');
    try {
      report.results.multimodal = await runMultimodalCheck({
        baseUrl: opts.baseUrl,
        apiKey: opts.apiKey,
        protocol,
        model: opts.model,
      });
    } catch (err) {
      report.results.multimodal = formatCheckError(err);
    }
  }

  report.upstreamChannel = pickBestUpstreamChannel(report.results);
  const footerLinks = buildContextualFooter({
    baseUrl: opts.baseUrl,
    model: opts.model,
    results: report.results,
  });
  report.links = footerLinks;

  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  if (opts.markdown) {
    console.log(formatMarkdownReport(report));
    return;
  }

  console.log('\n==================== AUDIT SUMMARY ====================');
  if (report.upstreamChannel) {
    const sigStr =
      report.upstreamChannel.signals?.length > 0
        ? ` (${report.upstreamChannel.signals.slice(0, 3).join(', ')})`
        : '';
    console.log(`[INFO] Upstream Hint  : ${report.upstreamChannel.label}${sigStr}`);
  }
  if (report.results.inject) {
    const j = report.results.inject;
    if (j.status === 'error') {
      console.log(`[ERROR:${j.errorKind}] Inject Probe  : ${j.error}`);
      if (j.hint) console.log(`         Hint          : ${j.hint}`);
    } else {
      const deltaA = j.deltaAgent != null ? `${j.deltaAgent >= 0 ? '+' : ''}${j.deltaAgent}` : '-';
      const deltaT = j.deltaTool != null ? `${j.deltaTool >= 0 ? '+' : ''}${j.deltaTool}` : '-';
      console.log(
        `[${j.status.toUpperCase()}] Inject Probe  : tier=${j.tier} | bare=${j.bareInputTokens ?? '-'}tok -> agent=${j.agentInputTokens ?? '-'}tok (${deltaA}) -> tool=${j.toolInputTokens ?? '-'}tok (${deltaT})`
      );
      if (j.tamperFlags?.length) console.log(`         Tamper Flags  : ${j.tamperFlags.join(', ')}`);
      if (j.toolProbeNote) console.log(`         Tool Note     : ${j.toolProbeNote}`);
    }
  }
  if (report.results.stream) {
    const s = report.results.stream;
    if (s.status === 'error') {
      console.log(`[ERROR:${s.errorKind}] Stream/Tamper : ${s.error}`);
      if (s.hint) console.log(`         Hint          : ${s.hint}`);
    } else {
      const thinkNote = s.thinkingExempt ? ` | thinkingExempt=${s.thinkingExemptReason}` : '';
      console.log(
        `[${s.status.toUpperCase()}] Stream/Tamper : TTFT=${s.ttftMs}ms | TPS=${s.tps} | chunks=${s.chunkCount} | fakeStream=${s.fakeStreamSuspect} | respModel=${s.responseModel || '-'}${thinkNote}`
      );
      if (s.warnings?.length) console.log(`         Warnings      : ${s.warnings.join(', ')}`);
    }
  }
  if (report.results.cache) {
    const c = report.results.cache;
    if (c.status === 'error') {
      console.log(`[ERROR:${c.errorKind}] Prompt Cache  : ${c.error}`);
      if (c.hint) console.log(`         Hint          : ${c.hint}`);
    } else {
      console.log(
        `[${c.status.toUpperCase()}] Prompt Cache  : hitRate=${Math.round(c.cacheHitRate * 100)}% (R2 cached=${c.round2.cachedTokens}/${c.round2.inputTokens}) | TTFT R1=${c.round1.ttftMs}ms -> R2=${c.round2.ttftMs}ms`
      );
    }
  }
  if (report.results.logic) {
    const l = report.results.logic;
    if (l.status === 'error') {
      console.log(`[ERROR:${l.errorKind}] Logic Puzzle  : ${l.error}`);
      if (l.hint) console.log(`         Hint          : ${l.hint}`);
    } else {
      console.log(
        `[${l.status.toUpperCase()}] Logic Puzzle  : parsed=${l.parsed} | expected=${l.expected} | trap=${l.trapAnswer}${l.hitTrap ? ' (HIT SKIP-STEP TRAP!)' : ''}`
      );
    }
  }
  if (report.results.fingerprint) {
    const f = report.results.fingerprint;
    if (f.status === 'error') {
      console.log(`[ERROR:${f.errorKind}] Fingerprint   : ${f.error}`);
      if (f.hint) console.log(`         Hint          : ${f.hint}`);
    } else {
      const top3 = (f.topCandidates || [])
        .slice(0, 3)
        .map((x) => `${x.modelId} (${Math.round(x.probability * 100)}%)`)
        .join(', ');
      const siblingNote = f.siblingClusterMatched ? ' [sibling-cluster]' : '';
      console.log(
        `[${f.status.toUpperCase()}] Fingerprint   : status=${f.claimedMatchStatus}${siblingNote} | top=${f.prediction || '-'} (${Math.round((f.probability || 0) * 100)}%) | family=${f.familyPrediction || '-'} | bank=${f.bankModelCount}`
      );
      if (top3) console.log(`         Top 3         : ${top3}`);
      if (f.topRawH != null) {
        console.log(
          `         Fit Metrics   : rawH=${f.topRawH} | rawOB=${f.topRawOB} | js=${f.topJsSimilarity}${f.degenerateRejectedCount ? ` | degRejected=${f.degenerateRejectedCount}` : ''}`
        );
      }
      if (f.baselineProvenanceWarning) {
        console.log(`         Baseline Note : ${f.baselineProvenanceWarning}`);
      }
    }
  }
  if (report.results.signature) {
    const sig = report.results.signature;
    if (sig.status === 'error') {
      console.log(`[ERROR:${sig.errorKind}] Thinking Sig  : ${sig.error}`);
      if (sig.hint) console.log(`         Hint          : ${sig.hint}`);
    } else {
      console.log(`[${sig.status.toUpperCase()}] Thinking Sig  : verdict=${sig.verdict} | ${sig.summary}`);
    }
  }
  if (report.results.multimodal) {
    const mm = report.results.multimodal;
    if (mm.status === 'error') {
      console.log(`[ERROR:${mm.errorKind}] Multimodal    : ${mm.error}`);
      if (mm.hint) console.log(`         Hint          : ${mm.hint}`);
    } else {
      console.log(
        `[${mm.status.toUpperCase()}] Multimodal    : expected=${mm.expectedColor} | detected=${mm.detectedColor || '-'} | png=${mm.pngDimensions || '64x64'} (${mm.pngBytes ?? '-'}B)`
      );
    }
  }
  console.log('=======================================================');
  for (const item of footerLinks) {
    console.log(`${item.label.padEnd(23)}: ${item.url}`);
  }
  console.log('');
}

main().catch((err) => {
  console.error(`Fatal: ${err.message}`);
  process.exit(1);
});
