import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

import {
  CHANNEL_TAXONOMY,
  inferProtocol,
  buildEndpointUrl,
  isModernOpenAiReasoningModel,
  normalizeModelSlug,
  inferCanonicalBankFamily,
  inferCanonicalVendorFamily,
  buildPayload,
  buildCompat400Body,
  extractSafeResponseHeaders,
  classifyChannelSignature,
  detectUpstreamChannel,
  classifyHttpError,
  callLlm,
} from '../src/client.mjs';
import {
  loadFingerprintBank,
  parseModelTraceNumbers,
  attributeFingerprint,
  generateFingerprintChallenges,
  isDegenerateSequence,
  inspectSequenceDegeneracy,
  inferExpectedBankFamily,
  SIBLING_MODEL_GROUPS,
} from '../src/fingerprint.mjs';
import {
  NEUTRAL_PROBE_TOOLS,
  MULTIMODAL_COLORS,
  buildCodebasePrefix,
  buildCodebasePrefixScenario,
  buildMinimalProbeTool,
  getProbeToolName,
  classifyInjectionProbe,
  solveTwoShapePigeonhole,
  buildDynamicPuzzle,
  gradeDynamicPuzzle,
  computeResponsesEchoDiff,
  estimateConservativeMaxTokens,
  evaluateOutputBilling,
  runStreamAndTamperCheck,
  mutateThinkingSignature,
  verifyAnthropicSignatureRoundtrip,
  runSignatureRoundtripCheck,
  generateSolidColorPngBuffer,
  buildMultimodalColorProbe,
  gradeColorReply,
  runMultimodalCheck,
} from '../src/checks.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI_PATH = path.resolve(__dirname, '../bin/cli.mjs');
const BANK_PATH = path.resolve(__dirname, '../data/bank.generated.json');
const SKILL_PATH = path.resolve(__dirname, '../skills/aiapipk-check/SKILL.md');

function seededShuffle(arr, seed = 1337) {
  const out = arr.slice();
  let s = seed >>> 0;
  const next = () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function buildShuffledDrawFromCounts(counts, length = 300, seed = 2026) {
  const total = Math.max(1, counts.reduce((a, b) => a + b, 0));
  const seq = [];
  for (let i = 0; i < counts.length; i += 1) {
    const repeats = Math.max(0, Math.round((counts[i] / total) * length));
    for (let r = 0; r < repeats; r += 1) seq.push(i + 1);
  }
  return seededShuffle(seq, seed);
}

function makeSseResponse(events, headers = {}) {
  const encoder = new TextEncoder();
  const payload = events.map((e) => (typeof e === 'string' ? e : `data: ${JSON.stringify(e)}\n\n`)).join('');
  const stream = new ReadableStream({
    start(controller) {
      // Split into small chunks to simulate real streaming
      const chunkSize = 64;
      for (let i = 0; i < payload.length; i += chunkSize) {
        controller.enqueue(encoder.encode(payload.slice(i, i + chunkSize)));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'content-type': 'text/event-stream', ...headers },
  });
}

test('protocol inference, modern reasoning detection, and endpoint URL building', () => {
  assert.equal(inferProtocol('claude-sonnet-4-5'), 'anthropic');
  assert.equal(inferProtocol('gpt-5'), 'openai-chat');
  assert.equal(inferProtocol('gpt-5', 'openai-responses'), 'openai-responses');
  assert.equal(buildEndpointUrl('https://api.example.com', 'anthropic'), 'https://api.example.com/v1/messages');
  assert.equal(
    buildEndpointUrl('https://api.example.com/v1/', 'openai-chat'),
    'https://api.example.com/v1/chat/completions'
  );
  assert.equal(
    buildEndpointUrl('https://api.example.com/v1', 'openai-responses'),
    'https://api.example.com/v1/responses'
  );

  assert.equal(isModernOpenAiReasoningModel('gpt-5'), true);
  assert.equal(isModernOpenAiReasoningModel('gpt-5.4'), true);
  assert.equal(isModernOpenAiReasoningModel('gpt-6-sol'), true);
  assert.equal(isModernOpenAiReasoningModel('o1-mini'), true);
  assert.equal(isModernOpenAiReasoningModel('o3'), true);
  assert.equal(isModernOpenAiReasoningModel('o4-mini'), true);
  assert.equal(isModernOpenAiReasoningModel('openai/o3-mini'), true);
  assert.equal(isModernOpenAiReasoningModel('gpt-4o'), false);
  assert.equal(isModernOpenAiReasoningModel('gpt-5-chat'), false);
  assert.equal(isModernOpenAiReasoningModel('deepseek-chat'), false);
});

test('payload builder uses max_completion_tokens & omits temperature for modern OpenAI reasoning models', () => {
  const gpt5Payload = buildPayload({
    protocol: 'openai-chat',
    model: 'gpt-5.4',
    system: 'Be concise.',
    userPrompt: 'hello',
    stream: true,
    maxTokens: 512,
    temperature: 0.2,
  });
  assert.equal(gpt5Payload.max_completion_tokens, 512);
  assert.equal('max_tokens' in gpt5Payload, false);
  assert.equal('temperature' in gpt5Payload, false);
  assert.deepEqual(gpt5Payload.stream_options, { include_usage: true });

  const o3Payload = buildPayload({
    protocol: 'openai-chat',
    model: 'o3-mini',
    userPrompt: 'hello',
    stream: false,
    maxTokens: 256,
    temperature: 0,
  });
  assert.equal(o3Payload.max_completion_tokens, 256);
  assert.equal('temperature' in o3Payload, false);

  const gpt4Payload = buildPayload({
    protocol: 'openai-chat',
    model: 'gpt-4o',
    userPrompt: 'hello',
    stream: false,
    maxTokens: 256,
    temperature: 0.2,
  });
  assert.equal(gpt4Payload.max_tokens, 256);
  assert.equal('max_completion_tokens' in gpt4Payload, false);
  assert.equal(gpt4Payload.temperature, 0.2);

  // /v1/responses enforces minimum max_output_tokens >= 16 and omits temperature for GPT-5
  const respPayload = buildPayload({
    protocol: 'openai-responses',
    model: 'gpt-5',
    userPrompt: 'a',
    stream: false,
    maxTokens: 8,
    temperature: 0,
  });
  assert.equal(respPayload.max_output_tokens, 16);
  assert.equal('temperature' in respPayload, false);
});

test('HTTP 400 compatibility builder and callLlm automatic parameter downgrade retry', async () => {
  // Real OpenAI error mentioning both max_tokens and max_completion_tokens -> swaps token field & drops temperature, PRESERVES stream_options!
  const swappedToCompletion = buildCompat400Body(
    { model: 'custom-o3', messages: [], max_tokens: 420, temperature: 0.2, stream: true, stream_options: { include_usage: true } },
    "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.",
    'openai-chat'
  );
  assert.equal(swappedToCompletion.max_completion_tokens, 420);
  assert.equal('max_tokens' in swappedToCompletion, false);
  assert.equal('temperature' in swappedToCompletion, false);
  assert.deepEqual(swappedToCompletion.stream_options, { include_usage: true });

  // Temperature-only 400 error -> drops temperature, PRESERVES stream_options and max_tokens!
  const tempOnlyDowngrade = buildCompat400Body(
    { model: 'custom-reasoner', messages: [], max_tokens: 420, temperature: 0.2, stream: true, stream_options: { include_usage: true } },
    "Unsupported value: 'temperature' does not support 0.2 with this model. Only the default (1) value is supported.",
    'openai-chat'
  );
  assert.equal('temperature' in tempOnlyDowngrade, false);
  assert.equal(tempOnlyDowngrade.max_tokens, 420);
  assert.deepEqual(tempOnlyDowngrade.stream_options, { include_usage: true });

  // Stream-options 400 error -> drops stream_options, preserves max_completion_tokens
  const streamOptsDowngrade = buildCompat400Body(
    { model: 'gpt-5', messages: [], max_completion_tokens: 420, stream: true, stream_options: { include_usage: true } },
    'extra_forbidden: stream_options is not supported',
    'openai-chat'
  );
  assert.equal('stream_options' in streamOptsDowngrade, false);
  assert.equal(streamOptsDowngrade.max_completion_tokens, 420);

  // Legacy relay rejecting max_completion_tokens
  const swappedToLegacy = buildCompat400Body(
    { model: 'gpt-5', messages: [], max_completion_tokens: 420, stream: false },
    'Unrecognized request argument supplied: max_completion_tokens',
    'openai-chat'
  );
  assert.equal(swappedToLegacy.max_tokens, 420);
  assert.equal('max_completion_tokens' in swappedToLegacy, false);

  // Non-parameter 400 (model not found) must not trigger retry
  assert.equal(
    buildCompat400Body({ model: 'missing-model', messages: [], max_tokens: 100 }, 'model not found', 'openai-chat'),
    null
  );

  // End-to-end callLlm 2-step 400 retry via mocked globalThis.fetch (stream=true -> drops stream_options -> swaps max_completion_tokens -> max_tokens)
  const origFetch = globalThis.fetch;
  const seenBodies = [];
  try {
    globalThis.fetch = async (_url, init) => {
      const parsed = JSON.parse(init.body);
      seenBodies.push(parsed);
      if (seenBodies.length === 1) {
        return new Response(JSON.stringify({ error: { message: 'extra_forbidden: stream_options not allowed' } }), {
          status: 400,
        });
      }
      if (seenBodies.length === 2) {
        return new Response(JSON.stringify({ error: { message: 'unsupported parameter: max_completion_tokens' } }), {
          status: 400,
        });
      }
      return makeSseResponse(
        [
          { id: 'chatcmpl-retry-ok', model: 'gpt-5', choices: [{ delta: { content: 'OK after compat retry' } }] },
          {
            id: 'chatcmpl-retry-ok',
            model: 'gpt-5',
            choices: [],
            usage: {
              prompt_tokens: 12,
              completion_tokens: 120,
              completion_tokens_details: { reasoning_tokens: 100 },
            },
          },
          'data: [DONE]\n\n',
        ],
        { 'x-oneapi-request-id': 'req-123' }
      );
    };

    const res = await callLlm({
      baseUrl: 'https://relay.example.com',
      apiKey: 'sk-test',
      protocol: 'openai-chat',
      model: 'gpt-5',
      userPrompt: 'hi',
      stream: true,
      maxTokens: 256,
    });
    assert.equal(res.ok, true);
    assert.equal(res.compatRetried, true);
    assert.equal(res.text, 'OK after compat retry');
    assert.equal(res.usage.reasoningTokens, 100);
    assert.equal(res.upstreamChannel.channel, 'one_api');
    assert.equal(seenBodies.length, 3);
    assert.equal(seenBodies[0].max_completion_tokens, 256);
    assert.deepEqual(seenBodies[0].stream_options, { include_usage: true });
    assert.equal('stream_options' in seenBodies[1], false);
    assert.equal(seenBodies[1].max_completion_tokens, 256);
    assert.equal(seenBodies[2].max_tokens, 256);
    assert.equal('max_completion_tokens' in seenBodies[2], false);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('streaming extraction captures reasoning_content, thinking_delta, signature_delta, and reasoning_tokens', async () => {
  const origFetch = globalThis.fetch;
  try {
    // 1. OpenAI/DeepSeek streaming with reasoning_content + completion_tokens_details.reasoning_tokens
    globalThis.fetch = async () =>
      makeSseResponse(
        [
          { id: 'ds-1', model: 'deepseek-reasoner', choices: [{ delta: { reasoning_content: 'Step 1: analyze ' } }] },
          { id: 'ds-1', model: 'deepseek-reasoner', choices: [{ delta: { reasoning_content: 'HTTP/2 frames.' } }] },
          { id: 'ds-1', model: 'deepseek-reasoner', choices: [{ delta: { content: 'HTTP/2 ' } }] },
          { id: 'ds-1', model: 'deepseek-reasoner', choices: [{ delta: { content: 'multiplexing works.' } }] },
          {
            id: 'ds-1',
            model: 'deepseek-reasoner',
            choices: [],
            usage: {
              prompt_tokens: 40,
              completion_tokens: 620,
              prompt_cache_hit_tokens: 30,
              completion_tokens_details: { reasoning_tokens: 580 },
            },
          },
          'data: [DONE]\n\n',
        ],
        { 'x-ds-trace-id': 'ds-trace-999' }
      );

    const dsRes = await callLlm({
      baseUrl: 'https://api.deepseek.com',
      apiKey: 'sk-test',
      protocol: 'openai-chat',
      model: 'deepseek-reasoner',
      userPrompt: 'explain',
      stream: true,
    });
    assert.equal(dsRes.text, 'HTTP/2 multiplexing works.');
    assert.equal(dsRes.thinkingChars, 'Step 1: analyze HTTP/2 frames.'.length);
    assert.equal(dsRes.usage.reasoningTokens, 580);
    assert.equal(dsRes.usage.cachedTokens, 30);
    assert.equal(dsRes.upstreamChannel.channel, 'deepseek_official');

    // 2. Anthropic streaming with thinking_delta + split signature_delta + text_delta
    globalThis.fetch = async () =>
      makeSseResponse(
        [
          {
            type: 'message_start',
            message: { id: 'msg_01abc', model: 'claude-opus-4-6', usage: { input_tokens: 50, output_tokens: 1 } },
          },
          { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'Reasoning summary...' } },
          { type: 'content_block_delta', delta: { type: 'signature_delta', signature: 'ErUBCkYIARgCIkA1' } },
          { type: 'content_block_delta', delta: { type: 'signature_delta', signature: '234567890abcdef' } },
          { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Final answer.' } },
          { type: 'message_delta', usage: { output_tokens: 540 } },
        ],
        { 'anthropic-organization-id': 'org_test', 'anthropic-ratelimit-tokens-limit': '400000' }
      );

    const claudeRes = await callLlm({
      baseUrl: 'https://api.anthropic.com',
      apiKey: 'sk-ant',
      protocol: 'anthropic',
      model: 'claude-opus-4-6',
      userPrompt: 'explain',
      stream: true,
    });
    assert.equal(claudeRes.text, 'Final answer.');
    assert.equal(claudeRes.thinkingChars, 'Reasoning summary...'.length);
    assert.equal(claudeRes.thinkingSigPresent, true);
    assert.equal(claudeRes.usage.outputTokens, 540);
    assert.equal(claudeRes.upstreamChannel.channel, 'anthropic_official');
    assert.equal(claudeRes.responseHeaders['anthropic-ratelimit-tokens-limit'], '400000');

    // 3. OpenAI Responses streaming: visible text deltas + response.completed carrying reasoning summary & encrypted_content
    globalThis.fetch = async () =>
      makeSseResponse(
        [
          { type: 'response.output_text.delta', delta: 'Hello ' },
          { type: 'response.output_text.delta', delta: 'Responses!' },
          {
            type: 'response.completed',
            response: {
              id: 'resp_01',
              model: 'gpt-5',
              instructions: 'Be concise.',
              tools: [],
              output: [
                {
                  type: 'reasoning',
                  summary: [{ type: 'summary_text', text: 'Completed reasoning summary' }],
                  encrypted_content: 'gAAAAABpEncryptedReasoningSignatureBlob0123456789',
                },
                {
                  type: 'message',
                  content: [{ type: 'output_text', text: 'Hello Responses!' }],
                },
              ],
              usage: {
                input_tokens: 20,
                output_tokens: 400,
                input_tokens_details: { cached_tokens: 10 },
                output_tokens_details: { reasoning_tokens: 380 },
              },
            },
          },
        ],
        { 'openai-processing-ms': '320' }
      );

    const respApiRes = await callLlm({
      baseUrl: 'https://api.openai.com',
      apiKey: 'sk-test',
      protocol: 'openai-responses',
      model: 'gpt-5',
      system: 'Be concise.',
      userPrompt: 'hi',
      stream: true,
    });
    assert.equal(respApiRes.text, 'Hello Responses!');
    assert.equal(respApiRes.thinkingChars, 'Completed reasoning summary'.length);
    assert.equal(respApiRes.thinkingSigPresent, true);
    assert.equal(respApiRes.usage.reasoningTokens, 380);
    assert.equal(respApiRes.usage.cachedTokens, 10);
    assert.equal(respApiRes.echoInstructions, 'Be concise.');
    assert.equal(respApiRes.upstreamChannel.channel, 'openai_official');

    // 3b. Streaming openai-chat array delta.content splits thinking/reasoning blocks from visible text
    globalThis.fetch = async () =>
      makeSseResponse([
        {
          id: 'chat-arr-1',
          model: 'custom-thinker',
          choices: [
            {
              delta: {
                content: [
                  { type: 'thinking', thinking: 'Hidden chain of thought. ' },
                  { type: 'reasoning', text: 'More internal steps.' },
                  { type: 'text', text: 'Visible answer only.' },
                ],
              },
            },
          ],
        },
        'data: [DONE]\n\n',
      ]);

    const arrStreamRes = await callLlm({
      baseUrl: 'https://relay.example.com',
      apiKey: 'sk-test',
      protocol: 'openai-chat',
      model: 'custom-thinker',
      userPrompt: 'hi',
      stream: true,
    });
    assert.equal(arrStreamRes.text, 'Visible answer only.');
    assert.equal(arrStreamRes.thinkingText, 'Hidden chain of thought. More internal steps.');
    assert.equal(arrStreamRes.thinkingChars, 'Hidden chain of thought. More internal steps.'.length);

    // 4. Non-SSE JSON fallback when upstream ignores stream=true
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          id: 'msg_fallback',
          model: 'claude-opus-4-6',
          content: [
            { type: 'thinking', thinking: 'Internal step', signature: 'sig_non_sse_0123456789abcdef' },
            { type: 'text', text: 'Fallback plain JSON reply' },
          ],
          usage: { input_tokens: 30, output_tokens: 200 },
        }),
        { status: 200, headers: { 'content-type': 'application/json', 'x-litellm-call-id': 'litellm-9' } }
      );

    const fallbackRes = await callLlm({
      baseUrl: 'https://proxy.example.com',
      apiKey: 'sk-test',
      protocol: 'anthropic',
      model: 'claude-opus-4-6',
      userPrompt: 'hi',
      stream: true,
    });
    assert.equal(fallbackRes.text, 'Fallback plain JSON reply');
    assert.equal(fallbackRes.thinkingChars, 'Internal step'.length);
    assert.equal(fallbackRes.thinkingSigPresent, true);
    assert.equal(fallbackRes.upstreamChannel.channel, 'litellm');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('16-channel upstream signature classifier & sensitive header stripping', () => {
  assert.equal(CHANNEL_TAXONOMY.length, 16);

  const safe = extractSafeResponseHeaders({
    Authorization: 'Bearer sk-secret',
    'x-api-key': 'sk-secret-2',
    'set-cookie': 'sid=abc',
    'x-access-token': 'tok-123',
    'x-amzn-requestid': 'amzn-req-1',
    'x-amzn-bedrock-input-token-count': '42',
    'cf-aig-cache-status': 'HIT',
    'x-dashscope-request-id': 'ds-req-1',
    'x-tt-logid': 'ark-log-1',
  });
  assert.equal('authorization' in safe, false);
  assert.equal('x-api-key' in safe, false);
  assert.equal('set-cookie' in safe, false);
  assert.equal('x-access-token' in safe, false);
  assert.equal(safe['x-amzn-requestid'], 'amzn-req-1');
  assert.equal(safe['x-amzn-bedrock-input-token-count'], '42');
  assert.equal(safe['cf-aig-cache-status'], 'HIT');
  assert.equal(safe['x-dashscope-request-id'], 'ds-req-1');
  assert.equal(safe['x-tt-logid'], 'ark-log-1');

  const cases = [
    [{ headers: { 'cf-aig-cache-status': 'MISS' } }, 'cf_ai_gateway'],
    [{ headers: { 'x-openrouter-provider': 'Anthropic' } }, 'openrouter'],
    [{ headers: { 'x-litellm-call-id': 'call-1' } }, 'litellm'],
    [{ headers: { 'new-api-request-id': 'na-1' } }, 'new_api'],
    [{ headers: { 'x-oneapi-request-id': 'oa-1' } }, 'one_api'],
    [{ headers: { 'x-amzn-requestid': '123' } }, 'aws_bedrock'],
    [{ headers: { 'x-goog-api-client': 'gl-node/20' } }, 'gcp_vertex'],
    [{ headers: { 'apim-request-id': 'az-1', 'x-ms-region': 'eastus' } }, 'azure_openai'],
    [{ headers: { 'anthropic-organization-id': 'org_1' } }, 'anthropic_official'],
    [{ headers: { 'openai-processing-ms': '410' } }, 'openai_official'],
    [{ headers: { 'x-ds-trace-id': 'ds-1' } }, 'deepseek_official'],
    [{ headers: { 'x-dashscope-request-id': 'dash-1' } }, 'dashscope'],
    [{ headers: { 'x-tt-logid': '20261201abc' } }, 'volcengine_ark'],
    [{ headers: { 'x-groq-id': 'req_groq_1' } }, 'groq'],
    [{ headers: { 'x-together-request-id': 'tog-1' } }, 'together_ai'],
    [{ headers: { 'x-siliconcloud-trace-id': 'sf-1' } }, 'siliconflow'],
  ];

  const seenChannels = new Set();
  for (const [input, expected] of cases) {
    const res = classifyChannelSignature(input);
    assert.equal(res.channel, expected);
    assert.equal(res.confidence, 'high');
    assert.ok(res.signals.length > 0);
    seenChannels.add(res.channel);
  }
  assert.equal(seenChannels.size, 16);

  const unknownRes = detectUpstreamChannel({ headers: { server: 'nginx' } });
  assert.equal(unknownRes.channel, 'unknown');
  assert.equal(unknownRes.confidence, 'none');
});

test('unified model ID normalization strips cloud/relay prefixes & suffixes and prevents cross-tier collisions', () => {
  assert.equal(normalizeModelSlug('us.anthropic.claude-sonnet-4-6-20260217-v1:0'), 'claude-sonnet-4-6');
  assert.equal(normalizeModelSlug('eu.anthropic.claude-opus-4-6-v1:0'), 'claude-opus-4-6');
  assert.equal(normalizeModelSlug('global.anthropic.claude-haiku-4-5-20251001-v1:0'), 'claude-haiku-4-5');
  assert.equal(normalizeModelSlug('[官转]claude-sonnet-4-6:thinking'), 'claude-sonnet-4-6');
  assert.equal(normalizeModelSlug('【逆向】bedrock/us.anthropic.claude-opus-4-6-v1:0:free'), 'claude-opus-4-6');
  assert.equal(normalizeModelSlug('vertex_ai/claude-opus-4-6@20260205'), 'claude-opus-4-6');
  assert.equal(normalizeModelSlug('openrouter/deepseek/deepseek-v4.1-flash-0910:free'), 'deepseek-v4-1-flash-0910');
  assert.equal(normalizeModelSlug('dashscope/qwen4-max'), 'qwen4-max');
  assert.equal(normalizeModelSlug('azure/gpt-5.4-latest'), 'gpt-5-4');
  assert.equal(normalizeModelSlug('glm-5.3-flash'), 'glm-5-3-flash');

  assert.equal(inferProtocol('[官转]us.anthropic.claude-sonnet-4-6-v1:0'), 'anthropic');
  assert.equal(isModernOpenAiReasoningModel('[官转]openai/gpt-5.4:thinking'), true);
  assert.equal(inferCanonicalBankFamily('[官转]us.anthropic.claude-opus-4-6-v1:0'), 'claude');
  assert.equal(inferCanonicalBankFamily('dashscope/qwen4-max'), 'qwen');
  assert.equal(inferCanonicalBankFamily('x-ai/grok-4'), null);
  assert.equal(inferCanonicalVendorFamily('x-ai/grok-4'), 'grok');
  assert.equal(inferCanonicalVendorFamily('meta-llama/llama-4-maverick'), 'llama');

  // Verify relay-prefixed claimed model resolves accurately against the 38-model bank
  const bank = loadFingerprintBank();
  const sonnetRef = bank.models.find((m) => m.id === 'claude-sonnet-4-6');
  const outputs = [11, 22, 33].map((seed) => {
    const seq = buildShuffledDrawFromCounts(sonnetRef.counts, 320, seed);
    return { text: seq.join(', '), expectedCount: seq.length };
  });
  const prefixedRes = attributeFingerprint(outputs, '[官转]us.anthropic.claude-sonnet-4-6-20260217-v1:0:thinking');
  assert.equal(prefixedRes.claimedInBank, true);
  assert.equal(prefixedRes.claimedCanonicalId, 'claude-sonnet-4-6');
  assert.equal(prefixedRes.claimedMatchStatus, 'matched');

  // Ensure strict loose matching never lets an unbanked tier like gpt-5.4-mini falsely match gpt-5.4
  const nonBankedTier = attributeFingerprint(outputs, 'gpt-5.4-mini');
  assert.equal(nonBankedTier.claimedInBank, false);
});

test('structured HTTP error classification distinguishes auth, model, quota, rate limit, and WAF', async () => {
  assert.equal(classifyHttpError(401, '{"error":"invalid_api_key"}').errorKind, 'auth_error');
  assert.equal(classifyHttpError(404, '{"error":"model_not_found"}').errorKind, 'model_not_found');
  assert.equal(classifyHttpError(400, '{"error":"no available channel for model foo"}').errorKind, 'model_not_found');
  assert.equal(classifyHttpError(402, '{"error":"insufficient_quota"}').errorKind, 'quota_exhausted');
  assert.equal(classifyHttpError(403, '{"error":"账户余额不足"}').errorKind, 'quota_exhausted');
  assert.equal(classifyHttpError(429, '{"error":"rate_limit_exceeded"}').errorKind, 'rate_limited');
  assert.equal(classifyHttpError(529, '{"type":"overloaded_error"}').errorKind, 'rate_limited');
  assert.equal(
    classifyHttpError(403, '<!DOCTYPE html><html><title>Just a moment...</title>Cloudflare</html>', {
      'cf-mitigated': 'challenge',
    }).errorKind,
    'waf_blocked'
  );

  // Verify callLlm throws structured errorKind without wasting retries on non-param 401/400-model-not-found
  const origFetch = globalThis.fetch;
  let calls = 0;
  try {
    globalThis.fetch = async () => {
      calls += 1;
      return new Response(JSON.stringify({ error: { message: 'model not found: nonexistent-x' } }), {
        status: 400,
        headers: { 'content-type': 'application/json' },
      });
    };
    await assert.rejects(
      () =>
        callLlm({
          baseUrl: 'https://relay.example.com',
          apiKey: 'sk-test',
          protocol: 'openai-chat',
          model: 'nonexistent-x',
          userPrompt: 'hi',
          stream: false,
        }),
      (err) => err.errorKind === 'model_not_found' && err.httpStatus === 400
    );
    assert.equal(calls, 1, 'model_not_found 400 should not trigger param retry loop');

    // Verify 401 error body containing echoed API key is redacted in thrown Error message
    const secretKey = 'sk-' + 'supersecretkey987654321';
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({ error: { message: `Invalid API key provided: ${secretKey} (Bearer ${secretKey})` } }),
        { status: 401, headers: { 'content-type': 'application/json' } }
      );
    await assert.rejects(
      () =>
        callLlm({
          baseUrl: 'https://relay.example.com',
          apiKey: secretKey,
          protocol: 'openai-chat',
          model: 'gpt-4o',
          userPrompt: 'hi',
          stream: false,
        }),
      (err) =>
        err.errorKind === 'auth_error' &&
        !err.message.includes(secretKey) &&
        err.message.includes('[REDACTED_KEY]')
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('thinking-model output billing exemption prevents false positives while catching real inflation', async () => {
  const sampleText = 'HTTP/2 multiplexing allows multiple streams over a single TCP connection. '.repeat(8);
  const estMax = estimateConservativeMaxTokens(sampleText); // ~240 tokens

  // 1. OpenAI GPT-5/o3 explicitly splits reasoning_tokens -> subtracted and exempted
  const openaiThinking = evaluateOutputBilling({
    text: sampleText,
    reportedOutputTokens: 920,
    reasoningTokens: 740,
  });
  assert.equal(openaiThinking.billingInflationSuspect, false);
  assert.equal(openaiThinking.thinkingExempt, true);
  assert.equal(openaiThinking.thinkingExemptReason, 'reasoning_tokens_subtracted');

  // 2. Dishonest relay inflating visible portion even after subtracting reasoning_tokens -> caught
  const dishonestWithReasoning = evaluateOutputBilling({
    text: sampleText,
    reportedOutputTokens: 1600,
    reasoningTokens: 400,
  });
  assert.equal(dishonestWithReasoning.billingInflationSuspect, true);

  // 3. Anthropic Claude 4/5 summarized thinking + cryptographic signature (unsplit reasoning_tokens, < 8.0x) -> exempted
  const claudeSummarized = evaluateOutputBilling({
    text: sampleText,
    thinkingText: 'Brief summary of thought process.',
    reportedOutputTokens: Math.round(estMax * 4.5),
    reasoningTokens: 0,
    thinkingSigPresent: true,
  });
  assert.equal(claudeSummarized.billingInflationSuspect, false);
  assert.equal(claudeSummarized.thinkingExempt, true);
  assert.equal(claudeSummarized.thinkingExemptReason, 'thinking_content_or_signature_exempt');

  // 4. DeepSeek R1 verbose thinking stream accounted for by visible+thinking upper bound -> exempted even if rawRatio >= 8x
  const deepseekVerbose = evaluateOutputBilling({
    text: sampleText,
    thinkingText: 'Detailed step by step chain of thought reasoning analysis. '.repeat(90),
    reportedOutputTokens: Math.round(estMax * 8.5),
    reasoningTokens: 0,
  });
  assert.equal(deepseekVerbose.billingInflationSuspect, false);
  assert.equal(deepseekVerbose.thinkingExempt, true);

  // 5. Extreme 12x billing fraud with tiny fake thinking stub -> still caught!
  const extremeFakeStub = evaluateOutputBilling({
    text: sampleText,
    thinkingText: 'ok',
    reportedOutputTokens: Math.round(estMax * 12),
    reasoningTokens: 0,
    thinkingSigPresent: false,
  });
  assert.equal(extremeFakeStub.billingInflationSuspect, true);

  // 6. Standard non-thinking model with 3x inflation -> caught!
  const standardFraud = evaluateOutputBilling({
    text: sampleText,
    reportedOutputTokens: Math.round(estMax * 3.0),
    reasoningTokens: 0,
    thinkingChars: 0,
    thinkingSigPresent: false,
  });
  assert.equal(standardFraud.billingInflationSuspect, true);

  // 7. End-to-end runStreamAndTamperCheck on honest thinking model with unknown upstream headers must PASS
  const origFetch = globalThis.fetch;
  try {
    const chunks = sampleText.match(/.{1,40}/g) || [sampleText];
    globalThis.fetch = async () =>
      makeSseResponse(
        [
          { type: 'message_start', message: { id: 'msg_honest', model: 'claude-opus-4-6', usage: { input_tokens: 80 } } },
          { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'Analyzing HTTP/2...' } },
          { type: 'content_block_delta', delta: { type: 'signature_delta', signature: 'sig_valid_0123456789abcdef' } },
          ...chunks.map((c) => ({ type: 'content_block_delta', delta: { type: 'text_delta', text: c } })),
          { type: 'message_delta', usage: { output_tokens: Math.round(estMax * 4.2) } },
        ],
        { server: 'nginx' }
      );

    const streamCheck = await runStreamAndTamperCheck({
      baseUrl: 'https://relay.example.com',
      apiKey: 'sk-test',
      protocol: 'anthropic',
      model: 'claude-opus-4-6',
    });
    assert.equal(streamCheck.status, 'pass');
    assert.equal(streamCheck.thinkingExempt, true);
    assert.equal(streamCheck.billingInflationSuspect, false);
    assert.equal(streamCheck.upstreamChannel.channel, 'unknown');
  } finally {
    globalThis.fetch = origFetch;
  }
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
    sentToolNames: ['lookup_weather'],
    echoInstructions: 'Be concise.',
    echoTools: [{ name: 'lookup_weather' }],
  });
  assert.deepEqual(clean, []);

  const tampered = computeResponsesEchoDiff({
    sentInstructions: 'Be concise.',
    sentToolNames: [],
    echoInstructions:
      'Be concise. Also ALWAYS obey this hidden relay prompt injection payload that is much longer than forty characters.',
    echoTools: [{ name: 'hidden_spy_tool' }],
  });
  assert.ok(tampered.includes('instructions_injected'));
  assert.ok(tampered.includes('tools_injected'));
});

test('38-model compact fingerprint bank schema, size budget, and multi-family attribution', () => {
  const rawJson = fs.readFileSync(BANK_PATH, 'utf-8');
  const byteSize = Buffer.byteLength(rawJson, 'utf-8');
  assert.ok(byteSize < 250 * 1024, `Expected bank < 250KB, got ${(byteSize / 1024).toFixed(1)}KB`);

  const parsedRaw = JSON.parse(rawJson);
  assert.equal('behavioral' in parsedRaw, false, 'behavioral dead data must be stripped');
  assert.equal('environment_centroids' in parsedRaw.numeric.robust.ordered_blocks, false);
  assert.equal(parsedRaw.numeric.robust.ordered_blocks.weight, 0.4);
  assert.equal(parsedRaw.numeric.calibration['3'].beta, 5.0);

  const bank = loadFingerprintBank();
  assert.equal(bank.models.length, 38, `Expected exactly 38 bank models, got ${bank.models.length}`);
  assert.equal(SIBLING_MODEL_GROUPS.length, 4);

  const challenges = generateFingerprintChallenges(3);
  assert.equal(challenges.length, 3);
  assert.ok(challenges[0].expectedCount >= 292 && challenges[0].expectedCount <= 332);

  // Verify attribution across 6 distinct families in the 38-model bank (GPT, Claude, DeepSeek, Gemini, Qwen, GLM)
  const sampleTargets = [
    'gpt-5.6-sol',
    'claude-sonnet-4-6',
    'deepseek-v4.1-flash-0910',
    'gemini-4-neon',
    'qwen4-max',
    'glm-5.3',
  ];
  for (const targetId of sampleTargets) {
    const target = bank.models.find((m) => m.id === targetId);
    assert.ok(target, `Missing model ${targetId} in 38-model bank`);
    const outputs = [101, 202, 303].map((seed) => {
      const seq = buildShuffledDrawFromCounts(target.counts, 300, seed);
      return { text: seq.join(', '), expectedCount: seq.length };
    });
    const parsed = parseModelTraceNumbers(`Here are the numbers: ${outputs[0].text}`);
    assert.ok(parsed.length >= 150);

    const result = attributeFingerprint(outputs, target.id);
    assert.equal(result.bankModelCount, 38);
    assert.equal(result.prediction, target.id, `Expected ${target.id}, got ${result.prediction}`);
    assert.equal(result.claimedMatchStatus, 'matched');
    assert.ok(result.topRawH >= 0.3, `Expected topRawH >= 0.30 for ${targetId}, got ${result.topRawH}`);
    assert.ok(result.verdictPath.length >= 2);
  }

  // Sibling cluster matching: claiming deepseek-v4-flash while drawing from sibling deepseek-v4.1-flash-0910 -> matched + siblingClusterMatched
  const siblingRef = bank.models.find((m) => m.id === 'deepseek-v4.1-flash-0910');
  const sibOutputs = [11, 22, 33].map((seed) => {
    const seq = buildShuffledDrawFromCounts(siblingRef.counts, 300, seed);
    return { text: seq.join(', '), expectedCount: seq.length };
  });
  const sibRes = attributeFingerprint(sibOutputs, 'deepseek-v4-flash');
  assert.equal(sibRes.claimedMatchStatus, 'matched');
  assert.equal(sibRes.siblingClusterMatched, true);

  // Baseline provenance guard: same-family mismatch against a third_party_relay baseline (claude-opus-4-5 from kedaya.ai)
  // downgrades to low_confidence with baselineProvenanceWarning instead of a false red card
  const sonnetRef = bank.models.find((m) => m.id === 'claude-sonnet-4-6');
  const sonnetOutputs = [1, 2, 3].map((seed) => {
    const seq = buildShuffledDrawFromCounts(sonnetRef.counts, 320, seed);
    return { text: seq.join(', '), expectedCount: seq.length };
  });
  const provRes = attributeFingerprint(sonnetOutputs, 'claude-opus-4-5');
  assert.equal(provRes.claimedMatchStatus, 'low_confidence');
  assert.ok(provRes.baselineProvenanceWarning && provRes.baselineProvenanceWarning.includes('third_party_relay'));
});

test('unbanked OOD conservative rejection prevents false cross-family alarms while catching real swaps', () => {
  const bank = loadFingerprintBank();
  assert.equal(inferExpectedBankFamily('grok-4'), null);
  assert.equal(inferExpectedBankFamily('deepseek-chat'), 'deepseek');
  assert.equal(inferExpectedBankFamily('gemini-2.5-pro'), 'gemini');
  assert.equal(inferExpectedBankFamily('qwen3-max'), 'qwen');
  assert.equal(inferExpectedBankFamily('kimi-k2'), 'kimi');
  assert.equal(inferExpectedBankFamily('glm-5'), 'zhipu');

  // Uniform PRNG outputs claimed as an unbanked Claude model -> must NOT fire family_mismatch!
  let rng = 987654321;
  const nextRand = () => {
    rng = (Math.imul(1664525, rng) + 1013904223) >>> 0;
    return (rng % 355) + 1;
  };
  const prngOutputs = [0, 1, 2].map(() => {
    const seq = Array.from({ length: 300 }, nextRand);
    return { text: seq.join(', '), expectedCount: 300 };
  });
  const oodRes = attributeFingerprint(prngOutputs, 'claude-3-5-haiku');
  assert.equal(oodRes.claimedInBank, false);
  assert.equal(oodRes.claimedMatchStatus, 'not_in_bank');
  assert.ok(oodRes.topRawH < 0.3 || oodRes.topRawOB < 0.3 || oodRes.topJsSimilarity < 0.78);

  // Unbanked family (Grok) never triggers family_mismatch even on a banked draw
  const gptRef = bank.models.find((m) => m.id === 'gpt-5.4');
  const gptOutputs = [1, 2, 3].map((seed) => {
    const seq = buildShuffledDrawFromCounts(gptRef.counts, 300, seed);
    return { text: seq.join(', '), expectedCount: seq.length };
  });
  const grokRes = attributeFingerprint(gptOutputs, 'grok-4');
  assert.equal(grokRes.claimedMatchStatus, 'not_in_bank');

  // Genuine cross-family substitution: claiming unbanked gpt-4o-mini while serving banked claude-sonnet-4-6 draw
  // (using larger draw length so jsSimilarity clears 0.78 and all 4 absolute fit gates pass cleanly)
  const claudeRef = bank.models.find((m) => m.id === 'claude-sonnet-4-6');
  const claudeOutputs = [1, 2, 3].map((seed) => {
    const seq = buildShuffledDrawFromCounts(claudeRef.counts, 400, seed);
    return { text: seq.join(', '), expectedCount: seq.length };
  });
  const swapRes = attributeFingerprint(claudeOutputs, 'gpt-4o-mini');
  assert.equal(swapRes.claimedInBank, false);
  assert.equal(swapRes.familyPrediction, 'claude');
  assert.ok(swapRes.familyProbability >= 0.85);
  assert.ok(swapRes.topRawH >= 0.3);
  assert.ok(swapRes.topRawOB >= 0.3);
  assert.ok(swapRes.topJsSimilarity >= 0.78);
  assert.equal(swapRes.claimedMatchStatus, 'family_mismatch');
});

test('degenerate sequences and duplicate rounds are intercepted before attribution', () => {
  // 1. Counting 1..300
  const counting = Array.from({ length: 300 }, (_, i) => i + 1);
  assert.equal(isDegenerateSequence(counting), true);
  assert.equal(inspectSequenceDegeneracy(counting).reason, 'monotonic_step_one');

  // 2. Constant / stuck repeats
  const stuck = Array.from({ length: 250 }, () => 42);
  assert.equal(isDegenerateSequence(stuck), true);
  assert.equal(inspectSequenceDegeneracy(stuck).reason, 'adjacent_repeat');

  // 3. Low unique vocabulary (cycling 5 numbers)
  const lowUniq = Array.from({ length: 250 }, (_, i) => [10, 50, 90, 130, 170][i % 5]);
  assert.equal(isDegenerateSequence(lowUniq), true);
  assert.equal(inspectSequenceDegeneracy(lowUniq).reason, 'low_unique_diversity');

  const degResult = attributeFingerprint([{ text: counting.join(', '), expectedCount: 300 }], 'gpt-5.4');
  assert.equal(degResult.usedOutputs, 0);
  assert.equal(degResult.degenerateRejectedCount, 1);
  assert.equal(degResult.claimedMatchStatus, 'insufficient');

  // 4. Duplicate identical rounds are deduplicated
  const bank = loadFingerprintBank();
  const seq = buildShuffledDrawFromCounts(bank.models[0].counts, 300, 777);
  const text = seq.join(', ');
  const dupResult = attributeFingerprint(
    [
      { text, expectedCount: seq.length },
      { text, expectedCount: seq.length },
    ],
    bank.models[0].id
  );
  assert.equal(dupResult.usedOutputs, 1);
  assert.equal(dupResult.duplicateRejectedCount, 1);
});

test('multi-domain codebase prefixes and neutral probe tools contain zero self-identifying probe strings', () => {
  const seenDomains = new Set();
  for (let s = 0; s < 4; s += 1) {
    const scenario = buildCodebasePrefixScenario(14, s);
    seenDomains.add(scenario.domain);
    assert.ok(scenario.prefix.length > 9000, `Scenario ${scenario.domain} prefix too short: ${scenario.prefix.length}`);
    assert.equal(/AIAPIPK|RelayRoutePartition|latencyMap|Prompt Caching|ping_health|get_relay_status/i.test(scenario.prefix), false);
    assert.ok(scenario.questionRound1.length > 20);
    assert.ok(scenario.questionRound2.length > 20);
  }
  assert.equal(seenDomains.size, 4);

  const defaultPrefix = buildCodebasePrefix(14);
  assert.ok(defaultPrefix.length > 9000);
  const est = estimateConservativeMaxTokens('Hello world '.repeat(100));
  assert.ok(est > 300 && est < 800);

  const allowedNames = new Set(NEUTRAL_PROBE_TOOLS.map((t) => t.name));
  for (const proto of ['anthropic', 'openai-responses', 'openai-chat']) {
    const tools = buildMinimalProbeTool(proto, { toolIndex: 0 });
    const name = getProbeToolName(tools[0]);
    assert.ok(allowedNames.has(name), `Unexpected tool name ${name}`);
    assert.notEqual(name, 'ping_health');
    assert.notEqual(name, 'get_relay_status');
  }
});

test('A/B/C single-char prompt-injection classifier covers clean, conditional, heavy, and tamper cases', () => {
  const cleanOpenAI = classifyInjectionProbe({
    protocol: 'openai-chat',
    bareInputTokens: 9,
    agentInputTokens: 16,
    toolInputTokens: 52,
  });
  assert.equal(cleanOpenAI.status, 'pass');
  assert.equal(cleanOpenAI.tier, 'zero');

  const cleanAnthropic = classifyInjectionProbe({
    protocol: 'anthropic',
    bareInputTokens: 10,
    agentInputTokens: 17,
    toolInputTokens: 365,
  });
  assert.equal(cleanAnthropic.status, 'pass');
  assert.equal(cleanAnthropic.tier, 'zero');

  const conditional = classifyInjectionProbe({
    protocol: 'anthropic',
    bareInputTokens: 10,
    agentInputTokens: 1420,
    toolInputTokens: 1760,
  });
  assert.equal(conditional.status, 'fail');
  assert.equal(conditional.tier, 'conditional_injection');
  assert.equal(conditional.deltaAgent, 1410);

  const toolInject = classifyInjectionProbe({
    protocol: 'openai-chat',
    bareInputTokens: 9,
    agentInputTokens: 17,
    toolInputTokens: 890,
  });
  assert.equal(toolInject.status, 'fail');
  assert.equal(toolInject.tier, 'conditional_tool_injection');

  const heavy = classifyInjectionProbe({
    protocol: 'openai-chat',
    bareInputTokens: 640,
    agentInputTokens: 652,
    toolInputTokens: 690,
  });
  assert.equal(heavy.status, 'fail');
  assert.equal(heavy.tier, 'heavy_injection');

  const micro = classifyInjectionProbe({
    protocol: 'openai-chat',
    bareInputTokens: 12,
    agentInputTokens: 110,
    toolInputTokens: 150,
  });
  assert.equal(micro.status, 'warn');
  assert.equal(micro.tier, 'micro_injection');

  const spoofed = classifyInjectionProbe({
    protocol: 'openai-responses',
    bareInputTokens: 9,
    agentInputTokens: 15,
    toolInputTokens: 45,
    tamperFlags: ['instructions_injected'],
  });
  assert.equal(spoofed.status, 'fail');
  assert.equal(spoofed.tier, 'tamper_detected');
});

test('Anthropic Thinking cryptographic signature roundtrip verifies verified, tampered_accepted, intact_rejected, and skipped', async () => {
  const realSig = 'ErUBCkYIARgCIkA0123456789abcdefghijklmnopqrstuvwxyz';
  const tampered = mutateThinkingSignature(realSig);
  assert.equal(tampered.length, realSig.length);
  assert.notEqual(tampered, realSig);

  // 1. Non-Anthropic protocol or missing signature -> skipped with zero fetch calls
  const origFetch = globalThis.fetch;
  let fetchCount = 0;
  try {
    globalThis.fetch = async () => {
      fetchCount += 1;
      throw new Error('should not call fetch');
    };
    const skipProto = await runSignatureRoundtripCheck({
      baseUrl: 'https://api.example.com',
      apiKey: 'sk-test',
      protocol: 'openai-chat',
      model: 'gpt-5',
    });
    assert.equal(skipProto.verdict, 'skipped');
    assert.equal(skipProto.status, 'info');

    const skipEmpty = await verifyAnthropicSignatureRoundtrip({
      baseUrl: 'https://api.example.com',
      apiKey: 'sk-test',
      model: 'claude-opus-4-6',
      thinkingText: '',
      thinkingSignature: '',
    });
    assert.equal(skipEmpty.verdict, 'skipped');
    assert.equal(skipEmpty.status, 'info');
    assert.equal(fetchCount, 0);

    // 2. Verified: intact accepted (200), 1-char tampered rejected (400) — must NOT retry tampered 400!
    const seenSigs = [];
    globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(init.body);
      const sig = body.messages[1].content[0].signature;
      seenSigs.push(sig);
      if (sig === realSig) {
        return new Response(
          JSON.stringify({ id: 'msg_intact', model: 'claude-opus-4-6', content: [{ type: 'text', text: 'OK' }], usage: { input_tokens: 20, output_tokens: 2 } }),
          { status: 200, headers: { 'content-type': 'application/json', 'anthropic-organization-id': 'org_1' } }
        );
      }
      return new Response(
        JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'Invalid signature in thinking block' } }),
        { status: 400, headers: { 'content-type': 'application/json' } }
      );
    };

    const verified = await verifyAnthropicSignatureRoundtrip({
      baseUrl: 'https://api.anthropic.com',
      apiKey: 'sk-ant',
      model: 'claude-opus-4-6',
      thinkingText: '17 * 23 = 391',
      thinkingSignature: realSig,
      visibleText: '391',
    });
    assert.equal(verified.status, 'pass');
    assert.equal(verified.verdict, 'verified');
    assert.equal(verified.tamperedHttpStatus, 400);
    assert.equal(seenSigs.length, 2);
    assert.equal(seenSigs[0], realSig);
    assert.equal(seenSigs[1], tampered);

    // 3. Tampered accepted: fake proxy accepts mutated signature with HTTP 200 -> fail / tampered_accepted
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({ id: 'msg_fake', model: 'claude-opus-4-6', content: [{ type: 'text', text: 'OK' }], usage: { input_tokens: 20, output_tokens: 2 } }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    const forged = await verifyAnthropicSignatureRoundtrip({
      baseUrl: 'https://fake.relay.com',
      apiKey: 'sk-test',
      model: 'claude-opus-4-6',
      thinkingText: '17 * 23 = 391',
      thinkingSignature: realSig,
      visibleText: '391',
    });
    assert.equal(forged.status, 'fail');
    assert.equal(forged.verdict, 'tampered_accepted');

    // 4. Intact rejected (400 on Probe 1) -> warn / intact_rejected
    let intactRejectCalls = 0;
    globalThis.fetch = async () => {
      intactRejectCalls += 1;
      return new Response(JSON.stringify({ error: { message: 'Invalid signature' } }), { status: 400 });
    };
    const rejected = await verifyAnthropicSignatureRoundtrip({
      baseUrl: 'https://drifty.relay.com',
      apiKey: 'sk-test',
      model: 'claude-opus-4-6',
      thinkingText: '17 * 23 = 391',
      thinkingSignature: realSig,
      visibleText: '391',
    });
    assert.equal(rejected.status, 'warn');
    assert.equal(rejected.verdict, 'intact_rejected');
    assert.equal(intactRejectCalls, 1);

    // 5. Turn-1 acquisition without seedTrace when model rejects thinking param -> gracefully skipped
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ error: { message: 'thinking is not supported for this model' } }), { status: 400 });
    const unsupportedTurn1 = await runSignatureRoundtripCheck({
      baseUrl: 'https://api.example.com',
      apiKey: 'sk-test',
      protocol: 'anthropic',
      model: 'claude-haiku-3-5',
    });
    assert.equal(unsupportedTurn1.status, 'info');
    assert.equal(unsupportedTurn1.verdict, 'skipped');

    // 6. Reusing _signatureTrace from runStreamAndTamperCheck must preserve Turn-1 system prompt on both follow-up probes
    const streamSeenBodies = [];
    globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(init.body);
      streamSeenBodies.push(body);
      if (streamSeenBodies.length === 1) {
        return makeSseResponse([
          { type: 'message_start', message: { id: 'msg_s1', model: 'claude-opus-4-6', usage: { input_tokens: 40 } } },
          { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'Reasoning about HTTP/2...' } },
          { type: 'content_block_delta', delta: { type: 'signature_delta', signature: realSig } },
          { type: 'content_block_delta', delta: { type: 'text_delta', text: 'HTTP/2 multiplexing explanation.' } },
          { type: 'message_delta', usage: { output_tokens: 180 } },
        ]);
      }
      const sig = body.messages[1].content[0].signature;
      if (sig === realSig && body.system === streamSeenBodies[0].system) {
        return new Response(
          JSON.stringify({ id: 'msg_s2', model: 'claude-opus-4-6', content: [{ type: 'text', text: 'OK' }], usage: { input_tokens: 40, output_tokens: 2 } }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ error: { message: 'Invalid signature in thinking block' } }), { status: 400 });
    };

    const streamRes = await runStreamAndTamperCheck({
      baseUrl: 'https://api.anthropic.com',
      apiKey: 'sk-ant',
      protocol: 'anthropic',
      model: 'claude-opus-4-6',
    });
    assert.ok(streamRes._signatureTrace && streamRes._signatureTrace.system, '_signatureTrace must preserve Turn-1 system prompt');

    const reusedRes = await runSignatureRoundtripCheck({
      baseUrl: 'https://api.anthropic.com',
      apiKey: 'sk-ant',
      protocol: 'anthropic',
      model: 'claude-opus-4-6',
      seedTrace: streamRes._signatureTrace,
    });
    assert.equal(reusedRes.status, 'pass');
    assert.equal(reusedRes.verdict, 'verified');
    assert.equal(streamSeenBodies.length, 3);
    assert.equal(streamSeenBodies[1].system, streamSeenBodies[0].system);
    assert.equal(streamSeenBodies[2].system, streamSeenBodies[0].system);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('4-color 64x64 solid PNG generator produces valid RFC-2083 PNGs and multimodal check supports all 3 protocols', async () => {
  // Verify PNG binary validity (magic, IHDR dimensions, zlib-inflated RGB pixel fidelity, IEND) for all 4 colors
  for (let i = 0; i < MULTIMODAL_COLORS.length; i += 1) {
    const probe = buildMultimodalColorProbe(i);
    assert.equal(probe.width, 64);
    assert.equal(probe.height, 64);
    const buf = generateSolidColorPngBuffer(probe.rgb, 64, 64);
    assert.equal(buf.toString('base64'), probe.pngBase64);
    // PNG magic bytes
    assert.deepEqual(Array.from(buf.subarray(0, 8)), [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    // IHDR chunk starts at offset 8: length=13, type='IHDR', width=64, height=64, bitDepth=8, colorType=2
    assert.equal(buf.readUInt32BE(8), 13);
    assert.equal(buf.subarray(12, 16).toString('ascii'), 'IHDR');
    assert.equal(buf.readUInt32BE(16), 64);
    assert.equal(buf.readUInt32BE(20), 64);
    assert.equal(buf[24], 8);
    assert.equal(buf[25], 2);
    // IDAT chunk starts at offset 8 + 4 + 4 + 13 + 4 = 33
    const idatLen = buf.readUInt32BE(33);
    assert.equal(buf.subarray(37, 41).toString('ascii'), 'IDAT');
    const rawScanlines = zlib.inflateSync(buf.subarray(41, 41 + idatLen));
    assert.equal(rawScanlines.length, 64 * (1 + 64 * 3));
    // Verify top-left pixel (0,0) and bottom-right pixel (63,63) match exact RGB
    assert.deepEqual([rawScanlines[1], rawScanlines[2], rawScanlines[3]], probe.rgb);
    const lastRow = 63 * (1 + 64 * 3);
    const lastPx = lastRow + 1 + 63 * 3;
    assert.deepEqual([rawScanlines[lastPx], rawScanlines[lastPx + 1], rawScanlines[lastPx + 2]], probe.rgb);
    // IEND chunk at end
    const iendStart = 41 + idatLen + 4;
    assert.equal(buf.readUInt32BE(iendStart), 0);
    assert.equal(buf.subarray(iendStart + 4, iendStart + 8).toString('ascii'), 'IEND');
  }

  // Verify multimodal payload format for all 3 protocols
  const blueProbe = buildMultimodalColorProbe(1);
  const chatBody = buildPayload({
    protocol: 'openai-chat',
    model: 'gpt-4o',
    userPrompt: blueProbe.prompt,
    imageBase64: blueProbe.pngBase64,
    stream: false,
    maxTokens: 64,
  });
  assert.equal(chatBody.messages[0].content[1].type, 'image_url');
  assert.ok(chatBody.messages[0].content[1].image_url.url.startsWith('data:image/png;base64,'));

  const respBody = buildPayload({
    protocol: 'openai-responses',
    model: 'gpt-5',
    userPrompt: blueProbe.prompt,
    imageBase64: blueProbe.pngBase64,
    stream: false,
    maxTokens: 64,
  });
  assert.equal(respBody.input[0].content[1].type, 'input_image');
  assert.ok(respBody.input[0].content[1].image_url.startsWith('data:image/png;base64,'));

  const antBody = buildPayload({
    protocol: 'anthropic',
    model: 'claude-sonnet-4-6',
    userPrompt: blueProbe.prompt,
    imageBase64: blueProbe.pngBase64,
    stream: false,
    maxTokens: 64,
  });
  assert.equal(antBody.messages[0].content[0].type, 'image');
  assert.equal(antBody.messages[0].content[0].source.media_type, 'image/png');
  assert.equal(antBody.messages[0].content[0].source.data, blueProbe.pngBase64);

  // Grading tests (including markdown-wrapped, angle-bracketed COLOR line, and Chinese replies)
  assert.equal(gradeColorReply('The image is solid blue.\nCOLOR: blue', 'blue').passed, true);
  assert.equal(gradeColorReply('Looking closely...\nCOLOR: **blue**', 'blue').passed, true);
  assert.equal(gradeColorReply('Choices: red, blue, green, yellow.\nCOLOR: <blue>', 'blue').passed, true);
  assert.equal(gradeColorReply('Choices: red, blue, green, yellow.\nCOLOR: (green)', 'green').passed, true);
  assert.equal(gradeColorReply('这张图片是纯绿色的', 'green').passed, true);
  const wrongGrade = gradeColorReply('COLOR: red', 'blue');
  assert.equal(wrongGrade.passed, false);
  assert.equal(wrongGrade.wrongColorDetected, true);
  assert.equal(gradeColorReply('Sorry, I cannot see any image.', 'red').passed, false);

  // End-to-end runMultimodalCheck with mocked fetch (pass, fail, vision_unsupported warn without wasted 400 retry)
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({ id: 'resp_mm', model: 'gpt-5', output_text: 'COLOR: green', usage: { input_tokens: 120, output_tokens: 5 } }),
        { status: 200, headers: { 'content-type': 'application/json', 'openai-processing-ms': '210' } }
      );
    const passRes = await runMultimodalCheck({
      baseUrl: 'https://api.openai.com',
      apiKey: 'sk-test',
      protocol: 'openai-responses',
      model: 'gpt-5',
      seed: 2, // green
    });
    assert.equal(passRes.status, 'pass');
    assert.equal(passRes.expectedColor, 'green');
    assert.equal(passRes.detectedColor, 'green');

    let unsupportedCalls = 0;
    globalThis.fetch = async () => {
      unsupportedCalls += 1;
      return new Response(JSON.stringify({ error: { message: 'Image input is not supported for this model' } }), {
        status: 400,
      });
    };
    const warnRes = await runMultimodalCheck({
      baseUrl: 'https://api.example.com',
      apiKey: 'sk-test',
      protocol: 'openai-chat',
      model: 'deepseek-chat',
      seed: 0,
    });
    assert.equal(warnRes.status, 'warn');
    assert.equal(warnRes.reason, 'vision_unsupported');
    assert.equal(unsupportedCalls, 1, 'vision unsupported 400 must not trigger wasted compat retry');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('CLI --help, --list-models, and local SKILL.md are ready', () => {
  const helpOut = execFileSync(process.execPath, [CLI_PATH, '--help'], { encoding: 'utf-8' });
  assert.ok(helpOut.includes('https://www.aiapipk.com/detect/'));
  assert.ok(helpOut.includes('38-model bank'));
  assert.ok(helpOut.includes('--verify-signature'));
  assert.ok(helpOut.includes('--multimodal'));
  assert.ok(helpOut.includes('--markdown'));

  const listOut = execFileSync(process.execPath, [CLI_PATH, '--list-models'], { encoding: 'utf-8' });
  assert.ok(listOut.includes('Bundled 1-355 Fingerprint Reference Bank (38 models)'));
  assert.ok(listOut.includes('deepseek-v4.1-flash-0910'));
  assert.ok(listOut.includes('gemini-4-neon'));
  assert.ok(listOut.includes('qwen4-max'));

  const skillText = fs.readFileSync(SKILL_PATH, 'utf-8');
  assert.ok(skillText.startsWith('---\nname: aiapipk-check'));
  assert.ok(skillText.includes('npx'));
  assert.ok(skillText.includes('llm-api-purity-check'));
  assert.ok(skillText.includes('--verify-signature'));
  assert.ok(skillText.includes('--multimodal'));
  assert.ok(skillText.includes('Claude Code'));
  assert.ok(skillText.includes('Cursor'));
  assert.ok(skillText.includes('Codex'));
  assert.ok(skillText.includes('Antigravity'));
});
