---
name: aiapipk-check
description: 使用开源零依赖 CLI（npx llm-api-purity-check）在用户本机直接检测当前或指定的第三方 AI API 中转站/代理渠道是否纯净（暗中提示词注入、条件注入、假流式、输出虚报计费与思考模型豁免、假缓存、38 模型数字指纹防换壳、Anthropic Thinking 签名加密验真、64x64 多模态辨色透传与 16 渠道上游指纹识别）。全程 API Key 零上传本机直测，适用于 Claude Code、Cursor、Codex、Antigravity 等 Coding Agent。
---

# AIAPIPK 本机零传 Key 验真技能（`aiapipk-check`）

当用户想验证自己当前正在使用（或打算充值）的第三方 AI API 中转站/代理是否存在**暗中提示词注入、条件注入、掉 Prompt Cache、模型换壳掉包、静默降智、伪造 Thinking 签名、阉割图片多模态、假流式或虚报 Token**时，使用本技能在**用户本机直接运行**开源零依赖工具 `npx llm-api-purity-check`。

## 核心能力与安全红线

- **API Key 零上传**：所有请求由本机 `npx llm-api-purity-check` 直接发往用户指定的目标中转 API，**绝不**将 API Key 发送、上传或粘贴到任何第三方网站、服务器或远端日志。
- **严禁回显明文 Key**：
  - 优先通过子进程环境变量（`LLM_API_KEY` / `OPENAI_API_KEY` / `ANTHROPIC_API_KEY`）传入，不要把明文 Key 写入持久命令历史或聊天回复；
  - 向用户展示命令或报错时，必须将密钥脱敏为 `sk-****...`（CLI 内置错误体脱敏，Agent 仍须二次自检）。
- **零外部依赖、高兼容**：
  - 自动剥离中转常见模型前后缀（如 `us.anthropic.`、`-v1:0`、`:thinking`、`[官转]`）并自动推断协议；
  - 原生兼容现代推理模型（GPT-5/6/o1/o3/o4 `max_completion_tokens` 与 HTTP 400 参数自动兼容重试，保留 `stream_options` 不伤缓存判定）；
  - 内置与服务端一致的**思考模型计费豁免**（绝不误杀诚实思考模型）与 **38 模型 7 大家族离线数字指纹库**（对称 M2 算法 + 近亲簇 + OOD 门控）。

## 一键安装到各大 Coding Agent（面向用户参考）

将本文件放到对应客户端的技能目录即可生效：

| Coding Agent | 全局技能目录（推荐） | 项目级目录 |
| :--- | :--- | :--- |
| **Claude Code** | `~/.claude/skills/aiapipk-check/SKILL.md` | `.claude/skills/aiapipk-check/SKILL.md` |
| **Cursor** | `~/.cursor/skills/aiapipk-check/SKILL.md` | `.cursor/skills/aiapipk-check/SKILL.md` |
| **Codex CLI** | `~/.codex/skills/aiapipk-check/SKILL.md` | `.codex/skills/aiapipk-check/SKILL.md` |
| **Antigravity** | `~/.agents/skills/aiapipk-check/SKILL.md` | `.agents/skills/aiapipk-check/SKILL.md` |

一行快速安装命令（示例以 `~/.agents/skills/aiapipk-check` 为例，按客户端替换目标目录即可）：

```bash
mkdir -p ~/.agents/skills/aiapipk-check && \
curl -fsSL https://raw.githubusercontent.com/yiios/llm-api-purity-check/main/skills/aiapipk-check/SKILL.md \
  -o ~/.agents/skills/aiapipk-check/SKILL.md
```

## 第一步：自动识别本机中转配置（不打印明文 Key）

优先检查当前客户端的环境变量或配置文件（仅确认是否存在并直接注入子进程环境，绝不把 Key 原文输出给用户或日志）：

| 客户端 / 协议 | 常见环境变量 / 本地配置 | 推荐 `--protocol` |
| :--- | :--- | :--- |
| **Claude Code / Anthropic** | `ANTHROPIC_BASE_URL`、`ANTHROPIC_AUTH_TOKEN` 或 `ANTHROPIC_API_KEY`、`ANTHROPIC_MODEL`（或 `~/.claude/settings.json` 的 `env`） | `anthropic`（含 `claude`/`opus`/`sonnet`/`haiku`/`fable` 时自动推断，自动剥离 `us.anthropic.`/`[官转]`/`-v1:0`） |
| **Codex CLI / OpenAI Responses** | `OPENAI_BASE_URL`、`OPENAI_API_KEY`、`OPENAI_MODEL`（或 `~/.codex/config.toml`） | `openai-responses`（检测 `/v1/responses` 时建议显式指定） |
| **Cursor / 通用 OpenAI Chat** | `LLM_BASE_URL` / `OPENAI_BASE_URL`、`LLM_API_KEY` / `OPENAI_API_KEY`、`LLM_MODEL` | `openai-chat`（默认推断） |

若本地未配置，直接向用户索取目标 `--base-url`、`--model` 与临时测试 Key（建议优先用低限额、可随时吊销的测试 Key）。

## 第二步：分层执行本机检测（低成本优先）

确保本机 Node.js >= 18。优先带 `--json` 输出以便精准解析全部结构化字段。

### 1. 10 秒快检（默认首轮推荐，花不到一厘钱）

```bash
LLM_API_KEY="$TARGET_KEY" npx -y llm-api-purity-check \
  --base-url "$TARGET_BASE_URL" \
  --model "$TARGET_MODEL" \
  --checks inject,stream \
  --json
```

> 若测 OpenAI `/v1/responses`（如 Codex 中转），追加 `--protocol openai-responses`。

### 2. 全套深度验真（5 大核心项：注入 + 流式/计费 + 真缓存 + 防降智逻辑 + 38 模型指纹）

```bash
LLM_API_KEY="$TARGET_KEY" npx -y llm-api-purity-check \
  --base-url "$TARGET_BASE_URL" \
  --model "$TARGET_MODEL" \
  --checks inject,stream,cache,logic,fingerprint \
  --rounds 3 \
  --json
```

### 3. 进阶专项硬核验真（按需加开关）

- **Anthropic Thinking 签名加密往返验真（`--verify-signature`）**：仅对 `anthropic` 协议生效。拿到真实 `thinking + signature` 后，仅追加 2 次 16-token 极短续写（原样 vs 篡改 1 字符），戳穿伪造/剥离官方思考签名的假渠道；若上游未返回签名则自动 `skipped`，绝不误杀。
- **4 色轮换 64×64 纯色 PNG 多模态辨色透传（`--multimodal`）**：动态生成 64×64 纯色 PNG（红/蓝/绿/黄），验证中转是否真正把图片透传给视觉模型（支持 `openai-chat` / `openai-responses` / `anthropic` 三协议）。

```bash
# Claude 中转一站式深度体检 + Thinking 签名加密往返 + 多模态辨色
LLM_API_KEY="$TARGET_KEY" npx -y llm-api-purity-check \
  --base-url "$TARGET_BASE_URL" \
  --model "$TARGET_MODEL" \
  --verify-signature \
  --multimodal \
  --json
```

查看内置 38 款参考模型清单：

```bash
npx -y llm-api-purity-check --list-models
```

## 第三步：用人话向用户解读 JSON 报告

严格区分**前置连通异常**与**真实作弊风险**，绝不把 401/404/429/WAF 报错误判成模型造假：

### 1. 前置错误分型（`status === "error"`）

- `auth_error`（401/403）：Key 无效、过期或无当前协议权限。
- `model_not_found`（404 / 无可用渠道）：模型名拼写不对、分组未配置或 `--protocol` 选错。
- `quota_exhausted`（402 / 余额不足）：测试 Key 余额/额度耗尽。
- `rate_limited`（429/529）：上游限流或过载，稍后重试。
- `waf_blocked`：触发 Cloudflare / WAF 拦截，属网络访问问题而非模型作弊。

### 2. 逐项解读 7 大维度与 16 渠道指纹

- **上游渠道线索（`upstreamChannel`）**：零额外请求从 35+ 安全白名单响应头识别 16 类常见渠道（Cloudflare AI Gateway / OpenRouter / LiteLLM / New-API / One-API / AWS Bedrock / Google Vertex AI / Azure OpenAI / Anthropic Official / OpenAI Official / DeepSeek Official / Alibaba DashScope / Volcengine Ark / Groq / Together AI / SiliconFlow）。**仅作纯信息佐证，`unknown` 绝不扣分。**
- **提示词注入（`results.inject`）**：`zero`（纯净）、`micro_injection`（轻度开销）、`conditional_injection` / `conditional_tool_injection`（裸请求放行、遇到 Agent UA 或工具才暗中注词）、`heavy_injection` / `tamper_detected`（重度全局注入或 `/v1/responses` 回显指令/工具篡改）。
- **流式、计费与思考模型豁免（`results.stream`）**：汇报 `ttftMs`、`tps`、`responseModel`、`fakeStreamSuspect`。若 `thinkingExempt === true`（已扣除 `reasoningTokens`，或存在真实 `thinkingChars` / 思考签名且倍率 `< 8.0x`），明确告知用户“属于诚实思考消耗，已自动豁免，未判虚报”。仅 `billingInflationSuspect === true` 时才报虚报计费风险。
- **真 Prompt Caching（`results.cache`）**：`cacheHitRate >= 0.6` 正常；`0%` 提示掉缓存/假缓存风险，Coding Agent 长期费用会被放大 5~10 倍。
- **动态防降智推理（`results.logic`）**：对比 `parsed` 与 `expected`；若 `hitTrap === true` 说明掉入弱模型常见跳步陷阱，存在降智嫌疑。
- **38 模型 1–355 数字指纹（`results.fingerprint`）**：
  - `matched`：与宣称模型吻合（若 `siblingClusterMatched === true`，温和说明“命中同家族近亲簇，属正常统计重叠”）。
  - `not_in_bank`：未入库或绝对拟合度未过门控（`topRawH`/`topRawOB`/`topJsSimilarity`），已保守拒识。
  - `low_confidence`：样本波动或命中非直连/老化基线（参考 `baselineProvenanceWarning`），不作红牌定性。
  - `mismatch` / `family_mismatch`：高置信度指向其他型号或跨家族模型，附 `topCandidates` 前 3 名提示换壳风险。
- **Thinking 签名加密往返（`results.signature`，启用 `--verify-signature` 时）**：
  - `verified`（通过）：原样签名放行（200）且篡改 1 字符被加密校验拒绝（400/422），证明经过真实 Anthropic 签名验证。
  - `tampered_accepted`（高危 `fail`）：篡改 1 字符后的假签名仍返回 200，高度怀疑上游剥离或伪造了 Claude Thinking 签名。
  - `intact_rejected`（警告 `warn`）：原样签名被拒，可能存在跨轮路由漂移或块字段损坏。
  - `skipped`（信息 `info`）：非 Anthropic 协议或模型未开启/未返回签名，绝不扣分。
- **64×64 纯色 PNG 多模态（`results.multimodal`，启用 `--multimodal` 时）**：对比 `expectedColor` 与 `detectedColor`，通过则证明图像已真实透传并被视觉模型正确辨色；答错颜色或丢图判 `fail`；若上游明确返回该模型不支持视觉则报 `warn`（`vision_unsupported`）。

## 第四步：给出可执行建议

- 全项通过：简明给出“当前中转配置本机实测纯净”的结论，提醒定期复测。
- 检出高风险（注入 / 0% 缓存 / 虚报 / 换壳 / 伪造签名 / 丢图）：按严重程度列出具体实测证据，并附上 `report.links` 引导用户在 [AIAPIPK 目录雷达](https://www.aiapipk.com/directory/) 核查该站历史口碑与实时状态，或前往 [AIAPIPK 在线验真](https://www.aiapipk.com/detect/) 补充 Pelican/Zebra SVG 实画对照与精确 Tokenizer 复算。
