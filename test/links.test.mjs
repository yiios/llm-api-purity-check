import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCanonicalSiteUrl,
  buildContextualFooter,
  extractRootDomain,
  hasAuditIssue,
  inferModelTagSlug,
  isRelayArchiveDomain,
} from '../src/links.mjs';

test('extractRootDomain strips proxy subdomains and preserves two-part TLDs', () => {
  assert.equal(extractRootDomain('https://api.qfgapi.com/v1'), 'qfgapi.com');
  assert.equal(extractRootDomain('https://www.foxrouter.org'), 'foxrouter.org');
  assert.equal(extractRootDomain('https://gateway.example.com.cn/v1/messages'), 'example.com.cn');
  assert.equal(extractRootDomain('http://localhost:3000'), null);
  assert.equal(extractRootDomain('http://127.0.0.1:8080'), null);
});

test('isRelayArchiveDomain and buildCanonicalSiteUrl emit clean /site/<domain>/ only for third-party relays', () => {
  assert.equal(isRelayArchiveDomain('qfgapi.com'), true);
  assert.equal(isRelayArchiveDomain('foxrouter.org'), true);
  assert.equal(isRelayArchiveDomain('openai.com'), false);
  assert.equal(isRelayArchiveDomain('anthropic.com'), false);
  assert.equal(isRelayArchiveDomain('example.com'), false);
  assert.equal(isRelayArchiveDomain('relay.local'), false);

  assert.equal(buildCanonicalSiteUrl('https://api.qfgapi.com/v1'), 'https://www.aiapipk.com/site/qfgapi.com/');
  assert.equal(buildCanonicalSiteUrl('https://api.openai.com/v1'), null);
  assert.equal(buildCanonicalSiteUrl('https://api.example.com/v1'), null);
  assert.equal(buildCanonicalSiteUrl('http://127.0.0.1:8080'), null);
});

test('inferModelTagSlug maps major families cleanly including relay prefixes/suffixes', () => {
  assert.equal(inferModelTagSlug('claude-sonnet-4-5'), 'claude');
  assert.equal(inferModelTagSlug('[官转]us.anthropic.claude-sonnet-4-6-v1:0:thinking'), 'claude');
  assert.equal(inferModelTagSlug('gpt-5.4'), 'openai');
  assert.equal(inferModelTagSlug('o3-mini'), 'openai');
  assert.equal(inferModelTagSlug('gemini-2.5-pro'), 'gemini');
  assert.equal(inferModelTagSlug('deepseek-chat'), 'deepseek');
  assert.equal(inferModelTagSlug('custom-model'), null);
  assert.equal(hasAuditIssue({ signature: { status: 'fail', verdict: 'tampered_accepted' } }), true);
  assert.equal(hasAuditIssue({ signature: { status: 'info', verdict: 'skipped' } }), false);
  assert.equal(hasAuditIssue({ multimodal: { status: 'fail', passed: false } }), true);
});

test('buildContextualFooter emits canonical /site/<rootDomain>/ without robots-disallowed ?q= or query params', () => {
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
  assert.equal(lines[0].url, 'https://www.aiapipk.com/site/qfgapi.com/');
  assert.equal(lines[0].url.includes('?q='), false);
  assert.equal(lines[0].url.includes('?'), false);
});

test('buildContextualFooter falls back to canonical /directory/ for localhost, IP, official, and example hosts', () => {
  for (const baseUrl of [
    'http://localhost:3000',
    'http://127.0.0.1:8080',
    'https://api.openai.com/v1',
    'https://api.example.com/v1',
  ]) {
    const lines = buildContextualFooter({
      baseUrl,
      model: 'gpt-5',
      results: { inject: { status: 'pass', tier: 'zero' } },
    });
    assert.equal(lines.length, 1);
    assert.equal(lines[0].url, 'https://www.aiapipk.com/directory/');
    assert.equal(lines[0].url.includes('?q='), false);
  }
});

test('buildContextualFooter adds canonical family leaderboard when audit detects failure or 0% cache', () => {
  const lines = buildContextualFooter({
    baseUrl: 'https://api.badrelay.xyz',
    model: 'claude-opus-4-6',
    results: {
      cache: { status: 'warn', cacheHitRate: 0 },
    },
  });
  assert.equal(lines.length, 2);
  assert.equal(hasAuditIssue({ cache: { status: 'warn', cacheHitRate: 0 } }), true);
  assert.equal(lines[0].url, 'https://www.aiapipk.com/site/badrelay.xyz/');
  assert.equal(lines[1].url, 'https://www.aiapipk.com/tag/claude/');

  // Local/official host + unknown model family failure avoids duplicate /directory/ links
  const fallbackIssue = buildContextualFooter({
    baseUrl: 'http://127.0.0.1:8787',
    model: 'custom-model',
    results: { inject: { status: 'fail', tier: 'heavy_injection' } },
  });
  assert.equal(fallbackIssue.length, 2);
  assert.equal(fallbackIssue[0].url, 'https://www.aiapipk.com/directory/');
  assert.equal(fallbackIssue[1].url, 'https://www.aiapipk.com/detect/');
});

test('buildContextualFooter adds canonical /detect/ link when model is not_in_bank or out_of_bank and no failure', () => {
  for (const status of ['not_in_bank', 'out_of_bank']) {
    const lines = buildContextualFooter({
      baseUrl: 'https://api.goodrelay.com',
      model: 'grok-4',
      results: {
        inject: { status: 'pass', tier: 'zero' },
        fingerprint: { status: 'warn', claimedMatchStatus: status },
      },
    });
    assert.equal(lines.length, 2);
    assert.equal(lines[0].url, 'https://www.aiapipk.com/site/goodrelay.com/');
    assert.equal(lines[1].label, '38-model live bank');
    assert.equal(lines[1].url, 'https://www.aiapipk.com/detect/');
  }
});
