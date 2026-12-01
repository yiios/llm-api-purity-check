/**
 * Contextual, restrained AIAPIPK links emitted at the end of a CLI audit.
 * Strictly capped at 1-2 high-signal lines (never spam):
 *  - Line 1 (always): site archive, pricing & live status lookup for the audited domain
 *  - Line 2 (only when actionable):
 *      - If an issue was detected -> verified alternative leaderboard for that model family
 *      - Else if model is outside the local 38-model bank -> online 38-model live bank
 */

import { normalizeModelSlug } from './modelIdNormalize.mjs';

const TWO_PART_TLDS = new Set([
  'com.cn',
  'net.cn',
  'org.cn',
  'gov.cn',
  'co.uk',
  'org.uk',
  'co.jp',
  'ne.jp',
  'com.hk',
  'com.tw',
  'com.sg',
  'com.au',
  'co.kr',
]);

const PROXY_SUBDOMAIN_PREFIXES = new Set([
  'api',
  'www',
  'v1',
  'v2',
  'proxy',
  'gateway',
  'gw',
  'relay',
  'openai',
  'claude',
  'anthropic',
  'ai',
  'llm',
  'chat',
  'router',
]);

export function extractRootDomain(baseUrl) {
  const raw = String(baseUrl || '').trim();
  if (!raw) return null;
  let hostname = '';
  try {
    hostname = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (!hostname || hostname === 'localhost' || /^(\d{1,3}\.){3}\d{1,3}$/.test(hostname) || hostname.includes(':')) {
    return null;
  }
  const parts = hostname.split('.').filter(Boolean);
  if (parts.length <= 2) return hostname;

  const lastTwo = `${parts[parts.length - 2]}.${parts[parts.length - 1]}`;
  if (TWO_PART_TLDS.has(lastTwo) && parts.length >= 3) {
    return `${parts[parts.length - 3]}.${lastTwo}`;
  }
  if (parts.length === 3 && PROXY_SUBDOMAIN_PREFIXES.has(parts[0])) {
    return lastTwo;
  }
  return lastTwo;
}

export function inferModelTagSlug(modelName) {
  const m = normalizeModelSlug(modelName);
  if (/claude|sonnet|opus|haiku|fable/.test(m)) return 'claude';
  if (/^(?:gpt|codex|o[134](?:-|$)|chatgpt)/.test(m)) return 'openai';
  if (/gemini/.test(m)) return 'gemini';
  if (/deepseek/.test(m)) return 'deepseek';
  return null;
}

export function hasAuditIssue(results = {}) {
  if (!results || typeof results !== 'object') return false;
  if (results.inject && results.inject.status === 'fail') return true;
  if (results.stream && results.stream.status === 'fail') return true;
  if (results.cache && results.cache.status === 'fail') return true;
  if (
    results.cache &&
    results.cache.status !== 'error' &&
    typeof results.cache.cacheHitRate === 'number' &&
    results.cache.cacheHitRate === 0
  ) {
    return true;
  }
  if (results.logic && (results.logic.status === 'fail' || results.logic.hitTrap)) return true;
  if (results.fingerprint && results.fingerprint.status === 'fail') return true;
  if (results.signature && results.signature.status === 'fail') return true;
  if (results.multimodal && results.multimodal.status === 'fail') return true;
  return false;
}

export function buildContextualFooter({ baseUrl, model, results }) {
  const rootDomain = extractRootDomain(baseUrl);
  const lines = [];

  if (rootDomain) {
    lines.push({
      label: 'Site archive & pricing',
      url: `https://www.aiapipk.com/directory/?q=${encodeURIComponent(rootDomain)}&from=cli`,
    });
  } else {
    lines.push({
      label: 'Live 370+ relay radar',
      url: 'https://www.aiapipk.com/directory/?from=cli',
    });
  }

  if (hasAuditIssue(results)) {
    const slug = inferModelTagSlug(model);
    lines.push({
      label: slug ? `Verified ${slug} relays` : 'Verified online relays',
      url: slug
        ? `https://www.aiapipk.com/tag/${slug}/?from=cli`
        : 'https://www.aiapipk.com/directory/?from=cli',
    });
  } else if (
    results?.fingerprint?.claimedMatchStatus === 'not_in_bank' ||
    results?.fingerprint?.claimedMatchStatus === 'out_of_bank'
  ) {
    lines.push({
      label: '38-model live bank',
      url: 'https://www.aiapipk.com/detect/?tab=fingerprint&from=cli',
    });
  }

  return lines;
}
