import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  computeOverallVerdict,
  formatMarkdownReport,
  redactSecrets,
  sanitizeTargetDisplay,
} from '../src/markdown.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI_PATH = path.resolve(__dirname, '../bin/cli.mjs');

function runCliAsync(args, env = {}) {
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      [CLI_PATH, ...args],
      { encoding: 'utf-8', env: { ...process.env, ...env } },
      (err, stdout, stderr) => {
        if (err) {
          err.stdout = stdout;
          err.stderr = stderr;
          reject(err);
          return;
        }
        resolve({ stdout, stderr });
      }
    );
  });
}

test('sanitizeTargetDisplay and redactSecrets strip credentials, tokens, query params, and mask raw IPs', () => {
  assert.equal(
    sanitizeTargetDisplay('https://admin:superpass@api.qfgapi.com/v1?api_key=sk-secret999999'),
    'api.qfgapi.com'
  );
  assert.equal(sanitizeTargetDisplay('http://127.0.0.1:8080/v1'), 'localhost');
  assert.equal(sanitizeTargetDisplay('http://198.51.100.42:8443/v1'), '198.51.*.*');
  assert.equal(sanitizeTargetDisplay(''), 'unknown-endpoint');

  const fakeJwt = 'eyJhbGci' + 'OiJIUzI1NiJ9';
  const fakeKey = 'sk-' + 'liveSecretToken12345';
  const redacted = redactSecrets(
    `Auth failed for Bearer ${fakeJwt} and key ${fakeKey} at https://u:p@a.com/?key=abc123456`
  );
  assert.equal(redacted.includes(fakeJwt), false);
  assert.equal(redacted.includes(fakeKey), false);
  assert.equal(redacted.includes('u:p@'), false);
  assert.equal(redacted.includes('abc123456'), false);
  assert.ok(redacted.includes('[REDACTED_KEY]'));
});

test('formatMarkdownReport renders a clean forum-ready card for all-pass audit with canonical /site/ link', () => {
  const md = formatMarkdownReport({
    target: 'https://api.qfgapi.com/v1?token=sk-mustnotleak12345',
    model: 'claude-sonnet-4-5',
    protocol: 'anthropic',
    timestamp: '2026-12-02T12:36:00.000Z',
    upstreamChannel: { channel: 'anthropic_official', label: 'Anthropic Official', signals: ['anthropic-organization-id'] },
    results: {
      inject: { status: 'pass', tier: 'zero', bareInputTokens: 10, agentInputTokens: 17, deltaAgent: 7, toolInputTokens: 365, deltaTool: 355 },
      stream: { status: 'pass', ttftMs: 420, tps: 48.5, responseModel: 'claude-sonnet-4-5', fakeStreamSuspect: false, thinkingExempt: true },
      cache: { status: 'pass', cacheHitRate: 0.92, round1: { ttftMs: 1120 }, round2: { cachedTokens: 2480, inputTokens: 2700, ttftMs: 380 } },
      logic: { status: 'pass', parsed: 22, expected: 22, trapAnswer: 31, hitTrap: false },
      fingerprint: { status: 'pass', claimedMatchStatus: 'matched', prediction: 'claude-sonnet-4-5', probability: 0.94 },
      signature: { status: 'pass', verdict: 'verified', tamperedHttpStatus: 400 },
      multimodal: { status: 'pass', expectedColor: 'blue', detectedColor: 'blue' },
    },
  });

  assert.ok(md.startsWith('### 🔍 LLM API 纯净度实测报告 — `api.qfgapi.com`'));
  assert.ok(md.includes('✅ 通过（本机实测纯净'));
  assert.ok(md.includes('`claude-sonnet-4-5`（`anthropic`）'));
  assert.ok(md.includes('Anthropic Official'));
  assert.ok(md.includes('`2026-12-02 12:36 UTC`'));
  assert.ok(md.includes('| 提示词注入 (A/B/C) | ✅ 通过 |'));
  assert.ok(md.includes('思考模型豁免'));
  assert.ok(md.includes('命中率 `92%`'));
  assert.ok(md.includes('避开陷阱 `31`'));
  assert.ok(md.includes('`verified` · 篡改 HTTP 400'));
  assert.ok(md.includes('预期 `blue` · 实测 `blue`'));
  assert.ok(md.includes('[qfgapi.com 历史状态与价目档案](https://www.aiapipk.com/site/qfgapi.com/)'));
  assert.ok(md.includes('[AIAPIPK 在线零安装复测](https://www.aiapipk.com/detect/)'));
  assert.ok(md.includes('[400+ 中转站实时目录](https://www.aiapipk.com/directory/)'));
  assert.equal(md.includes('?q='), false);
  assert.equal(md.includes('from=cli'), false);
  assert.equal(md.includes('sk-mustnotleak12345'), false);
});

test('formatMarkdownReport highlights failures, escapes pipes, redacts secrets, and links verified family tag', () => {
  const verdict = computeOverallVerdict({
    inject: { status: 'fail', tier: 'conditional_injection' },
    cache: { status: 'warn', cacheHitRate: 0 },
  });
  assert.equal(verdict.level, 'fail');

  const md = formatMarkdownReport({
    target: 'https://api.badrelay.xyz/v1',
    model: 'claude-opus-4-6',
    protocol: 'anthropic',
    timestamp: '2026-12-02T12:40:00.000Z',
    upstreamChannel: { channel: 'unknown', label: 'Unknown / Generic Relay', signals: [] },
    results: {
      inject: {
        status: 'fail',
        tier: 'conditional_injection',
        bareInputTokens: 10,
        agentInputTokens: 1420,
        deltaAgent: 1410,
        toolInputTokens: 1760,
        deltaTool: 1750,
        tamperFlags: ['instructions_injected'],
      },
      cache: { status: 'warn', cacheHitRate: 0, round1: { ttftMs: 900 }, round2: { cachedTokens: 0, inputTokens: 2700, ttftMs: 910 } },
      fingerprint: {
        status: 'fail',
        claimedMatchStatus: 'family_mismatch',
        prediction: 'deepseek-chat',
        probability: 0.91,
        topCandidates: [
          { modelId: 'deepseek-chat', probability: 0.91 },
          { modelId: 'qwen3-max', probability: 0.06 },
        ],
      },
      signature: { status: 'info', verdict: 'skipped', summary: 'No signature returned' },
      multimodal: { status: 'error', errorKind: 'auth_error', httpStatus: 401, error: 'bad | key\nsk-leakedsecret123456' },
    },
  });

  assert.ok(md.includes('❌ 检出异常风险'));
  assert.ok(md.includes('❌ 0% 掉缓存'));
  assert.ok(md.includes('`family_mismatch`'));
  assert.ok(md.includes('ℹ️ 跳过'));
  assert.ok(md.includes('⛔ 错误 (auth_error)'));
  assert.ok(md.includes('bad \\| key [REDACTED_KEY]'));
  assert.equal(md.includes('sk-leakedsecret123456'), false);
  assert.ok(md.includes('[badrelay.xyz 历史状态与价目档案](https://www.aiapipk.com/site/badrelay.xyz/)'));
  assert.ok(md.includes('[已验真 Claude 中转站参考](https://www.aiapipk.com/tag/claude/)'));
});

test('formatMarkdownReport omits /site/ link for localhost and handles all-error verdict', () => {
  const md = formatMarkdownReport({
    target: 'http://127.0.0.1:8787/v1',
    model: 'gpt-5',
    protocol: 'openai-chat',
    timestamp: '2026-12-02T12:45:00.000Z',
    results: {
      inject: { status: 'error', errorKind: 'auth_error', httpStatus: 401, error: 'Unauthorized' },
    },
  });

  assert.ok(md.includes('— `localhost`'));
  assert.ok(md.includes('⛔ 前置连通/鉴权异常'));
  assert.equal(md.includes('/site/'), false);
  assert.ok(md.includes('https://www.aiapipk.com/directory/'));
  assert.ok(md.includes('https://www.aiapipk.com/detect/'));
});

test('CLI --markdown emits clean copy-pasteable Markdown end-to-end and rejects --json + --markdown', async () => {
  // Reject mutually exclusive flags
  assert.throws(
    () =>
      execFileSync(
        process.execPath,
        [CLI_PATH, '--base-url', 'https://api.example.com', '--api-key', 'sk-test', '--model', 'gpt-5', '--json', '--markdown'],
        { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] }
      ),
    (err) => err.status === 2 && String(err.stderr).includes('--json and --markdown cannot be used together')
  );

  // Spin up local mock OpenAI Chat endpoint to verify real CLI binary output with --markdown
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => {
      raw += c;
    });
    req.on('end', () => {
      const body = JSON.parse(raw || '{}');
      const hasTools = Array.isArray(body.tools) && body.tools.length > 0;
      const hasSystem = Array.isArray(body.messages) && body.messages.some((m) => m.role === 'system');
      const promptTokens = hasTools ? 48 : hasSystem ? 15 : 9;
      res.writeHead(200, { 'content-type': 'application/json', 'new-api-request-id': 'na-mock-1' });
      res.end(
        JSON.stringify({
          id: 'chatcmpl-mock',
          model: body.model || 'gpt-4o',
          choices: [{ message: { role: 'assistant', content: 'ok' } }],
          usage: { prompt_tokens: promptTokens, completion_tokens: 1 },
        })
      );
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const ephemeralKey = ['sk', 'ephemeral', 'secret', '999999'].join('-');
    const { stdout } = await runCliAsync(
      ['--base-url', `http://127.0.0.1:${port}`, '--model', 'gpt-4o', '--checks', 'inject', '--markdown'],
      { LLM_API_KEY: ephemeralKey }
    );
    assert.ok(stdout.trim().startsWith('### 🔍 LLM API 纯净度实测报告 — `localhost`'));
    assert.ok(stdout.includes('✅ 通过（本机实测纯净'));
    assert.ok(stdout.includes('| 提示词注入 (A/B/C) | ✅ 通过 | `zero`'));
    assert.ok(stdout.includes('New-API'));
    assert.ok(stdout.includes('https://www.aiapipk.com/detect/'));
    assert.ok(stdout.includes('https://www.aiapipk.com/directory/'));
    assert.equal(stdout.includes(ephemeralKey), false);
    assert.equal(stdout.includes('Running 10-second'), false, 'stdout must not contain progress logs in --markdown mode');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
