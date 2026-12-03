# AIAPIPK Online API Reference (Modes 2 & 3)

Exact endpoint specifications verified directly against `api-monitor-server` (`src/routes/detect.ts`, `src/controllers/detectController.ts`, `src/services/modelDetectService.ts`, `src/services/detectRecordService.ts`, `src/middlewares/rateLimiter.ts`) and live `/data/benchmark-summary.json`.

---

## Security Reminder (Mode 2 vs. Mode 3)

- **Mode 3 endpoints** (`/data/benchmark-summary.json`, `/api/detect/site/:domain/timeline`) and **public report lookup** (`/api/detect/records/public/:jobId`) are **zero-key, read-only `GET`** endpoints.
- **Mode 2 suite submission** (`POST /api/detect/suite`) accepts a temporary `apiKey` in the request body. **NEVER** read local env vars (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, etc.) or local config files (`~/.claude/settings.json`, `~/.codex/config.toml`) for this endpoint. Only invoke it when all three hard gates in `SKILL.md` are explicitly satisfied.
- **Server-side ephemeral key handling**: `startSuiteDetect` holds `ephemeralKey` only in local execution memory during the job, explicitly clears `ephemeralKey = ''` in `finally`, scrubs error excerpts, strips secret keys from persisted evidence (`<= 16 KB`), and never stores API keys in the database or public reports.

---

## 1. Mode 2: Start Online Full Suite

### Request

```http
POST https://www.aiapipk.com/api/detect/suite
Content-Type: application/json
X-Detect-Client: <optional-client-id-8-to-128-chars>
```

JSON body:

| Field | Type | Required | Allowed Values / Constraints | Default |
| :--- | :--- | :---: | :--- | :--- |
| `baseUrl` | string | Yes | Public `http://` or `https://` API base URL. Private IPs, localhost, SSRF targets, and embedded URL credentials are rejected (`400`). | — |
| `apiKey` | string | Yes | 6–512 chars. Must be a **user-pasted, low-limit, revocable temporary key** after passing all 3 hard gates. | — |
| `modelName` | string | Yes | 1–120 chars (e.g. `claude-sonnet-4-5`, `gpt-5`, `deepseek-chat`). | — |
| `protocol` | string | No | `"auto"` \| `"openai_chat"` \| `"openai_responses"` \| `"anthropic_messages"` | `"auto"` |
| `tier` | string | No | `"quick"` \| `"standard"` (any non-`"standard"` value resolves to `"quick"`) | `"quick"` |
| `effort` | string | No | `"low"` \| `"medium"` \| `"high"` (suite locks effective effort to `"high"` for cross-site fairness) | `"high"` |
| `publishDrawing` | boolean | No | `true` to include Pelican 2D SVG preview in public report; `false` to keep SVG private | `true` |

### Rate Limits & Concurrency Guards

- **Per-IP rate limit** (`detectStartLimiter`): **20 requests / hour** -> HTTP `429` (`{ "status": "error", "statusCode": 429, "message": "..." }`, standard `RateLimit-*` headers enabled).
- **Per-client concurrency lock**: At most **1 active suite** per `X-Detect-Client` (if `>= 8` chars) or client IP -> HTTP `400`.
- **Global concurrency cap**: At most **12 active jobs** server-wide -> HTTP `400` (retry after ~15s).
- **Validation / SSRF / DNS errors**: HTTP `400` with `{ "message": "..." }`.

### Response (`202 Accepted`)

```json
{
  "jobId": "suite_a1b2c3d4e5f60718",
  "accessToken": "<32-char-hex-token>",
  "snapshot": {
    "jobId": "suite_a1b2c3d4e5f60718",
    "mode": "suite",
    "status": "queued",
    "endpointHost": "api.example.com",
    "modelName": "claude-sonnet-4-5",
    "requestedProtocol": "auto",
    "resolvedProtocol": "anthropic_messages",
    "progressPercent": 4,
    "currentStep": "...",
    "createdAt": "2026-12-03T02:30:00.000Z",
    "startedAt": null,
    "finishedAt": null,
    "suite": { "...": "..." }
  }
}
```

---

## 2. Mode 2: Poll Suite Progress & Result

### Request

```http
GET https://www.aiapipk.com/api/detect/jobs/:jobId
X-Detect-Token: <accessToken-from-startSuite>
```

- Missing `X-Detect-Token`: HTTP `401` (`{ "message": "缺少任务凭证" }`).
- Unknown/mismatched token or expired job: HTTP `404` (jobs remain in memory for **30 minutes**, max 200 stored jobs).
- Poll every **3–5 seconds** until `status === "completed"` or `status === "failed"`.

### Key Snapshot Fields (`DetectJobSnapshot`)

- Top-level: `jobId`, `mode`, `status` (`"queued" | "running" | "completed" | "failed"`), `endpointHost`, `modelName`, `requestedProtocol`, `resolvedProtocol`, `protocolFallbackNote`, `progressPercent` (0–100), `currentStep`, `createdAt`, `startedAt`, `finishedAt`, `errorMessage`, `keyBilling`.
- `suite` (`SuiteJobResult`):
  - `verdict`: `"pass" | "suspect" | "fail" | "incomplete"`
  - `verdictLabel`, `verdictSummary`, `verdictPath[]`
  - `objectiveReady`: `true` once fingerprint + classic Candy + dynamic anti-cheat finish (Pelican 2D SVG may still be generating in background)
  - `suspectedBacktestCheat`: `true` if classic Candy passed (`ok`) while randomized Dynamic puzzle failed (`wrong`)
  - `checksCompleted`, `checksTotal` (`4`)
  - `preflightErrorKind`: `"auth_error" | "model_not_found" | "quota_exhausted" | "rate_limited" | "waf_blocked" | "endpoint_error" | null`
  - `preflightTroubleshooting`: human-readable troubleshooting hint when preflight failed
  - `redFlags[]`, `warnings[]`, `notices[]`
  - `channelSignature`: `{ channel, label, confidence, signals[] }`
  - `signatureRoundtrip`: `{ status: "verified" | "tampered_accepted" | "intact_rejected" | "skipped" | "error", reason, checkedAt }`
  - `speedPercentiles`: `{ modelName, windowDays, sampleCount, ttftBeatPct, tpsBeatPct, medianTtftMs, medianTps } | null`
  - `modules`:
    - `fingerprint`: `{ status, data: FingerprintJobResult }` (includes exact tokenizer billing recount, A/B/C injection probe, 38-model 1–355 numerical attribution, cache & tools checks)
    - `candy`: `{ status, data: { expectedAnswer, trapAnswer, run } }`
    - `dynamic`: `{ status, data: { expectedAnswer, trapAnswer, run } }`
    - `drawing`: `{ status, data: IqDrawingRun }` (`outcome`, `svgBytes`, `elementCount`, `totalMs`, `billingFraud`)
  - `metrics`: `{ avgTtftMs, avgTps, maxOutputTokenRatio, injectionTier, injectionSummary, totalDurationMs }`
  - `copyableReport`: ready-to-share Chinese text summary

### Public Report Page URL

Once `status === "completed"` and persisted, the de-identified public report is viewable at:

```text
https://www.aiapipk.com/detect/report/<jobId>
```

---

## 3. Mode 2 (Zero-Key Read-Only): Fetch Public Report by `jobId`

### Request

```http
GET https://www.aiapipk.com/api/detect/records/public/:jobId
```

- `jobId` must match `/^(suite|iq|fp)_[a-zA-Z0-9_-]{6,64}$/` (invalid -> `400`; missing -> `404`).
- Optional query: `?download=1` returns an attachment JSON evidence bundle (`{ exportedAt, schemaVersion, kind, record, evidence, speedPercentiles }`).
- **No API key required.**

### Response (`PublicDetectReportDetail`)

```json
{
  "kind": "suite | fingerprint | iq",
  "speedPercentiles": {
    "modelName": "claude-sonnet-4-5",
    "windowDays": 14,
    "sampleCount": 42,
    "ttftBeatPct": 78,
    "tpsBeatPct": 65,
    "medianTtftMs": 950,
    "medianTps": 54.2
  },
  "record": {
    "jobId": "suite_...",
    "endpointHost": "api.example.com",
    "directoryDomain": "example.com",
    "directoryName": "Example Relay",
    "modelName": "claude-sonnet-4-5",
    "protocol": "anthropic_messages",
    "verdict": "pass",
    "verdictLabel": "...",
    "verdictSummary": "...",
    "attributionModel": "claude-sonnet-4-5",
    "attributionProb": 0.96,
    "matchStatus": "matched",
    "injectionTier": "zero",
    "injectionSummary": "...",
    "candyOutcome": "ok",
    "dynamicOutcome": "ok",
    "suspectedBacktestCheat": false,
    "drawingOutcome": "ok",
    "svgBytes": 14200,
    "elementCount": 86,
    "avgTtftMs": 620,
    "avgTps": 61.4,
    "maxOutputRatio": 1.02,
    "channelSignature": { "channel": "anthropic_official", "label": "Anthropic Official", "confidence": "high", "signals": [] },
    "signatureRoundtrip": { "status": "verified" },
    "redFlags": [],
    "warnings": [],
    "evidence": {},
    "createdAt": "2026-12-03T02:10:00.000Z"
  }
}
```

- For `kind: "fingerprint"`, `record` includes `score`, `verdict`, `attributionModel`, `attributionProb`, `matchStatus`, `injectionTier`, `channelSignature`, `signatureRoundtrip`, `evidence`, `redFlags`, `warnings`, `avgTtftMs`, `avgTps`.
- For `kind: "iq"`, `record` includes `kind` (`"drawing" | "reasoning"`), `questionId`, `plannedRuns`, `okCount`, `wrongCount`, `errorCount`, `verdict`, `officialCompareLabel`, `officialRatioPct`, `svgBytes`, `elementCount`, `normalVotes`, `degradedVotes`.

---

## 4. Mode 3 (Zero-Key): Global Benchmark Summary

### Request

```http
GET https://www.aiapipk.com/data/benchmark-summary.json
```

Static JSON snapshot refreshed periodically. **No API key required.**

### Verified Top-Level Schema

- `schemaVersion` (`"1.0"`), `updatedAt` (ISO timestamp)
- `source`: `{ name, nameEn, url, directoryUrl, detectUrl, changesUrl, feedUrl, methodologyUrl }`
- `stats`:
  - `totalProviders`, `onlineProviders`, `degradedProviders`, `offlineProviders`
  - `withAutoPricing`, `withKnownRate`, `activeProbeTargets`, `activeProbeSites`, `fingerprintBankModels` (`38`)
  - `pricingChanges7d`: `{ trackedSites, trackedGroups, hikes7d, drops7d, additions7d, removals7d }`
- `topSites` (Top 50 ranked providers):
  - `rank`, `domain`, `name`, `siteUrl` (`https://www.aiapipk.com/site/<domain>/`), `badgeUrl`
  - `status` (`"online" | "degraded" | "offline"`), `latencyMs`, `panelType`
  - `rateTier`, `rateTierLabel`, `rmbPerUsd`, `hasAutoPricing`, `autoModelCount`, `keyVerified`, `tags[]`
  - `frontier`: `{ primaryModel, discountFold, officialMultiplier, officialMultiplierText, familyHighlights: [{ family, modelLabel, officialMultiplier, discountFold }] }`
  - `probe`: `{ activeModels, availability24h, avgTtftMs, avgTps, bestVerdict, bestVerdictLabel }` (may be `null` if not actively probed)
- `recentChanges` (latest 30 pricing/model events):
  - `id`, `detectedAt`, `domain`, `siteUrl`, `groupName`, `modelName`, `eventType`, `eventTypeLabel`, `oldValue`, `newValue`, `deltaPct`

---

## 5. Mode 3 (Zero-Key): Per-Domain Verdict Timeline

### Request

```http
GET https://www.aiapipk.com/api/detect/site/:domain/timeline?limit=20
```

- `:domain`: lowercase root domain without `www.` (e.g. `qfgapi.com`). Invalid domain -> HTTP `400`.
- `limit`: optional integer `1..50` (default `20` recent valid runs per model; excludes `incomplete` preflight errors).
- `Cache-Control: public, max-age=60, s-maxage=120`.
- **No API key required.**

### Response (`SiteVerdictTimelineResponse`)

```json
{
  "domain": "qfgapi.com",
  "limitPerModel": 20,
  "totalValidRecords": 3,
  "models": [
    {
      "modelName": "deepseek-v4.1-flash-1017",
      "totalCount": 2,
      "passCount": 2,
      "suspectCount": 0,
      "failCount": 0,
      "latestVerdict": "pass",
      "latestAt": "2026-11-29T12:47:06.596Z",
      "cells": [
        {
          "jobId": "fp_0988c160713453da",
          "kind": "fingerprint",
          "verdict": "pass",
          "verdictLabel": "...",
          "modelName": "deepseek-v4.1-flash-1017",
          "attributionModel": "DeepSeek-V4.1-Flash-1017",
          "attributionProb": 0.935,
          "matchStatus": "matched",
          "createdAt": "2026-11-26T12:30:22.951Z"
        }
      ]
    }
  ]
}
```

Always link the inspected domain to its canonical archive page: `https://www.aiapipk.com/site/<domain>/` (no `?q=` or `?from=` query params).
