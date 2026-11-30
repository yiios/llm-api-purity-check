# llm-api-purity-check（AI API 代理验真与防降智命令行工具）

[English README](./README.md)

一个**零第三方依赖**（仅需 Node.js >= 18）的开源命令行工具，用来现场检测第三方 AI API 中转站/代理渠道是否存在 **暗中提示词注入 / 条件注入（A/B/C 单字探针）**、**模型换壳掉包（1–355 数字指纹）**、**静默降智**、**假缓存 / 掉缓存**、**暗中篡改指令或 Tools**、**假流式** 与 **输出 Token 虚报计费**。

> **不想在本地跑脚本？**  
> 可以直接使用免费、零落盘的在线检测版（完整 31 模型数字指纹库 + 10 秒 A/B/C 条件注入探针 + 鹈鹕骑自行车/斑马奔跑 SVG 实画降智对照 + 本地官方 Tokenizer 精确复算）并查看 370+ 家中转站实时监控榜单与每 3 小时价目异动雷达：  
> - 在线模型验真工具：**https://www.aiapipk.com/detect/?from=github**  
> - 实时探针竞技场与全量目录：**https://www.aiapipk.com/?from=github**

---

## 为什么做这个工具？

在 [AIAPIPK](https://www.aiapipk.com/) 持续对 370+ 家 AI API 中转站的自动化巡检与深度探针实测中，我们发现比“表面充值汇率”更隐蔽的成本黑洞包括：

1. **Prompt Caching 掉缓**：在已完成的 4 轮深度审计中，高达 **65%（13/20）** 的第三方渠道在两轮完全相同的 2.5K+ 前缀上下文下实测缓存命中率为 **0%**——对重度依赖缓存的 Claude Code / Codex 用户来说，真实花费会被放大 5~10 倍。
2. **暗中篡改上下文**：在 `/v1/responses` 回显对比中，实测捕获到渠道存在强塞系统指令（`instructions_injected`）和偷加工具定义（`tools_injected`）的现象。
3. **模型换壳与降智**：用低成本或量化模型冒充旗舰型号，或通过假流式掩盖延迟。

本工具坚持 **0 外部 npm 依赖**，代码全部透明可读，方便你在使用临时测试 Key 前自己审计每一行代码。

---

## 五大检测模块

1. **10 秒 A/B/C 单字提示词注入探针（`inject`）**：连续发出「裸单字 `"a"`」→「单字 `"a"` + 极简 3 词 `system` + 模拟 Coding Agent `User-Agent`」→「再加 1 个最小 `ping_health` 工具」三组超低耗请求（`max_tokens=8`），对比 `input_tokens` 增量并结合 `/v1/responses` 回显 Diff，精准区分 `0 注入`、`微注入`、`条件注入`（裸 curl 放行、遇到 Agent 请求头才注入）与 `重度全局注入`，且已内置 Anthropic 官方工具约 300 Token 系统开销补偿，避免直连误报。
2. **流式速度、元数据与指令防篡改（`stream`）**：实测真实 SSE TTFT 与 TPS，排查假流式整块吐出、`/v1/responses` 指令/Tools 回显篡改，以及输出 Token 明显虚报。
3. **双轮真缓存命中实测（`cache`）**：发送两轮完全一致的 2.5K+ Token TypeScript 代码前缀（Anthropic 协议自动携带 `cache_control: ephemeral`），验证真实 `cache_read_input_tokens` / `cached_tokens` 命中率与第二轮 TTFT 降幅。
4. **动态防背题逻辑推理（`logic`）**：实时随机生成双形态抽屉原理参数题，精准区分“最优策略解”与弱模型最容易掉入的“跳步陷阱解”。
5. **1–355 数字分布指纹归因（`fingerprint`）**：连续采样 3 轮约 300 个 1..355 自由整数序列，使用 Hellinger + Ordered-block 干扰投影算法比对内置 18 款 GPT / Claude 参考库（如需完整 7 大家族 31 模型参考库，可直接使用在线版 [aiapipk.com/detect/](https://www.aiapipk.com/detect/)），识别跨家族或同家族掉包。

同时支持 **OpenAI Chat（`/v1/chat/completions`）**、**OpenAI Responses（`/v1/responses`）** 和 **Anthropic Messages（`/v1/messages`）** 三种协议。

---

## 快速上手

需要 **Node.js >= 18**（零第三方依赖，支持 `npx` 一行直跑，也可克隆源码逐行审计后运行）：

```bash
# 免安装一行直跑全套 5 项检测（会根据模型名自动推断协议）
npx llm-api-purity-check \
  --base-url https://api.example.com \
  --api-key sk-your-temp-test-key \
  --model claude-sonnet-4-5

# 10 秒快检：只跑 A/B/C 单字提示词注入探针（花不到一厘钱）
npx llm-api-purity-check \
  --base-url https://api.example.com \
  --api-key sk-your-temp-test-key \
  --model claude-sonnet-4-5 \
  --checks inject

# 仅检测 OpenAI /v1/responses 的注入、真缓存与指令篡改
npx llm-api-purity-check \
  --base-url https://api.example.com \
  --api-key sk-your-temp-test-key \
  --model gpt-5 \
  --protocol openai-responses \
  --checks inject,cache,stream

# 输出 JSON 报告（适合 CI/自动化巡检）
npx llm-api-purity-check \
  --base-url https://api.example.com \
  --api-key sk-your-temp-test-key \
  --model deepseek-chat \
  --json

# 查看内置指纹库覆盖的参考模型
npx llm-api-purity-check --list-models
```

如果想先拉取源码逐行审计后再运行：

```bash
git clone https://github.com/yiios/llm-api-purity-check.git
cd llm-api-purity-check
node bin/cli.mjs --base-url https://api.example.com --api-key sk-your-temp-test-key --model claude-sonnet-4-5
npm test # 运行本地单元测试（无需联网与 Key）
```

> 安全提示：建议始终使用低限额、可随时吊销的临时测试 Key，也可通过环境变量 `LLM_API_KEY` 传入。

---

## 致谢与协议

- 由 **[AIAPIPK](https://www.aiapipk.com/)** 提取维护。
- 1–355 数字指纹算法与基础参考库基于 MIT 开源项目 [xqy2006/ModelTrace](https://github.com/xqy2006/ModelTrace) 与 [kiss-kedaya/chanshui](https://github.com/kiss-kedaya/chanshui)。
- 本项目采用 [MIT License](./LICENSE) 开源。
