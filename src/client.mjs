/**
 * Zero-dependency LLM API client supporting:
 * - openai-chat      (/v1/chat/completions)
 * - openai-responses (/v1/responses)
 * - anthropic        (/v1/messages)
 *
 * Captures real streaming TTFT, chunk cadence, fake-stream heuristics,
 * thinking/reasoning content & full cryptographic signatures, reasoning_tokens,
 * 16-channel safe whitelisted upstream signature classification, HTTP 400 parameter
 * auto-downgrade retry, multimodal image inputs, structured error classification,
 * secret redaction, and /v1/responses echo fields.
 */

import {
  inferCanonicalBankFamily,
  inferCanonicalVendorFamily,
  normalizeModelSlug,
} from './modelIdNormalize.mjs';

export { normalizeModelSlug, inferCanonicalBankFamily, inferCanonicalVendorFamily };

export const CHANNEL_TAXONOMY = [
  'cf_ai_gateway',
  'openrouter',
  'litellm',
  'new_api',
  'one_api',
  'aws_bedrock',
  'gcp_vertex',
  'azure_openai',
  'anthropic_official',
  'openai_official',
  'deepseek_official',
  'dashscope',
  'volcengine_ark',
  'groq',
  'together_ai',
  'siliconflow',
];

const SAFE_HEADER_EXACT = new Set([
  // OpenAI official
  'openai-processing-ms',
  'openai-organization',
  'openai-version',
  'openai-project',
  'x-openai-client-user-agent',
  'x-ratelimit-limit-requests',
  'x-ratelimit-remaining-requests',
  'x-ratelimit-limit-tokens',
  // Anthropic official
  'anthropic-organization-id',
  'anthropic-ratelimit-requests-limit',
  'anthropic-ratelimit-tokens-limit',
  'anthropic-version',
  'request-id',
  // AWS Bedrock
  'x-amzn-requestid',
  'x-amzn-errortype',
  'x-amz-apigw-id',
  // Google Vertex AI / Gemini
  'x-goog-api-client',
  'x-goog-request-params',
  'x-cloud-trace-context',
  // OpenRouter
  'openrouter-processing-ms',
  // Cloudflare / CF AI Gateway
  'cf-ray',
  'cf-mitigated',
  // One-API / New-API / Veloera
  'x-oneapi-request-id',
  'x-one-api-request-id',
  'x-newapi-request-id',
  'x-new-api-request-id',
  'new-api-request-id',
  'x-veloera-request-id',
  'x-relay-request-id',
  // Azure OpenAI
  'apim-request-id',
  'x-ms-region',
  'x-ms-client-request-id',
  'x-ms-rai-invoked',
  'azureml-model-session',
  // DeepSeek official
  'x-ds-trace-id',
  'x-deepseek-trace-id',
  'x-bs-request-id',
  // Alibaba DashScope
  'x-dashscope-request-id',
  'x-dashscope-call-id',
  'x-acs-request-id',
  // Volcengine Ark
  'x-tt-logid',
  'x-tos-request-id',
  'x-top-request-id',
  // Groq
  'x-groq-id',
  // Together AI
  'x-together-request-id',
  'x-together-version',
  // SiliconFlow
  'x-siliconcloud-trace-id',
  'x-sf-trace-id',
  // Generic diagnostic
  'server',
  'via',
  'x-request-id',
  'x-trace-id',
  'x-powered-by',
  'x-upstream-provider',
  'x-provider',
]);

const SAFE_HEADER_PREFIXES = [
  'cf-aig-',
  'x-litellm-',
  'x-openrouter-',
  'x-amzn-bedrock-',
  'x-oneapi-',
  'x-one-api-',
  'x-newapi-',
  'x-new-api-',
  'x-dashscope-',
  'x-ark-',
  'x-groq-',
  'x-together-',
  'x-siliconflow-',
  'openai-',
  'anthropic-',
];

const SENSITIVE_HEADER_RE =
  /(?:^|[-_])(?:auth|authorization|api[-_]?key|access[-_]?token|refresh[-_]?token|id[-_]?token|secret|cookie|set[-_]?cookie|credential|password|private[-_]?key)/i;

export function inferProtocol(model, explicitProtocol) {
  if (explicitProtocol) {
    const p = explicitProtocol.trim().toLowerCase();
    if (['openai-chat', 'openai_chat', 'chat'].includes(p)) return 'openai-chat';
    if (['openai-responses', 'openai_responses', 'responses'].includes(p)) return 'openai-responses';
    if (['anthropic', 'anthropic-messages', 'anthropic_messages', 'claude'].includes(p)) return 'anthropic';
    throw new Error(`Unsupported --protocol "${explicitProtocol}". Use: openai-chat | openai-responses | anthropic`);
  }
  const norm = normalizeModelSlug(model);
  if (/^(?:claude|opus|sonnet|haiku|fable)(?:-|$)/.test(norm) || /claude|opus|sonnet|haiku|fable/.test(norm)) {
    return 'anthropic';
  }
  return 'openai-chat';
}

export function isModernOpenAiReasoningModel(model) {
  const m = normalizeModelSlug(model);
  if (!m) return false;
  if (/chat/.test(m)) return false;
  return /^(?:gpt-[56](?:-|$)|o[134](?:-|$)|codex)/.test(m);
}

export function isReasoningCapableModel(model) {
  const raw = String(model || '').trim().toLowerCase();
  const m = normalizeModelSlug(model);
  if (!m) return false;
  if (isModernOpenAiReasoningModel(m)) return true;
  if (/(?:^|[:\-_])(?:thinking|reasoner)(?:$|[:\-_])/.test(raw)) return true;
  return /^(?:deepseek-(?:r1|v[34]|reasoner)|gemini-(?:2-5|[34])|claude-(?:opus|sonnet|fable)-[45]|qwen-?[34]|kimi-k[23]|glm-[45])/.test(
    m
  );
}

export function buildEndpointUrl(baseUrl, protocol) {
  const clean = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!clean) throw new Error('Missing --base-url');
  if (protocol === 'anthropic') {
    if (clean.endsWith('/v1/messages')) return clean;
    if (clean.endsWith('/v1')) return `${clean}/messages`;
    return `${clean}/v1/messages`;
  }
  if (protocol === 'openai-responses') {
    if (clean.endsWith('/v1/responses')) return clean;
    if (clean.endsWith('/v1')) return `${clean}/responses`;
    return `${clean}/v1/responses`;
  }
  if (clean.endsWith('/v1/chat/completions')) return clean;
  if (clean.endsWith('/v1')) return `${clean}/chat/completions`;
  return `${clean}/v1/chat/completions`;
}

function buildHeaders(apiKey, protocol) {
  if (protocol === 'anthropic') {
    return {
      'content-type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    };
  }
  return {
    'content-type': 'application/json',
    authorization: `Bearer ${apiKey}`,
  };
}

export function extractSafeResponseHeaders(headers) {
  const safe = {};
  if (!headers) return safe;
  const entries = typeof headers.entries === 'function' ? headers.entries() : Object.entries(headers);
  for (const [rawKey, rawVal] of entries) {
    const key = String(rawKey || '').toLowerCase().trim();
    if (!key) continue;
    const isExact = SAFE_HEADER_EXACT.has(key);
    if (!isExact) {
      if (SENSITIVE_HEADER_RE.test(key)) continue;
      if (!SAFE_HEADER_PREFIXES.some((prefix) => key.startsWith(prefix))) continue;
    }
    const val = String(rawVal ?? '').trim();
    if (val) safe[key] = val.slice(0, 120);
  }
  return safe;
}

/**
 * 16-channel zero-extra-request upstream channel signature classifier.
 * Purely informational evidence — `unknown` NEVER deducts score or triggers warn/fail.
 */
export function classifyChannelSignature({
  headers = {},
  responseId = null,
  responseModel = null,
  systemFingerprint = null,
} = {}) {
  const h = {};
  for (const [k, v] of Object.entries(headers || {})) {
    h[String(k).toLowerCase()] = String(v);
  }
  const keys = Object.keys(h);
  const hasPrefix = (p) => keys.some((k) => k.startsWith(p));
  const idStr = String(responseId || '');
  const modelStr = String(responseModel || '');
  const fpStr = String(systemFingerprint || '');
  const serverStr = (h.server || '').toLowerCase();
  const poweredBy = (h['x-powered-by'] || '').toLowerCase();
  const signals = [];

  const collect = (list) => {
    for (const k of list) {
      if (h[k]) signals.push(`${k}=${h[k].slice(0, 40)}`);
    }
  };

  // 1. Cloudflare AI Gateway
  if (hasPrefix('cf-aig-')) {
    collect(keys.filter((k) => k.startsWith('cf-aig-')));
    return { channel: 'cf_ai_gateway', label: 'Cloudflare AI Gateway', confidence: 'high', signals };
  }

  // 2. LiteLLM Proxy
  if (hasPrefix('x-litellm-')) {
    collect(keys.filter((k) => k.startsWith('x-litellm-')));
    return { channel: 'litellm', label: 'LiteLLM Proxy', confidence: 'high', signals };
  }

  // 3. OpenRouter
  if (
    hasPrefix('x-openrouter-') ||
    h['openrouter-processing-ms'] ||
    (idStr.startsWith('gen-') && (h['x-provider'] || h['x-upstream-provider'] || serverStr.includes('cloudflare')))
  ) {
    collect(keys.filter((k) => k.startsWith('x-openrouter-') || k === 'openrouter-processing-ms'));
    if (idStr.startsWith('gen-')) signals.push('id=gen-*');
    return {
      channel: 'openrouter',
      label: 'OpenRouter',
      confidence: hasPrefix('x-openrouter-') || h['openrouter-processing-ms'] ? 'high' : 'medium',
      signals,
    };
  }

  // 4. New-API / Veloera
  if (
    hasPrefix('x-newapi-') ||
    hasPrefix('x-new-api-') ||
    h['new-api-request-id'] ||
    h['x-veloera-request-id'] ||
    /new-?api|veloera/i.test(poweredBy)
  ) {
    collect([
      'x-newapi-request-id',
      'x-new-api-request-id',
      'new-api-request-id',
      'x-veloera-request-id',
      'x-powered-by',
    ]);
    return { channel: 'new_api', label: 'New-API', confidence: 'high', signals };
  }

  // 5. One-API
  if (
    hasPrefix('x-oneapi-') ||
    hasPrefix('x-one-api-') ||
    h['x-relay-request-id'] ||
    /one-?api/i.test(poweredBy)
  ) {
    collect(['x-oneapi-request-id', 'x-one-api-request-id', 'x-relay-request-id', 'x-powered-by']);
    return { channel: 'one_api', label: 'One-API', confidence: 'high', signals };
  }

  // 6. AWS Bedrock
  if (
    hasPrefix('x-amzn-bedrock-') ||
    h['x-amzn-requestid'] ||
    h['x-amz-apigw-id'] ||
    /^arn:aws:bedrock:/i.test(modelStr) ||
    /^(?:us|eu|ap|global)\.anthropic\..+-v\d+:\d+$/i.test(modelStr)
  ) {
    collect(['x-amzn-requestid', 'x-amz-apigw-id', ...keys.filter((k) => k.startsWith('x-amzn-bedrock-'))]);
    if (/^arn:aws:bedrock:/i.test(modelStr) || /-v\d+:\d+$/i.test(modelStr)) {
      signals.push(`model=${modelStr.slice(0, 48)}`);
    }
    return { channel: 'aws_bedrock', label: 'AWS Bedrock', confidence: 'high', signals };
  }

  // 7. Google Vertex AI
  if (
    h['x-goog-api-client'] ||
    h['x-goog-request-params'] ||
    h['x-cloud-trace-context'] ||
    /\b(?:scaffolding|esf|gse)\b/i.test(serverStr)
  ) {
    collect(['x-goog-api-client', 'x-goog-request-params', 'x-cloud-trace-context', 'server']);
    return {
      channel: 'gcp_vertex',
      label: 'Google Vertex AI',
      confidence: h['x-goog-api-client'] || h['x-goog-request-params'] ? 'high' : 'medium',
      signals,
    };
  }

  // 8. Azure OpenAI
  if (
    h['apim-request-id'] ||
    h['x-ms-region'] ||
    h['azureml-model-session'] ||
    h['x-ms-client-request-id'] ||
    h['x-ms-rai-invoked']
  ) {
    collect(['apim-request-id', 'x-ms-region', 'azureml-model-session', 'x-ms-client-request-id', 'x-ms-rai-invoked']);
    return { channel: 'azure_openai', label: 'Azure OpenAI', confidence: 'high', signals };
  }

  // 9. Alibaba DashScope
  if (
    hasPrefix('x-dashscope-') ||
    h['x-acs-request-id'] ||
    (/dashscope/i.test(serverStr) && Boolean(h['x-request-id']))
  ) {
    collect([...keys.filter((k) => k.startsWith('x-dashscope-')), 'x-acs-request-id', 'server']);
    return { channel: 'dashscope', label: 'Alibaba DashScope', confidence: 'high', signals };
  }

  // 10. Volcengine Ark
  if (hasPrefix('x-ark-') || h['x-tt-logid'] || h['x-tos-request-id'] || h['x-top-request-id']) {
    collect([...keys.filter((k) => k.startsWith('x-ark-')), 'x-tt-logid', 'x-tos-request-id', 'x-top-request-id']);
    return { channel: 'volcengine_ark', label: 'Volcengine Ark', confidence: 'high', signals };
  }

  // 11. Groq
  if (hasPrefix('x-groq-') || serverStr.includes('groq')) {
    collect([...keys.filter((k) => k.startsWith('x-groq-')), 'server']);
    return { channel: 'groq', label: 'Groq', confidence: 'high', signals };
  }

  // 12. Together AI
  if (hasPrefix('x-together-') || serverStr.includes('together')) {
    collect([...keys.filter((k) => k.startsWith('x-together-')), 'server']);
    return { channel: 'together_ai', label: 'Together AI', confidence: 'high', signals };
  }

  // 13. SiliconFlow
  if (hasPrefix('x-siliconflow-') || h['x-siliconcloud-trace-id'] || h['x-sf-trace-id']) {
    collect([
      ...keys.filter((k) => k.startsWith('x-siliconflow-')),
      'x-siliconcloud-trace-id',
      'x-sf-trace-id',
    ]);
    return { channel: 'siliconflow', label: 'SiliconFlow', confidence: 'high', signals };
  }

  // 14. DeepSeek Official
  if (
    h['x-ds-trace-id'] ||
    h['x-deepseek-trace-id'] ||
    (h['x-bs-request-id'] && /deepseek/i.test(modelStr))
  ) {
    collect(['x-ds-trace-id', 'x-deepseek-trace-id', 'x-bs-request-id']);
    return { channel: 'deepseek_official', label: 'DeepSeek Official', confidence: 'high', signals };
  }

  // 15. Anthropic Official
  if (
    h['anthropic-organization-id'] ||
    h['anthropic-ratelimit-requests-limit'] ||
    h['anthropic-ratelimit-tokens-limit'] ||
    (h['request-id'] && /^req_/i.test(h['request-id']) && /^msg_/i.test(idStr))
  ) {
    collect([
      'anthropic-organization-id',
      'anthropic-ratelimit-requests-limit',
      'anthropic-ratelimit-tokens-limit',
      'request-id',
    ]);
    return {
      channel: 'anthropic_official',
      label: 'Anthropic Official',
      confidence: h['anthropic-organization-id'] || h['anthropic-ratelimit-requests-limit'] ? 'high' : 'medium',
      signals,
    };
  }

  // 16. OpenAI Official
  if (
    h['openai-processing-ms'] ||
    h['openai-organization'] ||
    h['openai-project'] ||
    h['openai-version']
  ) {
    collect(['openai-processing-ms', 'openai-organization', 'openai-project', 'openai-version']);
    if (fpStr) signals.push(`fp=${fpStr.slice(0, 24)}`);
    return { channel: 'openai_official', label: 'OpenAI Official', confidence: 'high', signals };
  }

  if (h['x-upstream-provider'] || h['x-provider']) {
    collect(['x-upstream-provider', 'x-provider']);
    const prov = h['x-upstream-provider'] || h['x-provider'];
    return { channel: 'custom_provider', label: prov, confidence: 'medium', signals };
  }

  return { channel: 'unknown', label: 'Unknown / Generic Relay', confidence: 'none', signals: [] };
}

export function detectUpstreamChannel(input = {}) {
  return classifyChannelSignature(input);
}

export function classifyHttpError(httpStatus, bodyText = '', headers = {}) {
  const status = Number(httpStatus) || 0;
  const lower = String(bodyText || '').toLowerCase();
  const h = {};
  for (const [k, v] of Object.entries(headers || {})) {
    h[String(k).toLowerCase()] = String(v).toLowerCase();
  }

  const looksLikeWaf =
    h['cf-mitigated'] === 'challenge' ||
    lower.includes('just a moment...') ||
    lower.includes('attention required! | cloudflare') ||
    lower.includes('enable javascript and cookies to continue') ||
    lower.includes('cf-browser-verification') ||
    lower.includes('ddos-guard') ||
    lower.includes('sucuri website firewall') ||
    ((status === 403 || status === 503 || status === 405) &&
      (lower.includes('<!doctype html') || lower.includes('<html')) &&
      (lower.includes('cloudflare') || lower.includes('captcha') || lower.includes('access denied') || lower.includes('waf')));

  if (looksLikeWaf) {
    return {
      errorKind: 'waf_blocked',
      hint: 'Blocked by WAF / Cloudflare challenge (not a model fraud verdict). Check IP/User-Agent or test from an allowed network.',
    };
  }

  const looksLikeQuota =
    status === 402 ||
    /insufficient_quota|quota_exceeded|insufficient[_\s-]*balance|billing_hard_limit|credit balance is too low|withholding|余额不足|额度不足|额度已用尽/.test(
      lower
    );
  if (looksLikeQuota) {
    return {
      errorKind: 'quota_exhausted',
      hint: 'API key balance or quota is exhausted. Top up or use a funded temporary test key.',
    };
  }

  const looksLikeAuth =
    status === 401 ||
    /invalid_api_key|incorrect api key|invalid x-api-key|authentication_error|invalid[_\s-]*token|unauthorized|missing api key|invalid auth|密钥无效|令牌无效/.test(
      lower
    );
  if (looksLikeAuth) {
    return {
      errorKind: 'auth_error',
      hint: 'Authentication failed (HTTP 401/403). Verify --api-key and whether the key has permission for this protocol.',
    };
  }

  const looksLikeModelNotFound =
    status === 404 ||
    /model[_\s-]*not[_\s-]*found|model.*does not exist|no available channel|unknown model|unsupported model|invalid model|无可用渠道|模型不存在/.test(
      lower
    );
  if (looksLikeModelNotFound) {
    return {
      errorKind: 'model_not_found',
      hint: 'Model or endpoint path was not found (404 / no available channel). Verify --model name and --protocol.',
    };
  }

  if (status === 429 || status === 529 || /rate[_\s-]*limit|too many requests|overloaded_error|server_is_overloaded/.test(lower)) {
    return {
      errorKind: 'rate_limited',
      hint: 'Upstream rate limit or overload (HTTP 429/529). Retry later or lower concurrency.',
    };
  }

  if (status === 400 || status === 422) {
    return {
      errorKind: 'bad_request',
      hint: 'Request rejected as invalid parameter (HTTP 400/422). Verify --protocol matches the endpoint.',
    };
  }

  if (status >= 500) {
    return {
      errorKind: 'server_error',
      hint: `Upstream gateway returned HTTP ${status}.`,
    };
  }

  return {
    errorKind: 'http_error',
    hint: `Upstream returned HTTP ${status}.`,
  };
}

export function buildPayload({
  protocol,
  model,
  system,
  userPrompt,
  messages: customMessages,
  imageBase64,
  imageMediaType = 'image/png',
  thinking,
  stream,
  maxTokens,
  temperature,
  enableAnthropicCacheControl,
  tools,
}) {
  if (protocol === 'anthropic') {
    const msgs =
      Array.isArray(customMessages) && customMessages.length > 0
        ? customMessages
        : [
            {
              role: 'user',
              content: imageBase64
                ? [
                    {
                      type: 'image',
                      source: { type: 'base64', media_type: imageMediaType, data: imageBase64 },
                    },
                    { type: 'text', text: userPrompt },
                  ]
                : userPrompt,
            },
          ];
    const body = {
      model,
      max_tokens: maxTokens,
      stream: Boolean(stream),
      messages: msgs,
    };
    const thinkingEnabled = Boolean(thinking && typeof thinking === 'object');
    if (thinkingEnabled) body.thinking = thinking;
    if (typeof temperature === 'number' && !thinkingEnabled) body.temperature = temperature;
    if (system) {
      body.system = enableAnthropicCacheControl
        ? [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }]
        : system;
    }
    if (tools && tools.length > 0) body.tools = tools;
    return body;
  }

  if (protocol === 'openai-responses') {
    const isGptReasoning = isModernOpenAiReasoningModel(model);
    const input =
      Array.isArray(customMessages) && customMessages.length > 0
        ? customMessages
        : imageBase64
        ? [
            {
              role: 'user',
              content: [
                { type: 'input_text', text: userPrompt },
                { type: 'input_image', image_url: `data:${imageMediaType};base64,${imageBase64}` },
              ],
            },
          ]
        : userPrompt;
    const body = {
      model,
      input,
      max_output_tokens: Math.max(16, Number(maxTokens) || 16),
      stream: Boolean(stream),
    };
    if (system) body.instructions = system;
    if (typeof temperature === 'number' && !isGptReasoning) body.temperature = temperature;
    if (tools && tools.length > 0) body.tools = tools;
    return body;
  }

  const isGptModern = isModernOpenAiReasoningModel(model);
  const omitTemperature = isGptModern || /deepseek[-_.\s]?(?:r1|reasoner)|reasoner/i.test(String(model || ''));
  const messages = [];
  if (system) messages.push({ role: 'system', content: system });
  if (Array.isArray(customMessages) && customMessages.length > 0) {
    messages.push(...customMessages);
  } else if (imageBase64) {
    messages.push({
      role: 'user',
      content: [
        { type: 'text', text: userPrompt },
        { type: 'image_url', image_url: { url: `data:${imageMediaType};base64,${imageBase64}` } },
      ],
    });
  } else {
    messages.push({ role: 'user', content: userPrompt });
  }
  const body = {
    model,
    messages,
    ...(isGptModern ? { max_completion_tokens: maxTokens } : { max_tokens: maxTokens }),
    stream: Boolean(stream),
  };
  if (stream) body.stream_options = { include_usage: true };
  if (typeof temperature === 'number' && !omitTemperature) body.temperature = temperature;
  if (tools && tools.length > 0) body.tools = tools;
  return body;
}

export function buildCompat400Body(orig, errText = '', protocol = 'openai-chat') {
  const err = String(errText || '');
  const looksLikeParamErr =
    /unsupported|unrecognized|unknown|invalid_request|invalid.*param|extra_forbidden|not allowed|not supported|max_tokens|max_completion_tokens|max_output_tokens|stream_options|reasoning_effort|reasoning|thinking|temperature|top_p|must be <=|must be >=|exceeds.*max|at most|at least|too large|too small|below minimum|range|only.*default.*1/i.test(
      err
    ) &&
    !/model.*not.*found|does not exist|no available channel|insufficient|quota|balance|invalid.*key|invalid.*token|unauthorized|permission|余额|额度|signature|(?:image|vision|multimodal).{0,32}not.*support/i.test(
      err
    );
  if (!looksLikeParamErr) return null;

  const next = { ...orig };
  const mentionsUpperLimit = /must be <=|exceeds|at most|too large/i.test(err);
  const mentionsLowerLimit = /must be >=|at least|below minimum|too small/i.test(err);

  if (protocol === 'openai-chat') {
    if ('stream_options' in next && /stream_options|include_usage/i.test(err)) {
      delete next.stream_options;
    }
    if ('temperature' in next && /temperature|only.*default.*1/i.test(err)) {
      delete next.temperature;
    }
    if ('reasoning_effort' in next && /reasoning_effort/i.test(err)) {
      delete next.reasoning_effort;
    }

    const rawVal = Number(next.max_completion_tokens ?? next.max_tokens ?? 1024);
    let adjustedTokens = rawVal;
    if (mentionsUpperLimit && adjustedTokens > 8192) adjustedTokens = 8192;
    if (mentionsLowerLimit && adjustedTokens < 16) adjustedTokens = 16;

    if ('max_completion_tokens' in next && /max_completion_tokens/i.test(err)) {
      delete next.max_completion_tokens;
      next.max_tokens = adjustedTokens;
    } else if ('max_tokens' in next && (/max_tokens/i.test(err) || /max_completion_tokens/i.test(err))) {
      delete next.max_tokens;
      next.max_completion_tokens = adjustedTokens;
      if ('temperature' in next) delete next.temperature;
    } else if (adjustedTokens !== rawVal) {
      if ('max_completion_tokens' in next) next.max_completion_tokens = adjustedTokens;
      if ('max_tokens' in next) next.max_tokens = adjustedTokens;
    }

    // Generic fallback when upstream did not name a specific parameter:
    // drop optional extras first (preserving token field), then swap token field if still unchanged
    if (JSON.stringify(next) === JSON.stringify(orig)) {
      if ('temperature' in next) delete next.temperature;
      if ('reasoning_effort' in next) delete next.reasoning_effort;
      if ('stream_options' in next) delete next.stream_options;
    }
    if (JSON.stringify(next) === JSON.stringify(orig)) {
      if ('max_completion_tokens' in next) {
        delete next.max_completion_tokens;
        next.max_tokens = adjustedTokens;
      } else if ('max_tokens' in next) {
        delete next.max_tokens;
        next.max_completion_tokens = adjustedTokens;
      }
    }
  } else if (protocol === 'openai-responses') {
    if ('temperature' in next) delete next.temperature;
    if (/reasoning/i.test(err) && 'reasoning' in next) delete next.reasoning;
    const rawVal = Number(next.max_output_tokens ?? 1024);
    if (mentionsUpperLimit && rawVal > 8192) next.max_output_tokens = 8192;
    else if (mentionsLowerLimit && rawVal < 16) next.max_output_tokens = 16;
  } else if (protocol === 'anthropic') {
    if ('temperature' in next && /temperature|thinking/i.test(err)) delete next.temperature;
    if ('thinking' in next && /thinking|budget_tokens/i.test(err)) delete next.thinking;
    const rawVal = Number(next.max_tokens ?? 1024);
    if (mentionsUpperLimit && rawVal > 8192) next.max_tokens = 8192;
    else if (mentionsLowerLimit && rawVal < 16) next.max_tokens = 16;
  }

  return JSON.stringify(next) !== JSON.stringify(orig) ? next : null;
}

export function normalizeUsage(rawUsage, protocol) {
  if (!rawUsage || typeof rawUsage !== 'object') {
    return {
      inputTokens: null,
      outputTokens: null,
      cachedTokens: null,
      cacheCreationTokens: null,
      reasoningTokens: 0,
    };
  }
  const reasoningTokensRaw =
    rawUsage.completion_tokens_details?.reasoning_tokens ??
    rawUsage.completion_tokens_details?.thinking_tokens ??
    rawUsage.output_tokens_details?.reasoning_tokens ??
    rawUsage.thoughts_token_count ??
    rawUsage.thinking_tokens ??
    0;
  const reasoningTokens = Number(reasoningTokensRaw || 0);

  if (protocol === 'anthropic') {
    const baseIn = Number(rawUsage.input_tokens ?? 0);
    const cacheRead = rawUsage.cache_read_input_tokens != null ? Number(rawUsage.cache_read_input_tokens) : 0;
    const cacheCreate =
      rawUsage.cache_creation_input_tokens != null ? Number(rawUsage.cache_creation_input_tokens) : 0;
    return {
      inputTokens: baseIn + cacheRead + cacheCreate,
      outputTokens: rawUsage.output_tokens != null ? Number(rawUsage.output_tokens) : null,
      cachedTokens: cacheRead,
      cacheCreationTokens: cacheCreate,
      reasoningTokens,
    };
  }
  const inputTokens = rawUsage.prompt_tokens ?? rawUsage.input_tokens ?? null;
  const outputTokens = rawUsage.completion_tokens ?? rawUsage.output_tokens ?? null;
  const cachedTokens =
    rawUsage.prompt_tokens_details?.cached_tokens ??
    rawUsage.input_tokens_details?.cached_tokens ??
    rawUsage.prompt_cache_hit_tokens ??
    rawUsage.cache_read_input_tokens ??
    0;
  return {
    inputTokens: inputTokens != null ? Number(inputTokens) : null,
    outputTokens: outputTokens != null ? Number(outputTokens) : null,
    cachedTokens: Number(cachedTokens || 0),
    cacheCreationTokens:
      rawUsage.cache_creation_input_tokens != null ? Number(rawUsage.cache_creation_input_tokens) : null,
    reasoningTokens,
  };
}

function parseJsonResponsePayload(data, protocol) {
  let text = '';
  let thinkingText = '';
  let thinkingSignature = '';
  let redactedThinking = false;
  const responseModel = data.model || null;
  const responseId = data.id || null;
  const systemFingerprint = typeof data.system_fingerprint === 'string' ? data.system_fingerprint : null;
  let echoInstructions = null;
  let echoTools = null;

  if (protocol === 'anthropic') {
    const blocks = Array.isArray(data.content) ? data.content : [];
    for (const b of blocks) {
      if (b?.type === 'text' && typeof b.text === 'string') {
        text += b.text;
      } else if (b?.type === 'thinking') {
        if (typeof b.thinking === 'string') thinkingText += b.thinking;
        if (typeof b.signature === 'string' && b.signature.length > 0) thinkingSignature += b.signature;
      } else if (b?.type === 'redacted_thinking') {
        redactedThinking = true;
      }
    }
  } else if (protocol === 'openai-responses') {
    const hasDirectOutputText = typeof data.output_text === 'string' && data.output_text.length > 0;
    if (hasDirectOutputText) {
      text = data.output_text;
    }
    if (Array.isArray(data.output)) {
      for (const item of data.output) {
        if (!hasDirectOutputText && item?.type !== 'reasoning' && Array.isArray(item?.content)) {
          for (const c of item.content) {
            if ((c?.type === 'output_text' || c?.type === 'text') && typeof c.text === 'string') {
              text += c.text;
            }
          }
        }
        if (item?.type === 'reasoning') {
          if (Array.isArray(item.summary)) {
            for (const s of item.summary) {
              if (typeof s?.text === 'string') thinkingText += s.text;
            }
          }
          if (Array.isArray(item.content)) {
            for (const c of item.content) {
              if (typeof c?.text === 'string') thinkingText += c.text;
            }
          }
          if (typeof item.encrypted_content === 'string' && item.encrypted_content.length > 0) {
            thinkingSignature = item.encrypted_content;
          }
        }
      }
    }
    if (typeof data.instructions === 'string') echoInstructions = data.instructions;
    if (Array.isArray(data.tools)) echoTools = data.tools;
  } else {
    const msg = data.choices?.[0]?.message;
    if (msg) {
      if (typeof msg.content === 'string') {
        text = msg.content;
      } else if (Array.isArray(msg.content)) {
        for (const part of msg.content) {
          if (typeof part === 'string') text += part;
          else if (part?.type === 'thinking' || part?.type === 'reasoning') {
            thinkingText += String(part.thinking || part.text || '');
          } else if (typeof part?.text === 'string') {
            text += part.text;
          }
        }
      }
      const reason = msg.reasoning_content || msg.reasoning || msg.thinking;
      if (typeof reason === 'string' && reason) thinkingText += reason;
    }
  }

  return {
    text,
    thinkingText,
    thinkingChars: thinkingText.length,
    thinkingSignature: thinkingSignature || null,
    thinkingSigPresent: thinkingSignature.length >= 16 || redactedThinking,
    redactedThinking,
    responseModel,
    responseId,
    systemFingerprint,
    echoInstructions,
    echoTools,
    usage: normalizeUsage(data.usage, protocol),
  };
}

export function redactSecretsInText(text, apiKey = '') {
  let out = String(text || '');
  const key = String(apiKey || '').trim();
  if (key.length >= 6) {
    out = out.split(key).join('[REDACTED_KEY]');
  }
  out = out.replace(/\b(sk-[A-Za-z0-9_-]{6})[A-Za-z0-9_-]{4,}\b/g, '$1***');
  out = out.replace(/(Bearer\s+)[A-Za-z0-9._-]{8,}/gi, '$1[REDACTED]');
  return out;
}

function createStructuredHttpError(status, url, errBody, safeHeaders, apiKey = '') {
  const classified = classifyHttpError(status, errBody, safeHeaders);
  const channel = classifyChannelSignature({ headers: safeHeaders });
  const sanitizedSnippet = redactSecretsInText(errBody, apiKey).slice(0, 300);
  const err = new Error(`HTTP ${status} [${classified.errorKind}] from ${url}: ${sanitizedSnippet}`);
  err.httpStatus = status;
  err.errorKind = classified.errorKind;
  err.hint = classified.hint;
  err.responseHeaders = safeHeaders;
  err.upstreamChannel = channel;
  return err;
}

export async function callLlm({
  baseUrl,
  apiKey,
  protocol,
  model,
  system = '',
  userPrompt = '',
  messages,
  imageBase64,
  imageMediaType = 'image/png',
  thinking,
  stream = false,
  maxTokens = 1024,
  temperature,
  enableAnthropicCacheControl = false,
  tools,
  extraHeaders,
  disableCompatRetry = false,
  timeoutMs = 90000,
}) {
  const url = buildEndpointUrl(baseUrl, protocol);
  const headers = {
    ...buildHeaders(apiKey, protocol),
    ...(extraHeaders && typeof extraHeaders === 'object' ? extraHeaders : {}),
  };
  let payload = buildPayload({
    protocol,
    model,
    system,
    userPrompt,
    messages,
    imageBase64,
    imageMediaType,
    thinking,
    stream,
    maxTokens,
    temperature,
    enableAnthropicCacheControl,
    tools,
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = performance.now();

  try {
    let compatRetried = false;
    const triedBodies = new Set([JSON.stringify(payload)]);
    let resp = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    // Up to 2 automatic HTTP 400 parameter-compatibility retries unless disabled (e.g. signature tamper check)
    if (!disableCompatRetry) {
      for (let attempt = 0; attempt < 2 && resp.status === 400; attempt += 1) {
        const errBody = await resp.text().catch(() => '');
        const nextPayload = buildCompat400Body(payload, errBody, protocol);
        const nextSerialized = nextPayload ? JSON.stringify(nextPayload) : null;
        if (!nextPayload || triedBodies.has(nextSerialized)) {
          throw createStructuredHttpError(resp.status, url, errBody, extractSafeResponseHeaders(resp.headers), apiKey);
        }
        triedBodies.add(nextSerialized);
        payload = nextPayload;
        compatRetried = true;
        resp = await fetch(url, {
          method: 'POST',
          headers,
          body: nextSerialized,
          signal: controller.signal,
        });
      }
    }

    const safeHeaders = extractSafeResponseHeaders(resp.headers);

    if (!resp.ok) {
      const errBody = await resp.text().catch(() => '');
      throw createStructuredHttpError(resp.status, url, errBody, safeHeaders, apiKey);
    }

    if (!stream) {
      const data = await resp.json();
      const totalMs = Math.round(performance.now() - startedAt);
      const parsed = parseJsonResponsePayload(data, protocol);
      const upstreamChannel = classifyChannelSignature({
        headers: safeHeaders,
        responseId: parsed.responseId,
        responseModel: parsed.responseModel,
        systemFingerprint: parsed.systemFingerprint,
      });

      return {
        ok: true,
        text: parsed.text,
        thinkingText: parsed.thinkingText,
        thinkingChars: parsed.thinkingChars,
        thinkingSignature: parsed.thinkingSignature,
        thinkingSigPresent: parsed.thinkingSigPresent,
        redactedThinking: parsed.redactedThinking,
        totalMs,
        ttftMs: totalMs,
        chunkCount: 1,
        fakeStreamSuspect: false,
        responseModel: parsed.responseModel,
        responseId: parsed.responseId,
        systemFingerprint: parsed.systemFingerprint,
        usage: parsed.usage,
        echoInstructions: parsed.echoInstructions,
        echoTools: parsed.echoTools,
        responseHeaders: safeHeaders,
        upstreamChannel,
        compatRetried,
      };
    }

    // Streaming SSE parser (with non-SSE JSON fallback)
    if (!resp.body || typeof resp.body.getReader !== 'function') {
      throw createStructuredHttpError(resp.status, url, 'Empty streaming response body', safeHeaders, apiKey);
    }
    const reader = resp.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let rawFallback = '';
    let sawSseData = false;
    let text = '';
    let thinkingText = '';
    let thinkingSignature = '';
    let redactedThinking = false;
    let firstTokenAt = null;
    let chunkCount = 0;
    let visibleChunkCount = 0;
    let maxChunkChars = 0;
    let responseModel = null;
    let responseId = null;
    let systemFingerprint = null;
    let rawUsage = null;
    let echoInstructions = null;
    let echoTools = null;

    const processLine = (line) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) return;
      sawSseData = true;
      const dataStr = trimmed.slice(5).trim();
      if (!dataStr || dataStr === '[DONE]') return;
      let evt;
      try {
        evt = JSON.parse(dataStr);
      } catch {
        return;
      }

      if (evt.model && !responseModel) responseModel = evt.model;
      if (evt.id && !responseId) responseId = evt.id;
      if (typeof evt.system_fingerprint === 'string' && !systemFingerprint) {
        systemFingerprint = evt.system_fingerprint;
      }

      if (protocol === 'anthropic') {
        if (evt.type === 'message_start' && evt.message) {
          if (evt.message.model) responseModel = evt.message.model;
          if (evt.message.id) responseId = evt.message.id;
          if (evt.message.usage) rawUsage = { ...(rawUsage || {}), ...evt.message.usage };
        }
        if (evt.type === 'content_block_start') {
          if (evt.content_block?.type === 'redacted_thinking') {
            redactedThinking = true;
            if (firstTokenAt === null) firstTokenAt = performance.now();
          } else if (
            evt.content_block?.type === 'thinking' &&
            typeof evt.content_block.signature === 'string' &&
            evt.content_block.signature.length > 0
          ) {
            thinkingSignature += evt.content_block.signature;
          }
        }
        if (evt.type === 'content_block_delta') {
          if (evt.delta?.type === 'text_delta' && evt.delta.text) {
            const delta = evt.delta.text;
            if (firstTokenAt === null) firstTokenAt = performance.now();
            chunkCount += 1;
            visibleChunkCount += 1;
            if (delta.length > maxChunkChars) maxChunkChars = delta.length;
            text += delta;
          } else if (evt.delta?.type === 'thinking_delta' && evt.delta.thinking) {
            if (firstTokenAt === null) firstTokenAt = performance.now();
            chunkCount += 1;
            thinkingText += evt.delta.thinking;
          } else if (evt.delta?.type === 'signature_delta' && typeof evt.delta.signature === 'string') {
            thinkingSignature += evt.delta.signature;
          }
        }
        if (evt.type === 'message_delta' && evt.usage) {
          rawUsage = { ...(rawUsage || {}), ...evt.usage };
        }
      } else if (protocol === 'openai-responses') {
        if (evt.response) {
          if (evt.response.model) responseModel = evt.response.model;
          if (evt.response.id) responseId = evt.response.id;
          if (typeof evt.response.instructions === 'string') echoInstructions = evt.response.instructions;
          if (Array.isArray(evt.response.tools)) echoTools = evt.response.tools;
          if (evt.response.usage) rawUsage = evt.response.usage;
          if (evt.type === 'response.completed') {
            const completedParsed = parseJsonResponsePayload(evt.response, 'openai-responses');
            if (!text && completedParsed.text) text = completedParsed.text;
            if (!thinkingText && completedParsed.thinkingText) thinkingText = completedParsed.thinkingText;
            if (completedParsed.thinkingSignature && !thinkingSignature) {
              thinkingSignature = completedParsed.thinkingSignature;
            } else if (completedParsed.thinkingSigPresent && !thinkingSignature) {
              thinkingSignature = 'encrypted_reasoning_present';
            }
          }
        }
        if (evt.type === 'response.output_text.delta' && typeof evt.delta === 'string' && evt.delta) {
          if (firstTokenAt === null) firstTokenAt = performance.now();
          chunkCount += 1;
          visibleChunkCount += 1;
          if (evt.delta.length > maxChunkChars) maxChunkChars = evt.delta.length;
          text += evt.delta;
        } else if (
          (evt.type === 'response.reasoning_summary_text.delta' || evt.type === 'response.reasoning_text.delta') &&
          typeof evt.delta === 'string' &&
          evt.delta
        ) {
          if (firstTokenAt === null) firstTokenAt = performance.now();
          chunkCount += 1;
          thinkingText += evt.delta;
        }
      } else {
        const deltaObj = evt.choices?.[0]?.delta;
        if (deltaObj) {
          const content = deltaObj.content;
          if (typeof content === 'string' && content.length > 0) {
            if (firstTokenAt === null) firstTokenAt = performance.now();
            chunkCount += 1;
            visibleChunkCount += 1;
            if (content.length > maxChunkChars) maxChunkChars = content.length;
            text += content;
          } else if (Array.isArray(content)) {
            for (const part of content) {
              if (part && typeof part === 'object' && (part.type === 'thinking' || part.type === 'reasoning')) {
                const rTxt = String(part.thinking || part.text || '');
                if (rTxt.length > 0) {
                  if (firstTokenAt === null) firstTokenAt = performance.now();
                  chunkCount += 1;
                  thinkingText += rTxt;
                }
              } else {
                const txt = typeof part === 'string' ? part : part?.text;
                if (typeof txt === 'string' && txt.length > 0) {
                  if (firstTokenAt === null) firstTokenAt = performance.now();
                  chunkCount += 1;
                  visibleChunkCount += 1;
                  if (txt.length > maxChunkChars) maxChunkChars = txt.length;
                  text += txt;
                }
              }
            }
          }
          const deltaReason = deltaObj.reasoning_content || deltaObj.reasoning || deltaObj.thinking;
          if (typeof deltaReason === 'string' && deltaReason.length > 0) {
            if (firstTokenAt === null) firstTokenAt = performance.now();
            chunkCount += 1;
            thinkingText += deltaReason;
          }
        }
        if (evt.usage) rawUsage = evt.usage;
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        const tail = decoder.decode();
        if (!sawSseData && rawFallback.length < 262144 && tail) rawFallback += tail;
        buffer += tail;
        if (buffer.trim()) processLine(buffer);
        break;
      }
      const decoded = decoder.decode(value, { stream: true });
      if (!sawSseData && rawFallback.length < 262144) rawFallback += decoded;
      buffer += decoded;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';
      for (const line of lines) processLine(line);
    }

    let usage = normalizeUsage(rawUsage, protocol);
    let thinkingSigPresent = thinkingSignature.length >= 16 || redactedThinking;

    // Fallback when an upstream proxy ignores stream=true and returns a single JSON response body
    if (!sawSseData && !text && !thinkingText && rawFallback.trim().startsWith('{')) {
      try {
        const data = JSON.parse(rawFallback.trim());
        const parsed = parseJsonResponsePayload(data, protocol);
        text = parsed.text;
        thinkingText = parsed.thinkingText;
        thinkingSignature = parsed.thinkingSignature || thinkingSignature;
        thinkingSigPresent = parsed.thinkingSigPresent;
        redactedThinking = parsed.redactedThinking;
        responseModel = parsed.responseModel || responseModel;
        responseId = parsed.responseId || responseId;
        systemFingerprint = parsed.systemFingerprint || systemFingerprint;
        echoInstructions = parsed.echoInstructions ?? echoInstructions;
        echoTools = parsed.echoTools ?? echoTools;
        usage = parsed.usage;
        if (text || thinkingText) {
          chunkCount = 1;
          visibleChunkCount = text ? 1 : 0;
          maxChunkChars = text.length;
        }
      } catch {
        // Ignore unparseable fallback
      }
    }

    const totalMs = Math.round(performance.now() - startedAt);
    const ttftMs = firstTokenAt !== null ? Math.round(firstTokenAt - startedAt) : totalMs;
    const decodeMs = Math.max(1, totalMs - ttftMs);
    const fakeStreamSuspect =
      text.length >= 160 &&
      (visibleChunkCount <= 2 || (maxChunkChars / text.length >= 0.85 && decodeMs < 120));

    const upstreamChannel = classifyChannelSignature({
      headers: safeHeaders,
      responseId,
      responseModel,
      systemFingerprint,
    });

    return {
      ok: true,
      text,
      thinkingText,
      thinkingChars: thinkingText.length,
      thinkingSignature: thinkingSignature || null,
      thinkingSigPresent,
      redactedThinking,
      totalMs,
      ttftMs,
      decodeMs,
      chunkCount,
      fakeStreamSuspect,
      responseModel,
      responseId,
      systemFingerprint,
      usage,
      echoInstructions,
      echoTools,
      responseHeaders: safeHeaders,
      upstreamChannel,
      compatRetried,
    };
  } finally {
    clearTimeout(timer);
  }
}
