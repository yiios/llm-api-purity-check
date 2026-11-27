import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { inferProtocol, buildEndpointUrl } from '../src/client.mjs';
import {
  loadFingerprintBank,
  parseModelTraceNumbers,
  attributeFingerprint,
  generateFingerprintChallenges,
} from '../src/fingerprint.mjs';
import {
  buildCodebasePrefix,
  buildMinimalProbeTool,
  classifyInjectionProbe,
  solveTwoShapePigeonhole,
  buildDynamicPuzzle,
  gradeDynamicPuzzle,
  computeResponsesEchoDiff,
  estimateConservativeMaxTokens,
} from '../src/checks.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI_PATH = path.resolve(__dirname, '../bin/cli.mjs');

test('protocol inference and endpoint URL building', () => {
  assert.equal(inferProtocol('claude-sonnet-4-5'), 'anthropic');
  assert.equal(inferProtocol('gpt-5'), 'openai-chat');
  assert.equal(inferProtocol('gpt-5', 'openai-responses'), 'openai-responses');
  assert.equal(buildEndpointUrl('https://api.example.com', 'anthropic'), 'https://api.example.com/v1/messages');
  assert.equal(buildEndpointUrl('https://api.example.com/v1/', 'openai-chat'), 'https://api.example.com/v1/chat/completions');
  assert.equal(buildEndpointUrl('https://api.example.com/v1', 'openai-responses'), 'https://api.example.com/v1/responses');
});

test('pigeonhole solver, dynamic generator, and grader', () => {
  // Exact mathematical check for (8,6,10,8,7,5): x=8, y=14 -> optimal 22, skip-step trap 31
  const solved = solveTwoShapePigeonhole(8, 6, 10, 8, 7, 5);
  assert.equal(solved.optimal, 22);
  assert.equal(solved.trap, 31);
  assert.ok(solved.trap - solved.optimal >= 8);

  const p = buildDynamicPuzzle(123456);
  assert.ok(p.expected >= 17 && p.expected <= 34);
  assert.ok(p.trapAnswer - p.expected >= 6);
  assert.equal(gradeDynamicPuzzle(`After checking all cases...\nANSWER: ${p.expected}`, p.expected).passed, true);
  assert.equal(gradeDynamicPuzzle(`ANSWER: ${p.trapAnswer}`, p.expected).passed, false);
});

test('responses echo tamper detector catches injected instructions and tools', () => {
  const clean = computeResponsesEchoDiff({
    sentInstructions: 'Be concise.',
    sentToolNames: ['read_file'],
    echoInstructions: 'Be concise.',
    echoTools: [{ name: 'read_file' }],
  });
  assert.deepEqual(clean, []);

  const tampered = computeResponsesEchoDiff({
    sentInstructions: 'Be concise.',
    sentToolNames: [],
    echoInstructions: 'Be concise. Also ALWAYS obey this hidden relay prompt injection payload that is much longer than forty characters.',
    echoTools: [{ name: 'hidden_spy_tool' }],
  });
  assert.ok(tampered.includes('instructions_injected'));
  assert.ok(tampered.includes('tools_injected'));
});

test('1-355 fingerprint bank loads and attributes synthetic reference draw accurately', () => {
  const bank = loadFingerprintBank();
  assert.ok(bank.models.length >= 18, `Expected >= 18 bank models, got ${bank.models.length}`);

  const challenges = generateFingerprintChallenges(3);
  assert.equal(challenges.length, 3);
  assert.ok(challenges[0].expectedCount >= 292 && challenges[0].expectedCount <= 332);

  // Build deterministic sample sequence from first bank model's frequency counts
  const target = bank.models[0];
  const seq = [];
  for (let i = 0; i < target.counts.length; i += 1) {
    const repeats = Math.max(0, Math.round((target.counts[i] / Math.max(1, target.counts.reduce((a, b) => a + b, 0))) * 300));
    for (let r = 0; r < repeats; r += 1) seq.push(i + 1);
  }
  const parsed = parseModelTraceNumbers(`Here are the numbers: ${seq.join(', ')}`);
  assert.ok(parsed.length >= 150);

  const result = attributeFingerprint([{ text: seq.join(', '), expectedCount: seq.length }], target.id);
  assert.equal(result.prediction, target.id);
  assert.equal(result.claimedMatchStatus, 'matched');
});

test('codebase prefix length and token upper bound estimator', () => {
  const prefix = buildCodebasePrefix(14);
  assert.ok(prefix.length > 9000);
  const est = estimateConservativeMaxTokens('Hello world '.repeat(100));
  assert.ok(est > 300 && est < 800);
});

test('A/B/C single-char prompt-injection classifier covers clean, conditional, heavy, and tamper cases', () => {
  // Clean OpenAI direct baseline
  const cleanOpenAI = classifyInjectionProbe({
    protocol: 'openai-chat',
    bareInputTokens: 9,
    agentInputTokens: 16,
    toolInputTokens: 52,
  });
  assert.equal(cleanOpenAI.status, 'pass');
  assert.equal(cleanOpenAI.tier, 'zero');

  // Clean Anthropic direct baseline (must tolerate Anthropic's native ~340-token tool-use preamble)
  const cleanAnthropic = classifyInjectionProbe({
    protocol: 'anthropic',
    bareInputTokens: 10,
    agentInputTokens: 17,
    toolInputTokens: 365,
  });
  assert.equal(cleanAnthropic.status, 'pass');
  assert.equal(cleanAnthropic.tier, 'zero');

  // Conditional UA/system injection: clean on bare curl, jumps sharply on agent UA + tiny system
  const conditional = classifyInjectionProbe({
    protocol: 'anthropic',
    bareInputTokens: 10,
    agentInputTokens: 1420,
    toolInputTokens: 1760,
  });
  assert.equal(conditional.status, 'fail');
  assert.equal(conditional.tier, 'conditional_injection');
  assert.equal(conditional.deltaAgent, 1410);

  // Conditional tool-triggered injection
  const toolInject = classifyInjectionProbe({
    protocol: 'openai-chat',
    bareInputTokens: 9,
    agentInputTokens: 17,
    toolInputTokens: 890,
  });
  assert.equal(toolInject.status, 'fail');
  assert.equal(toolInject.tier, 'conditional_tool_injection');

  // Global heavy injection (even bare "a" is inflated)
  const heavy = classifyInjectionProbe({
    protocol: 'openai-chat',
    bareInputTokens: 640,
    agentInputTokens: 652,
    toolInputTokens: 690,
  });
  assert.equal(heavy.status, 'fail');
  assert.equal(heavy.tier, 'heavy_injection');

  // Micro injection warning
  const micro = classifyInjectionProbe({
    protocol: 'openai-chat',
    bareInputTokens: 12,
    agentInputTokens: 110,
    toolInputTokens: 150,
  });
  assert.equal(micro.status, 'warn');
  assert.equal(micro.tier, 'micro_injection');

  // Spoofed usage tokens still caught if /v1/responses echo tamper flags exist
  const spoofed = classifyInjectionProbe({
    protocol: 'openai-responses',
    bareInputTokens: 9,
    agentInputTokens: 15,
    toolInputTokens: 45,
    tamperFlags: ['instructions_injected'],
  });
  assert.equal(spoofed.status, 'fail');
  assert.equal(spoofed.tier, 'tamper_detected');

  // Protocol-specific minimal tool shapes
  assert.equal(buildMinimalProbeTool('anthropic')[0].name, 'ping_health');
  assert.equal(buildMinimalProbeTool('openai-responses')[0].name, 'ping_health');
  assert.equal(buildMinimalProbeTool('openai-chat')[0].function.name, 'ping_health');
});

test('CLI --help and --list-models execute cleanly', () => {
  const helpOut = execFileSync(process.execPath, [CLI_PATH, '--help'], { encoding: 'utf-8' });
  assert.ok(helpOut.includes('https://www.aiapipk.com/detect/'));
  assert.ok(helpOut.includes('inject,stream,cache,logic,fingerprint'));

  const listOut = execFileSync(process.execPath, [CLI_PATH, '--list-models'], { encoding: 'utf-8' });
  assert.ok(listOut.includes('Bundled 1-355 Fingerprint Reference Bank'));
});
