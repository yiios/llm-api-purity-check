/**
 * Unified model ID normalization and canonical family inference.
 *
 * Strips common third-party relay / cloud prefixes and suffixes such as:
 *   - Bracketed relay tags: [官转], [逆向], [特价], 【官转】
 *   - Cloud/gateway prefixes: us.anthropic., eu.anthropic., global.anthropic.,
 *     bedrock/, vertex_ai/, openrouter/, azure/, dashscope/, openai/, anthropic/, etc.
 *   - Suffixes: -v1:0, :thinking, :free, :exacto, @20251001, -20251001, -latest, -thinking
 */

const LEADING_BRACKET_TAG_RE = /^\s*(?:\[[^\]]+\]|【[^】]+】|\([^)]+\))\s*/;
const TRAILING_BRACKET_TAG_RE = /\s*(?:\[[^\]]+\]|【[^】]+】)\s*$/;

const PATH_PREFIX_RE =
  /^(?:openai|anthropic|moonshotai|moonshot|deepseek|xai|x-ai|google|qwen|alibaba|aliyun|dashscope|zhipu|z-ai|zai|bedrock|aws|aws-bedrock|vertex|vertex_ai|vertex-ai|gcp|openrouter|azure|azure-openai|groq|together|together_ai|fireworks|siliconflow|volcengine|ark|minimax|mistralai|meta-llama|perplexity|cohere|cloudflare|models|publishers\/[^/]+\/models)\//i;

const DOT_REGION_PREFIX_RE =
  /^(?:(?:us|eu|ap|apac|global|au|ca|jp)\.)?(?:anthropic|amazon|meta|deepseek|mistral|cohere|google)\./i;

const SUFFIX_RE =
  /(?:-v\d+:\d+|:(?:thinking|free|exacto|nitro|online|extended|beta|floor|latest|high|medium|low)|@202\d{5}|[-_](?:202\d{5}|20\d{2}[-_]\d{2}[-_]\d{2}|latest))$/i;

const TRAILING_THINKING_VARIANT_RE =
  /^((?:claude|gpt|o[134]|gemini|qwen|kimi|glm|deepseek|opus|sonnet|haiku|fable).+?)[-_]thinking$/i;

export function normalizeModelSlug(rawName) {
  let s = String(rawName || '').trim();
  if (!s) return '';

  // Strip leading/trailing relay tags like [官转], 【逆向】, etc.
  for (let i = 0; i < 4; i += 1) {
    const prev = s;
    s = s.replace(LEADING_BRACKET_TAG_RE, '').replace(TRAILING_BRACKET_TAG_RE, '').trim();
    if (s === prev) break;
  }

  s = s.toLowerCase();

  // Iteratively peel nested gateway/cloud path and region prefixes
  for (let i = 0; i < 6; i += 1) {
    const prev = s;
    s = s.replace(PATH_PREFIX_RE, '').replace(DOT_REGION_PREFIX_RE, '');
    if (s === prev) break;
  }

  // Iteratively peel version/mode/date suffixes (e.g. -20260217-v1:0, :thinking, @20260205, -latest)
  for (let i = 0; i < 6; i += 1) {
    const prev = s;
    s = s.replace(SUFFIX_RE, '');
    const thinkingMatch = s.match(TRAILING_THINKING_VARIANT_RE);
    if (thinkingMatch) s = thinkingMatch[1];
    if (s === prev) break;
  }

  return s
    .replace(/[._\s]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Infer canonical family among the 7 families enrolled in the 38-model fingerprint bank.
 * Unenrolled families (Grok, Llama, Mistral, etc.) return null to avoid false cross-family alarms.
 */
export function inferCanonicalBankFamily(rawName) {
  const s = normalizeModelSlug(rawName);
  if (!s) return null;
  if (/^(?:claude|opus|sonnet|haiku|fable)(?:-|$)/i.test(s)) return 'claude';
  if (/^(?:gpt-\d|chatgpt|codex|o[134](?:-|$))/i.test(s)) return 'gpt';
  if (/deepseek/i.test(s)) return 'deepseek';
  if (/^gemini-\d/i.test(s)) return 'gemini';
  if (/^qwen-?\d/i.test(s)) return 'qwen';
  if (/^kimi-k\d/i.test(s)) return 'kimi';
  if (/^glm-\d/i.test(s)) return 'zhipu';
  return null;
}

/**
 * Infer broader canonical vendor family (includes non-banked vendors for informational use).
 */
export function inferCanonicalVendorFamily(rawName) {
  const bankFam = inferCanonicalBankFamily(rawName);
  if (bankFam) return bankFam;
  const s = normalizeModelSlug(rawName);
  if (!s) return null;
  if (/^grok(?:-|$)/i.test(s)) return 'grok';
  if (/^(?:llama|meta-llama)(?:-|$)/i.test(s)) return 'llama';
  if (/^(?:mistral|mixtral|codestral|pixtral|ministral)(?:-|$)/i.test(s)) return 'mistral';
  if (/^(?:minimax|abab)(?:-|$)/i.test(s)) return 'minimax';
  if (/^(?:command|cohere)(?:-|$)/i.test(s)) return 'cohere';
  if (/^(?:sonar|pplx)(?:-|$)/i.test(s)) return 'perplexity';
  if (/^(?:doubao|seed)(?:-|$)/i.test(s)) return 'bytedance';
  return null;
}
