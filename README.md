# llm-api-purity-check

[![npm version](https://img.shields.io/npm/v/llm-api-purity-check.svg)](https://www.npmjs.com/package/llm-api-purity-check)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js >= 18](https://img.shields.io/badge/node-%3E%3D18.0.0-brightgreen.svg)](https://nodejs.org)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-success.svg)](package.json)

[中文文档 (README_CN.md)](./README_CN.md)

A **zero-dependency** CLI tool to audit third-party LLM API proxies, gateways, and relays for **hidden/conditional prompt injection (10s A/B/C single-char probe)**, **model substitution (1–355 numerical fingerprinting)**, **silent downgrade**, **fake or broken Prompt Caching**, **instruction/tools tampering**, **fake streaming**, and **output token billing inflation**.

> **Don't want to run scripts locally?**  
> Use the free, zero-storage online web verifier (31-model reference bank + 10s A/B/C conditional injection probe + Pelican/Zebra SVG visual downgrade comparison + official local Tokenizer recount) and explore the live benchmark of **370+ AI API providers** at **AIAPIPK**:  
> - Online Model & Cache Verifier: **https://www.aiapipk.com/detect/?from=github**  
> - Live Probe Arena & Pricing Radar: **https://www.aiapipk.com/?from=github**

---

## Why This Exists

When running Coding Agents (Claude Code, Codex CLI, Cursor, Cline) or production workloads through third-party LLM API relays, headline pricing (`$1 = ¥1`) often hides much larger real costs:

1. **Silent Prompt Caching Failure**: In automated 4-turn probe audits tracked by [AIAPIPK](https://www.aiapipk.com/), **65% (13/20)** of tested third-party relay endpoints returned **`0%` real Prompt Caching hit rate** on identical 2.5K+ token prefixes—quietly multiplying real Coding Agent bills by 5x–10x.
2. **Model Substitution / Downgrade**: Routing flagship requests (e.g. Claude Opus/Sonnet or GPT-5/Codex) to cheaper or quantized models behind the scenes.
3. **Instruction & Tools Tampering**: Silently injecting system instructions or extra tool definitions on `/v1/responses` endpoints (observed live on active relays).
4. **Fake Streaming & Output Token Inflation**: Buffering the entire completion and dumping it in one SSE chunk, or inflating `completion_tokens` beyond the actual output.

`llm-api-purity-check` has **zero npm dependencies**—you can read the entire codebase in minutes before pointing it at a temporary test API key.

---

## Features

| Check | Flag | What It Verifies |
| :--- | :--- | :--- |
| **10s A/B/C Prompt-Injection Probe** | `inject` | Sends 3 ultra-cheap single-char (`"a"`, `max_tokens=8`) probes — bare vs. tiny system + Coding Agent `User-Agent` vs. +1 minimal tool — to classify `zero`, `micro_injection`, `conditional_injection` (clean on bare curl, injects on agent UA), and `heavy_injection`, accounting for Anthropic's native ~300-token tool preamble. |
| **Streaming, Metadata & Tamper Audit** | `stream` | Measures real SSE TTFT & TPS, detects fake-streaming bursts, inspects `response.model` / ID metadata, diffs `/v1/responses` echoed `instructions` & `tools` for hidden injections, and flags gross output token billing inflation. |
| **Two-Round Real Prompt Caching** | `cache` | Sends an identical deterministic 2.5K+ token codebase prefix twice (with `cache_control: ephemeral` on Anthropic `/v1/messages`) and verifies real `cached_tokens` / `cache_read_input_tokens` hit rate and Round-2 TTFT drop. |
| **Anti-Downgrade Dynamic Logic Puzzle** | `logic` | Generates randomized two-shape pigeonhole problems (anti-memorization) with an exact optimal answer vs. a classic skip-step trap answer that weaker/downgraded models frequently fall into. |
| **1–355 Numerical Fingerprinting** | `fingerprint` | Samples 3 rounds of ~300 unconstrained integers (1..355) and runs Hellinger + Ordered-block nuisance-projected attribution against the bundled 18-model GPT & Claude reference bank (full 7-family 31-model live bank available online at [aiapipk.com/detect/](https://www.aiapipk.com/detect/)). |

Supports **OpenAI Chat (`/v1/chat/completions`)**, **OpenAI Responses (`/v1/responses`)**, and **Anthropic Messages (`/v1/messages`)**.

---

## Quick Start

Requires **Node.js >= 18** (zero dependencies — run directly via `npx` or clone the source to audit first).

```bash
# Zero-install run via npx (all 5 checks, protocol auto-inferred from model name)
npx llm-api-purity-check \
  --base-url https://api.example.com \
  --api-key sk-your-temp-test-key \
  --model claude-sonnet-4-5

# 10-second quick check: A/B/C single-char prompt-injection probe only
npx llm-api-purity-check \
  --base-url https://api.example.com \
  --api-key sk-your-temp-test-key \
  --model claude-sonnet-4-5 \
  --checks inject

# Audit an OpenAI /v1/responses endpoint for injection + caching + instruction tampering
npx llm-api-purity-check \
  --base-url https://api.example.com \
  --api-key sk-your-temp-test-key \
  --model gpt-5 \
  --protocol openai-responses \
  --checks inject,cache,stream

# Machine-readable JSON output (great for CI / monitoring)
npx llm-api-purity-check \
  --base-url https://api.example.com \
  --api-key sk-your-temp-test-key \
  --model deepseek-chat \
  --json

# List reference models bundled in the fingerprint bank
npx llm-api-purity-check --list-models
```

Prefer inspecting every line locally before running?

```bash
git clone https://github.com/yiios/llm-api-purity-check.git
cd llm-api-purity-check
node bin/cli.mjs --base-url https://api.example.com --api-key sk-your-temp-test-key --model claude-sonnet-4-5
```

You can also pass credentials via environment variables (`LLM_API_KEY`, `OPENAI_API_KEY`, or `ANTHROPIC_API_KEY`) instead of `--api-key`.

---

## Running Unit Tests

```bash
npm test
```

All tests use Node's built-in `node:test` runner and require zero network calls.

---

## CLI vs. AIAPIPK Online Verifier

| Capability | `llm-api-purity-check` (CLI) | [AIAPIPK Online (`/detect/`)](https://www.aiapipk.com/detect/) |
| :--- | :---: | :---: |
| Runs 100% locally, zero dependencies | ✅ | Web (in-memory, zero storage) |
| 10s A/B/C conditional prompt-injection probe | ✅ | ✅ |
| 1–355 numerical model fingerprinting | ✅ (18-model bundled bank) | ✅ (full 31-model live bank) |
| Two-round real Prompt Caching test | ✅ | ✅ |
| Randomized pigeonhole anti-downgrade test | ✅ | ✅ |
| `/v1/responses` instruction & tools tamper diff | ✅ | ✅ |
| Pelican / Zebra SVG visual downgrade side-by-side | — | ✅ |
| Official BPE / Tiktoken exact output recount | Conservative upper-bound | ✅ Exact Tokenizer |
| Continuous 370+ provider liveness & 3h pricing radar | — | ✅ [aiapipk.com](https://www.aiapipk.com/) |

---

## Credits & License

- Built and maintained by **[AIAPIPK](https://www.aiapipk.com/)**.
- The 1–355 numerical fingerprinting methodology and bundled reference bank build on MIT-licensed research by [xqy2006/ModelTrace](https://github.com/xqy2006/ModelTrace) and [kiss-kedaya/chanshui](https://github.com/kiss-kedaya/chanshui).
- Released under the [MIT License](./LICENSE).
