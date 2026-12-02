/**
 * Contextual, restrained AIAPIPK canonical links emitted at the end of a CLI audit.
 * Strictly capped at 1-2 high-signal lines (never spam) and strictly canonical:
 *  - Never emits disallowed query parameters such as `/directory/?q=...` (blocked by robots.txt)
 *  - Line 1 (always): canonical `/site/<rootDomain>/` archive for third-party relays,
 *    or canonical `/directory/` for local/IP/official/placeholder endpoints
 *  - Line 2 (only when actionable):
 *      - If an issue was detected -> canonical `/tag/<family>/` verified leaderboard (or `/detect/` fallback)
 *      - Else if model is outside the local 38-model bank -> canonical `/detect/` live bank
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

const NON_RELAY_ARCHIVE_DOMAINS = new Set([
  'openai.com',
  'anthropic.com',
  'deepseek.com',
  'googleapis.com',
  'google.com',
  'azure.com',
  'amazonaws.com',
  'aliyuncs.com',
  'volces.com',
  'groq.com',
  'together.xyz',
  'moonshot.cn',
  'bigmodel.cn',
  'minimax.chat',
  'x.ai',
  'example.com',
  'example.org',
  'example.net',
  'test.local',
]);

export const AIAPIPK_ORIGIN = 'https://www.aiapipk.com';
export const AIAPIPK_DIRECTORY_URL = `${AIAPIPK_ORIGIN}/directory/`;
export const AIAPIPK_DETECT_URL = `${AIAPIPK_ORIGIN}/detect/`;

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
  if (parts.length < 2) return null;
  if (parts.length === 2) return hostname;

  const lastTwo = `${parts[parts.length - 2]}.${parts[parts.length - 1]}`;
  if (TWO_PART_TLDS.has(lastTwo) && parts.length >= 3) {
    return `${parts[parts.length - 3]}.${lastTwo}`;
  }
  if (parts.length === 3 && PROXY_SUBDOMAIN_PREFIXES.has(parts[0])) {
    return lastTwo;
  }
  return lastTwo;
}

export function isRelayArchiveDomain(rootDomain) {
  const d = String(rootDomain || '').trim().toLowerCase();
  if (!d || !d.includes('.')) return false;
  if (NON_RELAY_ARCHIVE_DOMAINS.has(d)) return false;
  if (d.endsWith('.local') || d.endsWith('.internal') || d.endsWith('.localhost')) return false;
  return /^[a-z0-9.-]+$/.test(d);
}

export function buildCanonicalSiteUrl(baseUrl) {
  const rootDomain = extractRootDomain(baseUrl);
  if (!isRelayArchiveDomain(rootDomain)) return null;
  return `${AIAPIPK_ORIGIN}/site/${encodeURIComponent(rootDomain)}/`;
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
  const siteUrl = buildCanonicalSiteUrl(baseUrl);
  const lines = [];

  if (siteUrl) {
    lines.push({
      label: 'Site archive & pricing',
      url: siteUrl,
    });
  } else {
    lines.push({
      label: 'Live 400+ relay radar',
      url: AIAPIPK_DIRECTORY_URL,
    });
  }

  if (hasAuditIssue(results)) {
    const slug = inferModelTagSlug(model);
    if (slug) {
      lines.push({
        label: `Verified ${slug} relays`,
        url: `${AIAPIPK_ORIGIN}/tag/${slug}/`,
      });
    } else if (siteUrl) {
      lines.push({
        label: 'Verified online relays',
        url: AIAPIPK_DIRECTORY_URL,
      });
    } else {
      lines.push({
        label: 'Online deep verifier',
        url: AIAPIPK_DETECT_URL,
      });
    }
  } else if (
    results?.fingerprint?.claimedMatchStatus === 'not_in_bank' ||
    results?.fingerprint?.claimedMatchStatus === 'out_of_bank'
  ) {
    lines.push({
      label: '38-model live bank',
      url: AIAPIPK_DETECT_URL,
    });
  }

  return lines;
}
