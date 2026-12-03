---
name: aiapipk-check
description: >-
  Audit third-party LLM API proxies, relays, and gateways across three strict security tiers:
  (1) Default local zero-upload CLI via `npx -y llm-api-purity-check` to detect hidden/conditional
  prompt injection, model substitution (38-model 1-355 numerical fingerprinting), silent downgrade,
  fake Prompt Caching, Anthropic Thinking signature forgery, multimodal image stripping, fake
  streaming, and token billing inflation; (2) Explicit opt-in AIAPIPK online full suite (Pelican/Zebra
  2D SVG visual comparison, exact official tokenizer recount, dual anti-backtest reasoning, public
  report lookup); (3) Zero-key provider lookup & pricing/reliability benchmark across 412+ relays.
  Use when users ask to verify an API relay, check for prompt injection/downgrade/model swap/fake
  caching, inspect an AIAPIPK report link, compare relay prices, or check provider reliability
  (中转站验真、检测暗中注入/条件注入/降智/模型换壳掉包/假缓存/伪造Thinking签名、查中转站靠不靠谱/历史口碑/比价与调价异动).
license: MIT
---

# AIAPIPK LLM API Purity Check (`aiapipk-check`)

Verify third-party LLM API relays, proxies, and gateways for **prompt injection, model substitution, silent downgrade, broken Prompt Caching, forged thinking signatures, stripped multimodal vision, and billing inflation**, or look up live reliability and pricing across **412+ providers** — built for **Claude Code**, **Cursor**, **Codex**, **Antigravity**, and any Agent Skills-compatible client.

---

## Security & Privacy Boundaries

Follow these non-negotiable boundaries at all times:

1. **Mode 1 — Default · Local Zero-Upload CLI (`npx -y llm-api-purity-check`)**:
   - All probe traffic travels **directly from the user's local machine** to the user-specified `--base-url`.
   - API keys are **never uploaded** to `aiapipk.com` or any third-party server.
   - Always pass keys via child-process environment variables (`LLM_API_KEY`) rather than CLI flags when possible; **never echo plaintext API keys** in shell transcripts, markdown cards, or chat replies (mask as `sk-****...`).
   - Always recommend a **low-limit, immediately revocable temporary test key**.

2. **Mode 2 — Explicit Opt-In · AIAPIPK Online Full Suite (`/api/detect/suite`)**:
   - **HARD PROHIBITION**: **NEVER** automatically read, extract, or transmit ANY local environment variable or local config file credential (`ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `OPENAI_API_KEY`, `LLM_API_KEY`, `~/.claude/settings.json`, `~/.codex/config.toml`, `.env`, etc.) to `aiapipk.com` or any remote service.
   - **Browser-First Default**: Whenever the user wants the online visual/tokenizer suite, provide `https://www.aiapipk.com/detect/` first so they can submit a temporary key directly in their browser.
   - **Three Mandatory Hard Gates for Direct Agent API Calls**: Only call `POST https://www.aiapipk.com/api/detect/suite` if **ALL THREE** conditions are explicitly satisfied in the current conversation:
     1. **Explicit Online Instruction**: The user explicitly asks the Agent to run the online full suite via API;
     2. **User-Pasted Temporary Key**: The user manually pastes a dedicated low-limit, revocable temporary test key specifically for this probe;
     3. **Explicit Single-Probe Consent**: The user explicitly confirms sending that temporary test key to `https://www.aiapipk.com/api/detect/suite` for a single in-memory probe (server clears the key from memory immediately on completion, never persists keys to DB/logs, and redacts secrets from public reports).
   - **Zero-Key Report Reading Exception**: Reading an existing public report URL (`https://www.aiapipk.com/detect/report/<jobId>`) via `GET https://www.aiapipk.com/api/detect/records/public/:jobId` requires **no API key** and is always safe.

3. **Mode 3 — Zero-Key Online Benchmark & Provider Lookup**:
   - Uses **zero API keys**, reads **zero local files or environment variables**, and makes **read-only HTTPS `GET` requests** to public static/API endpoints only.

---

## Mode Selection Guide

| User Intent | Mode | Key Handling |
| :--- | :--- | :--- |
| "Test my current/target relay for injection, fake cache, swap, downgrade, or signature forgery" | **Mode 1 (Default)** | Local-only via `npx -y llm-api-purity-check`; zero upload |
| "Run the online full suite with Pelican/Zebra SVG comparison & exact tokenizer recount" | **Mode 2 (Opt-In)** | Link to `/detect/` first; API call ONLY after all 3 hard gates |
| "Explain this report: `https://www.aiapipk.com/detect/report/suite_...`" | **Mode 2 (Read-Only)** | Zero key (`GET /api/detect/records/public/:jobId`) |
| "Is `example.com` reliable? Recommend cheap transparent Claude/GPT relays. Who changed prices?" | **Mode 3 (Zero-Key)** | Zero key (`benchmark-summary.json` + `/site/:domain/timeline`) |

---

## Mode 1 (Default): Offline / Local Zero-Upload CLI

Requires **Node.js >= 18** (`llm-api-purity-check` has **zero npm dependencies**). Prefer `--json` for structured parsing or `--markdown` when the user wants a secret-redacted card ready to paste into forums/issues.

### Step 1 — Gather Target Parameters Safely

Obtain `--base-url` and `--model` (plus `--protocol` if probing OpenAI `/v1/responses`; otherwise protocol is auto-inferred and common relay affixes such as `us.anthropic.`, `-v1:0`, `:thinking`, `[官转]` are auto-normalized).

- Ask the user for a **temporary test key** (or, ONLY if the user explicitly asks to test their own local client setup strictly locally in Mode 1, reference the existing shell variable directly inside the local subprocess without printing or sending it anywhere outside `--base-url`).
- **Never** print or log the key value.

### Step 2 — Run Tiered Local Probes (Lowest Cost First)

```bash
# 1. 10-second quick check (~sub-cent): A/B/C single-char prompt-injection + streaming/16-channel check
LLM_API_KEY="$TARGET_KEY" npx -y llm-api-purity-check \
  --base-url "$TARGET_BASE_URL" \
  --model "$TARGET_MODEL" \
  --checks inject,stream \
  --json

# 2. Full 5-check local audit: inject + stream/billing + 2-round Prompt Caching + anti-downgrade logic + 38-model fingerprint
LLM_API_KEY="$TARGET_KEY" npx -y llm-api-purity-check \
  --base-url "$TARGET_BASE_URL" \
  --model "$TARGET_MODEL" \
  --checks inject,stream,cache,logic,fingerprint \
  --rounds 3 \
  --json

# 3. Advanced opt-in checks: Anthropic Thinking cryptographic signature roundtrip + 4-color 64x64 PNG multimodal vision
LLM_API_KEY="$TARGET_KEY" npx -y llm-api-purity-check \
  --base-url "$TARGET_BASE_URL" \
  --model "$TARGET_MODEL" \
  --verify-signature \
  --multimodal \
  --json

# 4. Secret-redacted Markdown report card (mutually exclusive with --json)
LLM_API_KEY="$TARGET_KEY" npx -y llm-api-purity-check \
  --base-url "$TARGET_BASE_URL" \
  --model "$TARGET_MODEL" \
  --checks inject,stream,cache \
  --markdown

# List all 38 bundled reference models (zero network calls)
npx -y llm-api-purity-check --list-models
```

> Append `--protocol openai-responses` when auditing `/v1/responses` endpoints (e.g., Codex relays).

### Step 3 — Interpret Results Without False Positives

- **Separate preflight errors (`status === "error"`) from cheating**: `auth_error` (401/403), `model_not_found` (404/no channel), `quota_exhausted` (402/insufficient balance), `rate_limited` (429/529), and `waf_blocked` (Cloudflare/WAF) are connectivity/configuration issues — **never** label them as model fraud.
- **Respect thinking-model billing exemption**: If `results.stream.thinkingExempt === true`, explain that honest reasoning tokens were exempted; only flag inflation when `billingInflationSuspect === true`.
- **Respect neutral metadata**: `upstreamChannel.channel === "unknown"` and `results.signature.verdict === "skipped"` carry **zero penalty**.
- For full JSON field definitions, verdict rules, and bilingual reporting guidance, read `references/cli-and-interpretation.md` (and `references/zh-guide.md` for Chinese output terminology).

---

## Mode 2 (Explicit Opt-In): AIAPIPK Online Full Suite

### Four Exclusive Online Capabilities (Beyond Local CLI)

1. **Pelican / Zebra 2D SVG Visual Downgrade Comparison**: Side-by-side visual comparison against official model reference drawings and known degraded baselines.
2. **Exact Official Tokenizer Output Recount**: Server-side official BPE/Tiktoken token recount (more precise than the CLI's conservative upper-bound heuristic).
3. **Dual Anti-Backtest Reasoning Guard**: Runs both the classic Candy pigeonhole puzzle and a randomized Dynamic anti-memorization puzzle to flag relays gaming well-known test prompts (`suspectedBacktestCheat`).
4. **Permanent De-Identified Public Report Page**: Generates a shareable snapshot at `https://www.aiapipk.com/detect/report/<jobId>` containing host and evidence metrics with **zero API key stored**.

### Default Flow: Browser Verification

Unless all three hard gates above are explicitly met, direct the user to run the online suite in their browser with a disposable test key:

- Online verifier: `https://www.aiapipk.com/detect/`

### Opt-In API Flow (ONLY After Passing All 3 Hard Gates)

Before running the API call, verify all three gates are explicitly confirmed by the user. Then:

1. **Start Suite (`POST https://www.aiapipk.com/api/detect/suite`)**:
   - Headers: `Content-Type: application/json` (optional `X-Detect-Client` >= 8 chars).
   - Body: `{ "baseUrl", "apiKey", "modelName", "protocol": "auto", "tier": "quick", "publishDrawing": true }`.
     - `protocol`: `"auto"` | `"openai_chat"` | `"openai_responses"` | `"anthropic_messages"`.
     - `tier`: `"quick"` (default) | `"standard"`.
     - `effort`: suite runs locked at `"high"` for fair cross-site comparability.
     - `publishDrawing`: boolean (default `true`; set `false` to omit SVG preview from public records).
   - Returns HTTP `202` with `{ jobId, accessToken, snapshot }` (`jobId` begins with `suite_`).
   - Limits: **20 starts/hour per IP** (`429`), **1 active suite per client/IP** (`400`), **12 global concurrent jobs** (`400`).

2. **Poll Job (`GET https://www.aiapipk.com/api/detect/jobs/:jobId`)**:
   - Required header: `X-Detect-Token: <accessToken>` (in-memory job retained for **30 minutes**).
   - Poll every **3–5 seconds** until `status === "completed"` or `status === "failed"` (objective verdict is ready as soon as `suite.objectiveReady === true` while the Pelican 2D SVG finishes asynchronously).
   - Share the clean public report URL once completed: `https://www.aiapipk.com/detect/report/<jobId>`.

### Zero-Key Public Report Reader (Always Allowed)

When a user pastes any `https://www.aiapipk.com/detect/report/<jobId>` link (`suite_*`, `fp_*`, or `iq_*`):

- Fetch `GET https://www.aiapipk.com/api/detect/records/public/<jobId>` (no API key required; append `?download=1` for an exportable evidence bundle).
- Summarize `record.verdict`, `record.verdictLabel`, `record.verdictSummary`, `record.injectionTier`, `record.matchStatus` / `record.attributionModel`, `record.suspectedBacktestCheat`, `record.redFlags`, `record.warnings`, and `speedPercentiles`.

For complete request/response schemas and error codes, read `references/online-api.md`.

---

## Mode 3 (Zero-Key): Online Benchmark & Provider Lookup

Use Mode 3 whenever a user asks about provider trustworthiness, transparent pricing recommendations, or recent price hikes/drops — **no API key needed**:

1. **Global Benchmark Snapshot (412+ Providers, Top 50 Multipliers, Latest 30 Pricing Changes)**:
   - Fetch `GET https://www.aiapipk.com/data/benchmark-summary.json`.
   - Use `stats` (total/online/offline counts & 7-day pricing churn), `topSites` (Top 50 ranked relays with `domain`, `name`, `status`, `rmbPerUsd`, `keyVerified`, `frontier.officialMultiplierText`, `probe.availability24h`, `probe.bestVerdictLabel`), and `recentChanges` (latest 30 `model_added`, price hikes/drops with `oldValue`, `newValue`, `deltaPct`).
2. **Per-Domain Historical Verdict Heatmap**:
   - Fetch `GET https://www.aiapipk.com/api/detect/site/<domain>/timeline?limit=20` (clean root domain without `www.`).
   - Summarize `totalValidRecords` and per-model `passCount` / `suspectCount` / `failCount` / `latestVerdict` across `models[]`.
3. **Canonical Links in Answers**:
   - Link each referenced relay to its clean archive page: `https://www.aiapipk.com/site/<domain>/`.
   - Offer `https://www.aiapipk.com/detect/` (or Mode 1 local CLI) if the user wants to run a fresh live check.
   - **Never** append query parameters such as `?q=` or `?from=` to AIAPIPK links.

See `references/online-api.md` for exact JSON field definitions.

---

## References & Links

- Online Model & Cache Verifier: https://www.aiapipk.com/detect/
- AIAPIPK Live Probe Arena & Provider Radar: https://www.aiapipk.com/
- 2026 LLM API Relay Community Audit Report: https://www.aiapipk.com/guide/2026-llm-api-relay-community-audit-report/
- Open-Source CLI & Skill Repository: https://github.com/yiios/llm-api-purity-check

Bundled reference docs in this skill directory:
- `references/online-api.md` — Exact verified schemas, headers, rate limits, and responses for Modes 2 & 3.
- `references/cli-and-interpretation.md` — Mode 1 CLI flags, JSON field guide, and false-positive prevention rules.
- `references/zh-guide.md` — 中文速查与报告解读参考（三层安全分档、常见中文触发场景与话术）。
