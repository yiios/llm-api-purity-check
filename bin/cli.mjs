#!/usr/bin/env node
import { callLlm, inferProtocol } from '../src/client.mjs';
import {
  attributeFingerprint,
  generateFingerprintChallenges,
  loadFingerprintBank,
} from '../src/fingerprint.mjs';
import {
  runCacheCheck,
  runInjectionProbe,
  runLogicCheck,
  runStreamAndTamperCheck,
} from '../src/checks.mjs';
import { buildContextualFooter } from '../src/links.mjs';

const HELP = `
llm-api-purity-check — Audit third-party LLM API proxies for hidden prompt injection,
model substitution, downgrade, fake Prompt Caching, instruction/tools tampering & token inflation.

Online zero-install web verifier (31-model bank + SVG visual comparison + live 370+ provider benchmark):
  https://www.aiapipk.com/detect/  |  https://www.aiapipk.com/

Usage:
  npx llm-api-purity-check --base-url <url> --api-key <key> --model <model> [options]

Options:
  --base-url <url>       API base URL (e.g. https://api.example.com or https://api.example.com/v1)
  --api-key <key>        API key (or set env LLM_API_KEY / OPENAI_API_KEY / ANTHROPIC_API_KEY)
  --model <name>         Claimed model name (e.g. claude-sonnet-4-5, gpt-5, deepseek-chat)
  --protocol <type>      openai-chat | openai-responses | anthropic (auto-inferred if omitted)
  --checks <list>        Comma-separated: inject,stream,cache,logic,fingerprint (default: all)
  --rounds <n>           Number of 1-355 fingerprint sampling rounds (default: 3, range: 1-5)
  --json                 Emit machine-readable JSON report to stdout
  --list-models          List reference models bundled in the 1-355 fingerprint bank
  -h, --help             Show this help message

Examples:
  node bin/cli.mjs --base-url https://api.example.com --api-key sk-xxx --model claude-sonnet-4-5
  node bin/cli.mjs --base-url https://api.example.com --api-key sk-xxx --model claude-sonnet-4-5 --checks inject
  node bin/cli.mjs --base-url https://api.example.com --api-key sk-xxx --model gpt-5 --protocol openai-responses --checks inject,cache,stream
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
    json: false,
    listModels: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '--json') opts.json = true;
    else if (a === '--list-models') opts.listModels = true;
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

async function runFingerprintCheck({ baseUrl, apiKey, protocol, model, rounds, log }) {
  const challenges = generateFingerprintChallenges(rounds);
  const outputs = [];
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
      maxTokens: 1600,
    });
    outputs.push({ text: res.text, expectedCount: ch.expectedCount });
  }
  const attr = attributeFingerprint(outputs, model);
  const status =
    attr.claimedMatchStatus === 'matched'
      ? 'pass'
      : attr.claimedMatchStatus === 'mismatch' || attr.claimedMatchStatus === 'family_mismatch'
      ? 'fail'
      : 'warn';
  return { status, ...attr };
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
    console.log('\nFull 31-model live bank + SVG downgrade comparison: https://www.aiapipk.com/detect/');
    process.exit(0);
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

  const log = opts.json ? () => {} : (msg) => console.log(msg);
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
      report.results.inject = { status: 'error', error: err.message };
    }
  }

  if (enabled.has('stream')) {
    log('2) Running streaming cadence, metadata & tamper check...');
    try {
      report.results.stream = await runStreamAndTamperCheck({
        baseUrl: opts.baseUrl,
        apiKey: opts.apiKey,
        protocol,
        model: opts.model,
      });
    } catch (err) {
      report.results.stream = { status: 'error', error: err.message };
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
      report.results.cache = { status: 'error', error: err.message };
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
      report.results.logic = { status: 'error', error: err.message };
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
      report.results.fingerprint = { status: 'error', error: err.message };
    }
  }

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

  console.log('\n==================== AUDIT SUMMARY ====================');
  if (report.results.inject) {
    const j = report.results.inject;
    if (j.status === 'error') console.log(`[ERROR] Inject Probe  : ${j.error}`);
    else {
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
    if (s.status === 'error') console.log(`[ERROR] Stream/Tamper : ${s.error}`);
    else {
      console.log(
        `[${s.status.toUpperCase()}] Stream/Tamper : TTFT=${s.ttftMs}ms | TPS=${s.tps} | chunks=${s.chunkCount} | fakeStream=${s.fakeStreamSuspect} | respModel=${s.responseModel || '-'}`
      );
      if (s.warnings?.length) console.log(`         Warnings      : ${s.warnings.join(', ')}`);
    }
  }
  if (report.results.cache) {
    const c = report.results.cache;
    if (c.status === 'error') console.log(`[ERROR] Prompt Cache  : ${c.error}`);
    else {
      console.log(
        `[${c.status.toUpperCase()}] Prompt Cache  : hitRate=${Math.round(c.cacheHitRate * 100)}% (R2 cached=${c.round2.cachedTokens}/${c.round2.inputTokens}) | TTFT R1=${c.round1.ttftMs}ms -> R2=${c.round2.ttftMs}ms`
      );
    }
  }
  if (report.results.logic) {
    const l = report.results.logic;
    if (l.status === 'error') console.log(`[ERROR] Logic Puzzle  : ${l.error}`);
    else {
      console.log(
        `[${l.status.toUpperCase()}] Logic Puzzle  : parsed=${l.parsed} | expected=${l.expected} | trap=${l.trapAnswer}${l.hitTrap ? ' (HIT SKIP-STEP TRAP!)' : ''}`
      );
    }
  }
  if (report.results.fingerprint) {
    const f = report.results.fingerprint;
    if (f.status === 'error') console.log(`[ERROR] Fingerprint   : ${f.error}`);
    else {
      const top3 = (f.topCandidates || [])
        .slice(0, 3)
        .map((x) => `${x.modelId} (${Math.round(x.probability * 100)}%)`)
        .join(', ');
      console.log(
        `[${f.status.toUpperCase()}] Fingerprint   : status=${f.claimedMatchStatus} | top=${f.prediction || '-'} (${Math.round((f.probability || 0) * 100)}%) | family=${f.familyPrediction || '-'}`
      );
      if (top3) console.log(`         Top 3         : ${top3}`);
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
