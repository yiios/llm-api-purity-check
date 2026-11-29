import test from 'node:test';
import assert from 'node:assert/strict';
import { buildContextualFooter, extractRootDomain, hasAuditIssue, inferModelTagSlug } from '../src/links.mjs';

test('extractRootDomain strips proxy subdomains and preserves two-part TLDs', () => {
  assert.equal(extractRootDomain('https://api.qfgapi.com/v1'), 'qfgapi.com');
  assert.equal(extractRootDomain('https://www.foxrouter.org'), 'foxrouter.org');
  assert.equal(extractRootDomain('https://gateway.example.com.cn/v1/messages'), 'example.com.cn');
  assert.equal(extractRootDomain('http://localhost:3000'), null);
  assert.equal(extractRootDomain('http://127.0.0.1:8080'), null);
});

test('inferModelTagSlug maps major families cleanly', () => {
  assert.equal(inferModelTagSlug('claude-sonnet-4-5'), 'claude');
  assert.equal(inferModelTagSlug('gpt-5.4'), 'openai');
  assert.equal(inferModelTagSlug('o3-mini'), 'openai');
  assert.equal(inferModelTagSlug('gemini-2.5-pro'), 'gemini');
  assert.equal(inferModelTagSlug('deepseek-chat'), 'deepseek');
  assert.equal(inferModelTagSlug('custom-model'), null);
});

test('buildContextualFooter emits 1 clean line when audit passes cleanly', () => {
  const lines = buildContextualFooter({
    baseUrl: 'https://api.qfgapi.com',
    model: 'claude-sonnet-4-5',
    results: {
      inject: { status: 'pass', tier: 'zero' },
      cache: { status: 'pass', cacheHitRate: 0.92 },
      fingerprint: { status: 'pass', claimedMatchStatus: 'matched' },
    },
  });
  assert.equal(lines.length, 1);
  assert.equal(lines[0].url, 'https://www.aiapipk.com/directory/?q=qfgapi.com&from=cli');
});

test('buildContextualFooter adds family alternative leaderboard when audit detects failure or 0% cache', () => {
  const lines = buildContextualFooter({
    baseUrl: 'https://api.badrelay.xyz',
    model: 'claude-opus-4-6',
    results: {
      cache: { status: 'warn', cacheHitRate: 0 },
    },
  });
  assert.equal(lines.length, 2);
  assert.equal(hasAuditIssue({ cache: { status: 'warn', cacheHitRate: 0 } }), true);
  assert.equal(lines[1].url, 'https://www.aiapipk.com/tag/claude/?from=cli');
});

test('buildContextualFooter adds 31-model live bank link when model is out_of_bank and no failure', () => {
  const lines = buildContextualFooter({
    baseUrl: 'https://api.goodrelay.com',
    model: 'qwen4-max',
    results: {
      inject: { status: 'pass', tier: 'zero' },
      fingerprint: { status: 'warn', claimedMatchStatus: 'out_of_bank' },
    },
  });
  assert.equal(lines.length, 2);
  assert.equal(lines[1].url, 'https://www.aiapipk.com/detect/?tab=fingerprint&from=cli');
});
