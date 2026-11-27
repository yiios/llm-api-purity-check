/**
 * Zero-dependency LLM API client supporting:
 * - openai-chat      (/v1/chat/completions)
 * - openai-responses (/v1/responses)
 * - anthropic        (/v1/messages)
 *
 * Captures real streaming TTFT, chunk cadence, fake-stream heuristics,
 * response.model / ID metadata, cache usage fields, and /v1/responses echo fields.
 */

export function inferProtocol(model, explicitProtocol) {
  if (explicitProtocol) {
    const p = explicitProtocol.trim().toLowerCase();
    if (['openai-chat', 'openai_chat', 'chat'].includes(p)) return 'openai-chat';
    if (['openai-responses', 'openai_responses', 'responses'].includes(p)) return 'openai-responses';
    if (['anthropic', 'anthropic-messages', 'anthropic_messages', 'claude'].includes(p)) return 'anthropic';
    throw new Error(`Unsupported --protocol "${explicitProtocol}". Use: openai-chat | openai-responses | anthropic`);
  }
  const m = String(model || '').toLowerCase();
  if (/claude|opus|sonnet|haiku|fable/.test(m)) return 'anthropic';
  return 'openai-chat';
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

function buildPayload({
  protocol,
  model,
  system,
  userPrompt,
  stream,
  maxTokens,
  temperature,
  enableAnthropicCacheControl,
  tools,
}) {
  if (protocol === 'anthropic') {
    const body = {
      model,
      max_tokens: maxTokens,
      stream: Boolean(stream),
      messages: [{ role: 'user', content: userPrompt }],
    };
    if (typeof temperature === 'number') body.temperature = temperature;
    if (system) {
      body.system = enableAnthropicCacheControl
        ? [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }]
        : system;
    }
    if (tools && tools.length > 0) body.tools = tools;
    return body;
  }

  if (protocol === 'openai-responses') {
    const body = {
      model,
      input: userPrompt,
      max_output_tokens: maxTokens,
      stream: Boolean(stream),
    };
    if (system) body.instructions = system;
    if (typeof temperature === 'number') body.temperature = temperature;
    if (tools && tools.length > 0) body.tools = tools;
    return body;
  }

  const messages = [];
  if (system) messages.push({ role: 'system', content: system });
  messages.push({ role: 'user', content: userPrompt });
  const body = {
    model,
    messages,
    max_tokens: maxTokens,
    stream: Boolean(stream),
  };
  if (stream) body.stream_options = { include_usage: true };
  if (typeof temperature === 'number') body.temperature = temperature;
  if (tools && tools.length > 0) body.tools = tools;
  return body;
}

function normalizeUsage(rawUsage, protocol) {
  if (!rawUsage || typeof rawUsage !== 'object') {
    return { inputTokens: null, outputTokens: null, cachedTokens: null, cacheCreationTokens: null };
  }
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
    };
  }
  const inputTokens = rawUsage.prompt_tokens ?? rawUsage.input_tokens ?? null;
  const outputTokens = rawUsage.completion_tokens ?? rawUsage.output_tokens ?? null;
  const cachedTokens =
    rawUsage.prompt_tokens_details?.cached_tokens ??
    rawUsage.input_tokens_details?.cached_tokens ??
    rawUsage.cache_read_input_tokens ??
    0;
  return {
    inputTokens: inputTokens != null ? Number(inputTokens) : null,
    outputTokens: outputTokens != null ? Number(outputTokens) : null,
    cachedTokens: Number(cachedTokens || 0),
    cacheCreationTokens: null,
  };
}

export async function callLlm({
  baseUrl,
  apiKey,
  protocol,
  model,
  system = '',
  userPrompt,
  stream = false,
  maxTokens = 1024,
  temperature,
  enableAnthropicCacheControl = false,
  tools,
  extraHeaders,
  timeoutMs = 90000,
}) {
  const url = buildEndpointUrl(baseUrl, protocol);
  const headers = {
    ...buildHeaders(apiKey, protocol),
    ...(extraHeaders && typeof extraHeaders === 'object' ? extraHeaders : {}),
  };
  const payload = buildPayload({
    protocol,
    model,
    system,
    userPrompt,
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
    const resp = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!resp.ok) {
      const errBody = await resp.text().catch(() => '');
      throw new Error(`HTTP ${resp.status} from ${url}: ${errBody.slice(0, 300)}`);
    }

    if (!stream) {
      const data = await resp.json();
      const totalMs = Math.round(performance.now() - startedAt);
      let text = '';
      let responseModel = data.model || null;
      let responseId = data.id || null;
      let echoInstructions = null;
      let echoTools = null;

      if (protocol === 'anthropic') {
        const blocks = Array.isArray(data.content) ? data.content : [];
        text = blocks.filter((b) => b?.type === 'text').map((b) => b.text).join('');
      } else if (protocol === 'openai-responses') {
        if (typeof data.output_text === 'string') {
          text = data.output_text;
        } else if (Array.isArray(data.output)) {
          text = data.output
            .flatMap((o) => (Array.isArray(o.content) ? o.content : []))
            .filter((c) => c?.type === 'output_text' || c?.type === 'text')
            .map((c) => c.text || '')
            .join('');
        }
        if (typeof data.instructions === 'string') echoInstructions = data.instructions;
        if (Array.isArray(data.tools)) echoTools = data.tools;
      } else {
        text = data.choices?.[0]?.message?.content || '';
      }

      return {
        ok: true,
        text,
        totalMs,
        ttftMs: totalMs,
        chunkCount: 1,
        fakeStreamSuspect: false,
        responseModel,
        responseId,
        usage: normalizeUsage(data.usage, protocol),
        echoInstructions,
        echoTools,
      };
    }

    // Streaming SSE parser
    const reader = resp.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let text = '';
    let firstTokenAt = null;
    let chunkCount = 0;
    let maxChunkChars = 0;
    let responseModel = null;
    let responseId = null;
    let rawUsage = null;
    let echoInstructions = null;
    let echoTools = null;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const dataStr = trimmed.slice(5).trim();
        if (!dataStr || dataStr === '[DONE]') continue;
        let evt;
        try {
          evt = JSON.parse(dataStr);
        } catch {
          continue;
        }

        if (evt.model && !responseModel) responseModel = evt.model;
        if (evt.id && !responseId) responseId = evt.id;

        if (protocol === 'anthropic') {
          if (evt.type === 'message_start' && evt.message) {
            if (evt.message.model) responseModel = evt.message.model;
            if (evt.message.id) responseId = evt.message.id;
            if (evt.message.usage) rawUsage = { ...(rawUsage || {}), ...evt.message.usage };
          }
          if (evt.type === 'content_block_delta' && evt.delta?.type === 'text_delta' && evt.delta.text) {
            const delta = evt.delta.text;
            if (firstTokenAt === null) firstTokenAt = performance.now();
            chunkCount += 1;
            if (delta.length > maxChunkChars) maxChunkChars = delta.length;
            text += delta;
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
          }
          if (evt.type === 'response.output_text.delta' && typeof evt.delta === 'string' && evt.delta) {
            if (firstTokenAt === null) firstTokenAt = performance.now();
            chunkCount += 1;
            if (evt.delta.length > maxChunkChars) maxChunkChars = evt.delta.length;
            text += evt.delta;
          }
        } else {
          const delta = evt.choices?.[0]?.delta?.content;
          if (typeof delta === 'string' && delta.length > 0) {
            if (firstTokenAt === null) firstTokenAt = performance.now();
            chunkCount += 1;
            if (delta.length > maxChunkChars) maxChunkChars = delta.length;
            text += delta;
          }
          if (evt.usage) rawUsage = evt.usage;
        }
      }
    }

    const totalMs = Math.round(performance.now() - startedAt);
    const ttftMs = firstTokenAt !== null ? Math.round(firstTokenAt - startedAt) : totalMs;
    const decodeMs = Math.max(1, totalMs - ttftMs);
    // Heuristic: if >= 160 chars arrived in <= 2 chunks or >85% of output dumped in one chunk with near-zero decode time
    const fakeStreamSuspect =
      text.length >= 160 && (chunkCount <= 2 || (maxChunkChars / text.length >= 0.85 && decodeMs < 120));

    return {
      ok: true,
      text,
      totalMs,
      ttftMs,
      decodeMs,
      chunkCount,
      fakeStreamSuspect,
      responseModel,
      responseId,
      usage: normalizeUsage(rawUsage, protocol),
      echoInstructions,
      echoTools,
    };
  } finally {
    clearTimeout(timer);
  }
}
