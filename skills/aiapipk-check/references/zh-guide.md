# AIAPIPK 中转站验真技能 · 中文速查指南

本文档为 `aiapipk-check` 的中文辅助参考，帮助 Agent 用自然、准确、无误杀的中文向用户汇报检测结果与行情核查结论。核心安全红线与完整协议以主文件 `SKILL.md` 及 `references/online-api.md` 为准。

---

## 一、三层安全分档速览（不可突破）

1. **Mode 1（默认 · 本机零上传 CLI）**：
   - 在用户本机运行 `npx -y llm-api-purity-check`，请求只直连用户指定的 `--base-url`，**API Key 零上传到任何第三方平台**。
   - 优先通过子进程环境变量 `LLM_API_KEY` 传入，**绝不在终端回显或聊天回复中暴露明文 Key**（脱敏为 `sk-****...`）。
2. **Mode 2（显式确认 · AIAPIPK 在线全面体检）**：
   - **硬性禁令**：**严禁**自动读取本机环境变量或配置文件里的 Key（如 `ANTHROPIC_API_KEY`、`ANTHROPIC_AUTH_TOKEN`、`OPENAI_API_KEY`、`~/.claude/settings.json`、`~/.codex/config.toml`）并发送到远端接口！
   - 默认优先给出浏览器在线入口 `https://www.aiapipk.com/detect/` 让用户亲自填入低限额临时 Key 实测。
   - 仅当**同时满足三重硬闸门**时，才允许 Agent 直接调用 `POST https://www.aiapipk.com/api/detect/suite`：
     1. 用户明确要求 Agent 发起在线全面体检；
     2. 用户手动粘贴了一个低限额、可随时吊销的临时测试 Key；
     3. 用户明确同意将该临时 Key 发往 `https://www.aiapipk.com/api/detect/suite` 做单次内存探测（服务端用完即清空内存、不落盘数据库与日志）。
   - **例外（零 Key 只读）**：若用户粘贴了去敏公开报告链接 `https://www.aiapipk.com/detect/report/<jobId>`，可直接免 Key 调用 `GET https://www.aiapipk.com/api/detect/records/public/<jobId>` 解读报告。
3. **Mode 3（零 Key · 在线榜单与站点历史核查）**：
   - 全程无需任何 API Key，不读取任何本地敏感文件，仅只读拉取：
     - `https://www.aiapipk.com/data/benchmark-summary.json`（412+ 站存活状态、Top 50 官价倍率与探针评分、近 30 条调价/上架异动）
     - `https://www.aiapipk.com/api/detect/site/<domain>/timeline`（某站各模型近 20 次有效社区实测热力时间线）

---

## 二、常见中文意图路由

- **“帮我测一下当前/这个中转站有没有注入、换壳、降智、掉缓存、假签名”** → **Mode 1（默认）**，先跑 10 秒快检 `--checks inject,stream --json` 或全套 5 项，Claude 协议按需追加 `--verify-signature`、`--multimodal`。
- **“生成一张可以发到 Linux.do / V2EX / NodeSeek 的脱敏报告卡片”** → **Mode 1** 追加 `--markdown`（注意与 `--json` 互斥）。
- **“想跑鹈鹕/斑马 2D SVG 官图对照、精确官方 Tokenizer 复算、经典糖果+动态防背题双题、生成公开报告链接”** → **Mode 2**，先推 `https://www.aiapipk.com/detect/`；仅在通过三重硬闸门后调在线 API。
- **“帮我看看这份检测报告：`https://www.aiapipk.com/detect/report/suite_xxx`”** → **Mode 2 只读免 Key** 调 `/api/detect/records/public/:jobId`。
- **“xxx.com 这家中转站靠不靠谱 / 推荐几个便宜透明的 Claude 或 GPT 中转站 / 最近有哪些中转站涨降价了”** → **Mode 3 零 Key** 查 `benchmark-summary.json` + `/api/detect/site/<domain>/timeline`，并附上规范档案链接 `https://www.aiapipk.com/site/<domain>/` 与 `https://www.aiapipk.com/detect/`（零 `?q=` / `?from=` 参数）。

---

## 三、中文解读避坑要点

- **前置报错绝不判造假**：`auth_error`（401/403 鉴权失败）、`model_not_found`（模型未配置或协议不匹配）、`quota_exhausted`（测试 Key 余额不足）、`rate_limited`（429/529 限流过载）、`waf_blocked`（Cloudflare/WAF 拦截）均属于连通或配置异常，明确提示排查方式，不得扣上“换壳/造假”帽子。
- **思考模型计费豁免**：当 `thinkingExempt === true` 时，说明已对 `reasoningTokens` 或真实思考内容/签名做了豁免，属于诚实思考消耗而非虚报；仅 `billingInflationSuspect === true` 时提示输出虚报风险。
- **中性信息不扣分**：`upstreamChannel.channel === "unknown"`、`signature.verdict === "skipped"`、`fingerprint.claimedMatchStatus === "not_in_bank"` 或 `"low_confidence"` 均不做红牌定性。
- **在线双题防放水**：若在线报告中 `suspectedBacktestCheat === true`（经典糖果题答对但随机动态题答错），重点提醒用户警惕针对常见测试题的特殊路由/放水行为。
