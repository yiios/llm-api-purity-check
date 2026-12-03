# llm-api-purity-check（AI API 代理验真与防降智命令行工具）

[English README](./README.md) | [Coding Agent 零传 Key 技能 (SKILL.md)](./skills/aiapipk-check/SKILL.md)

一个**零第三方依赖**（仅需 Node.js >= 18）、**API Key 零上传本机直测**的开源命令行工具，用来现场检测第三方 AI API 中转站/代理渠道是否存在 **暗中提示词注入 / 条件注入（A/B/C 单字探针）**、**模型换壳掉包（38 模型 1–355 数字指纹）**、**静默降智**、**假缓存 / 掉缓存**、**暗中篡改指令或 Tools**、**伪造 Anthropic Thinking 思考签名**、**阉割图片多模态**、**假流式** 与 **输出 Token 虚报计费**（内置思考模型豁免，绝不误杀诚实思考模型）。

> **不想在本地跑脚本？**  
> 可以直接使用免费、零落盘的在线检测版（完整 38 模型数字指纹库 + 10 秒 A/B/C 条件注入探针 + 鹈鹕骑自行车/斑马奔跑 SVG 实画降智对照 + 本地官方 Tokenizer 精确复算）并查看 400+ 家中转站实时监控榜单与每 3 小时价目异动雷达：  
> - 在线模型验真工具：**https://www.aiapipk.com/detect/**  
> - 实时探针竞技场与全量目录：**https://www.aiapipk.com/**

---

## 为什么做这个工具？

在 [AIAPIPK](https://www.aiapipk.com/) 持续对 400+ 家 AI API 中转站的自动化巡检与深度探针实测中，我们发现比“表面充值汇率”更隐蔽的成本黑洞包括：

1. **Prompt Caching 掉缓**：在已完成的 4 轮深度审计中，高达 **65%（13/20）** 的第三方渠道在两轮完全相同的 2.5K+ 前缀上下文下实测缓存命中率为 **0%**——对重度依赖缓存的 Claude Code / Codex 用户来说，真实花费会被放大 5~10 倍。
2. **暗中篡改上下文**：在 `/v1/responses` 回显对比中，实测捕获到渠道存在强塞系统指令（`instructions_injected`）和偷加工具定义（`tools_injected`）的现象。
3. **模型换壳、假签名与降智**：用低成本或量化模型冒充旗舰型号、伪造或剥离 Anthropic Thinking 加密签名、静默丢弃图片多模态，或通过假流式掩盖延迟。

本工具坚持 **0 外部 npm 依赖**，代码全部透明可读，方便你在使用临时测试 Key 前自己审计每一行代码。

---

## 七大检测模块

1. **10 秒 A/B/C 单字提示词注入探针（`inject`）**：连续发出「裸单字 `"a"`」→「单字 `"a"` + 极简 3 词 `system` + 模拟 Coding Agent `User-Agent`」→「再加 1 个中性业务最小函数工具」三组超低耗请求（`max_tokens=8`），对比 `input_tokens` 增量并结合 `/v1/responses` 回显 Diff，精准区分 `0 注入`、`微注入`、`条件注入` 与 `重度全局注入`，且内置 Anthropic 官方工具约 300 Token 系统开销补偿，避免直连误报。
2. **流式速度、16 渠道指纹识别与思考模型计费豁免（`stream`）**：实测真实 SSE TTFT 与 TPS，排查假流式与 `/v1/responses` 指令/Tools 篡改；从 35+ 安全白名单响应头零额外请求识别 **16 类常见上游渠道**（Cloudflare AI Gateway / OpenRouter / LiteLLM / New-API / One-API / AWS Bedrock / Google Vertex AI / Azure OpenAI / Anthropic 官方 / OpenAI 官方 / DeepSeek 官方 / 阿里云百炼 DashScope / 火山方舟 Ark / Groq / Together AI / SiliconFlow，纯信息佐证，`unknown` 绝不扣分）；支持提取 `reasoning_content`、`thinking_delta`、`signature_delta`、`reasoning_tokens`，对思考模型执行与服务端一致的输出倍率豁免（剔除已上报 `reasoning_tokens` 重算，未拆分但存在 thinking 内容/签名时 `< 8.0x` 豁免），彻底杜绝诚实思考模型误判虚报。
3. **双轮真缓存命中实测（`cache`）**：从 4 套真实业务域动态生成两轮完全一致的 2.5K+ Token TypeScript 代码前缀（Anthropic 自动携带 `cache_control: ephemeral`），验证真实 `cache_read_input_tokens` / `cached_tokens` / `prompt_cache_hit_tokens` 命中率与第二轮 TTFT 降幅。
4. **动态防背题逻辑推理（`logic`）**：实时随机生成双形态抽屉原理参数题，精准区分“最优策略解”与弱模型最容易掉入的“跳步陷阱解”。
5. **38 模型 1–355 数字分布指纹归因（`fingerprint`）**：连续采样 3 轮约 300 个 1..355 自由整数序列，自动剥离 `us.anthropic.`、`-v1:0`、`:thinking`、`[官转]` 等常见中转前后缀，使用对称 Hellinger + 干扰投影 Ordered-block（`w=0.4`、`beta=5.0`）、退化序列预检、4 组同家族近亲簇与未入库四重绝对拟合门控，离线比对内置 **7 大家族 38 款参考模型库**（GPT、Claude、DeepSeek、Gemini、Qwen、Kimi、GLM）。
6. **Anthropic Thinking 签名加密往返验真（可选 `--verify-signature`）**：仅对 `anthropic` 协议生效。复用或采集 1 轮 `thinking + signature` 块后，追加 2 次极短续写（原样 vs 篡改 1 字符）：原样放行且篡改被拒判 `verified`（加密验真通过），篡改 1 字符仍返回 200 判 `tampered_accepted`（高危伪造/忽略签名），无签名自动 `skipped` 绝不误杀。
7. **4 色轮换 64×64 纯色 PNG 多模态辨色（可选 `--multimodal`）**：用 Node 内置 `zlib.deflateSync` 零依赖动态生成 64×64 红/蓝/绿/黄纯色 PNG，支持 `openai-chat`、`openai-responses` 与 `anthropic` 三协议，实测视觉输入是否真正透传。

同时支持 **OpenAI Chat（`/v1/chat/completions`，原生支持 GPT-5/6/o1/o3/o4 `max_completion_tokens` 与 HTTP 400 参数自动兼容重试且按需保留 `stream_options`）**、**OpenAI Responses（`/v1/responses`）** 和 **Anthropic Messages（`/v1/messages`）** 三种协议，并对 401/404/402/429/WAF 等前置异常做结构化错误分型与错误体密钥自动脱敏。

---

## 快速上手

需要 **Node.js >= 18**（零第三方依赖，支持 `npx` 一行直跑，也可克隆源码逐行审计后运行）：

```bash
# 免安装一行直跑全套 5 项核心检测（自动归一化中转前缀并推断协议）
npx llm-api-purity-check \
  --base-url https://api.example.com \
  --api-key sk-your-temp-test-key \
  --model claude-sonnet-4-5

# 10 秒快检：只跑 A/B/C 单字提示词注入探针 + 流式/渠道检查（花不到一厘钱）
npx llm-api-purity-check \
  --base-url https://api.example.com \
  --api-key sk-your-temp-test-key \
  --model claude-sonnet-4-5 \
  --checks inject,stream

# Claude 深度验真 + Thinking 签名加密往返 + 64x64 多模态辨色
npx llm-api-purity-check \
  --base-url https://api.example.com \
  --api-key sk-your-temp-test-key \
  --model claude-opus-4-6 \
  --verify-signature \
  --multimodal

# 仅检测 OpenAI /v1/responses 的注入、真缓存、指令篡改与多模态
npx llm-api-purity-check \
  --base-url https://api.example.com \
  --api-key sk-your-temp-test-key \
  --model gpt-5 \
  --protocol openai-responses \
  --checks inject,cache,stream \
  --multimodal

# 通过环境变量传 Key 并输出 JSON 报告（适合 CI / Coding Agent 自动化巡检）
LLM_API_KEY="sk-your-temp-test-key" npx llm-api-purity-check \
  --base-url https://api.example.com \
  --model deepseek-chat \
  --json

# 一键输出脱敏 Markdown 体检卡片（可直接粘贴到 Linux.do / V2EX / NodeSeek / GitHub Issue）
LLM_API_KEY="sk-your-temp-test-key" npx llm-api-purity-check \
  --base-url https://api.example.com \
  --model claude-sonnet-4-5 \
  --checks inject,stream,cache \
  --markdown

# 查看内置离线指纹库覆盖的 38 款参考模型
npx llm-api-purity-check --list-models
```

#### `--markdown` 社区粘贴卡片示例（自动脱敏 Key 与敏感参数）

```markdown
### 🔍 LLM API 纯净度实测报告 — `api.example.com`

- **综合判定**：✅ 通过（本机实测纯净，未检出注入/降智/掉缓存）
- **测试模型**：`claude-sonnet-4-5`（`anthropic`） · **上游线索**：Anthropic Official
- **测试时间**：`2026-12-02 12:36 UTC` · **工具**：[`llm-api-purity-check`](https://github.com/yiios/llm-api-purity-check)（本机零传 Key）

| 检测维度 | 状态 | 脱敏实测指标 |
| :--- | :---: | :--- |
| 提示词注入 (A/B/C) | ✅ 通过 | `zero` · bare `10` → agent `17` (+7) → tool `365` (+355) tok |
| 流式与计费 | ✅ 通过 | TTFT `420ms` · `48.5 tok/s` · 响应模型 `claude-sonnet-4-5` |
| Prompt Caching | ✅ 通过 | 命中率 `92%` · R2 `2480/2700` tok · TTFT `1120ms → 380ms` |

> 🔗 [AIAPIPK 在线零安装复测](https://www.aiapipk.com/detect/) · [400+ 中转站实时目录](https://www.aiapipk.com/directory/)
```

---

## 跨端 Agent Skill 一键安装（三层安全分档架构）

仓库内置跨生态标准化 [`aiapipk-check`](./skills/aiapipk-check/SKILL.md) Skill 与 Claude Code Plugin 清单（[`.claude-plugin/marketplace.json`](./.claude-plugin/marketplace.json)），原生兼容 **Claude Code**、**Cursor**、**Codex CLI**、**Antigravity** 及 `skills.sh` / SkillsMP / ClawHub，严格划分三层安全边界：

| 安全档位 | 工作模式 | Key 安全边界 | 核心能力 |
| :--- | :--- | :--- | :--- |
| **Mode 1（默认）** | **本机零上传 CLI** | **仅本机直连目标站**，零上传、不回显明文 | 本机运行 `npx -y llm-api-purity-check`（10s 快检、全套 5 项、`--verify-signature`、`--multimodal`、`--markdown`、`--json`）。 |
| **Mode 2（显式确认）** | **AIAPIPK 在线全面体检** | **默认优先引导浏览器 `/detect/`**；严禁读取本机环境变量/配置文件 Key 发往远端，仅在通过三重硬闸门后用临时 Key 调在线 API | 解锁在线独有 4 项高阶能力：鹈鹕/斑马 2D SVG 官图对照、精确官方 Tokenizer 输出复算、经典糖果 + 动态防背题双题防放水、去敏公开报告页 `/detect/report/:jobId`；同时支持**零 Key 只读解读**任意公开报告链接。 |
| **Mode 3（零 Key）** | **在线榜单与站点历史核查** | **全程无需任何 Key**（纯只读 `GET`） | 直接读取 412+ 站存活与 Top 50 官价倍率/近 30 条调价异动（`benchmark-summary.json`）及单站历史实测热力时间线（`/api/detect/site/:domain/timeline`）。 |

### 多端一键安装

```bash
# 通用跨端安装（skills.sh — 自动适配 Claude Code / Cursor / Codex / Antigravity 等）
npx skills add yiios/llm-api-purity-check
```

**Claude Code 插件市场安装**：

```text
/plugin marketplace add yiios/llm-api-purity-check
/plugin install aiapipk-check@aiapipk-skills
```

**手动目录安装**（可将 `skills/aiapipk-check/` 整个目录含 `references/` 复制到 `~/.claude/skills/`、`~/.cursor/skills/`、`~/.codex/skills/` 或 `~/.agents/skills/`）：

```bash
# 示例：安装到 Antigravity（其他客户端替换 ~/.agents/skills 为对应目录即可）
mkdir -p ~/.agents/skills/aiapipk-check/references && \
curl -fsSL https://raw.githubusercontent.com/yiios/llm-api-purity-check/main/skills/aiapipk-check/SKILL.md -o ~/.agents/skills/aiapipk-check/SKILL.md && \
curl -fsSL https://raw.githubusercontent.com/yiios/llm-api-purity-check/main/skills/aiapipk-check/references/online-api.md -o ~/.agents/skills/aiapipk-check/references/online-api.md && \
curl -fsSL https://raw.githubusercontent.com/yiios/llm-api-purity-check/main/skills/aiapipk-check/references/cli-and-interpretation.md -o ~/.agents/skills/aiapipk-check/references/cli-and-interpretation.md && \
curl -fsSL https://raw.githubusercontent.com/yiios/llm-api-purity-check/main/skills/aiapipk-check/references/zh-guide.md -o ~/.agents/skills/aiapipk-check/references/zh-guide.md
```

安装后可直接向 Agent 提问：
- *“帮我测一下当前 API 中转站有没有注入、换壳、降智或掉缓存。”*（Mode 1 本机零上传）
- *“xxx.com 靠不靠谱？推荐几个便宜透明的 Claude/GPT 中转站，最近谁涨降价了？”*（Mode 3 零 Key）
- *“帮我解读这份 AIAPIPK 检测报告：`https://www.aiapipk.com/detect/report/suite_...`”*（Mode 2 零 Key 只读）

更多社区中转站实测方法与统计见 [2026 LLM API 中转站社区审计报告](https://www.aiapipk.com/guide/2026-llm-api-relay-community-audit-report/)。

如果想先拉取源码逐行审计后再运行：

```bash
git clone https://github.com/yiios/llm-api-purity-check.git
cd llm-api-purity-check
node bin/cli.mjs --base-url https://api.example.com --api-key sk-your-temp-test-key --model claude-sonnet-4-5
npm test # 运行本地单元测试（无需联网与 Key）
```

> 安全提示：建议始终使用低限额、可随时吊销的临时测试 Key，并优先通过环境变量 `LLM_API_KEY` 传入。

---

## 致谢与协议

- 由 **[AIAPIPK](https://www.aiapipk.com/)** 提取维护。
- 1–355 数字指纹算法与基础参考库基于 MIT 开源项目 [xqy2006/ModelTrace](https://github.com/xqy2006/ModelTrace) 与 [kiss-kedaya/chanshui](https://github.com/kiss-kedaya/chanshui)。
- 本项目采用 [MIT License](./LICENSE) 开源。
