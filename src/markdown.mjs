/**
 * Forum-ready Markdown audit card formatter (`--markdown`).
 * Produces concise, secret-redacted GFM output directly pasteable into
 * Linux.do, V2EX, NodeSeek, and GitHub Issues.
 */

import {
  AIAPIPK_DETECT_URL,
  AIAPIPK_DIRECTORY_URL,
  AIAPIPK_ORIGIN,
  buildCanonicalSiteUrl,
  extractRootDomain,
  hasAuditIssue,
  inferModelTagSlug,
} from './links.mjs';

const REPO_URL = 'https://github.com/yiios/llm-api-purity-check';

const TAG_DISPLAY_NAME = {
  claude: 'Claude',
  openai: 'OpenAI',
  gemini: 'Gemini',
  deepseek: 'DeepSeek',
};

export function redactSecrets(text) {
  return String(text ?? '')
    .replace(/\b(Bearer\s+)[A-Za-z0-9._-]{8,}\b/gi, '$1[REDACTED]')
    .replace(/\b(sk-[A-Za-z0-9_-]{6,})\b/gi, '[REDACTED_KEY]')
    .replace(/([?&](?:api[_-]?key|key|token|auth)=)[^&\s]+/gi, '$1[REDACTED]')
    .replace(/\/\/[^/\s:@]+:[^/\s@]+@/g, '//[REDACTED]@');
}

function escapeCell(text) {
  return redactSecrets(text)
    .replace(/\r?\n+/g, ' ')
    .replace(/\|/g, '\\|')
    .trim();
}

export function sanitizeTargetDisplay(baseUrl) {
  const raw = String(baseUrl || '').trim();
  if (!raw) return 'unknown-endpoint';
  try {
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    const host = (u.hostname || '').toLowerCase();
    if (!host) return 'unknown-endpoint';
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return 'localhost';
    if (/^(\d{1,3}\.){3}\d{1,3}$/.test(host)) {
      const octets = host.split('.');
      return `${octets[0]}.${octets[1]}.*.*`;
    }
    return host;
  } catch {
    return 'custom-endpoint';
  }
}

function statusBadge(status, detail) {
  if (status === 'pass') return '✅ 通过';
  if (status === 'fail') return '❌ 异常';
  if (status === 'warn') return '⚠️ 警告';
  if (status === 'info') return 'ℹ️ 信息';
  if (status === 'error') return detail ? `⛔ 错误 (${detail})` : '⛔ 错误';
  return 'ℹ️ 未知';
}

function formatUtcTimestamp(iso) {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) return String(iso || '');
  return d.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
}

export function computeOverallVerdict(results = {}) {
  const entries = Object.values(results || {}).filter((v) => v && typeof v === 'object');
  if (entries.length === 0) {
    return { level: 'info', badge: 'ℹ️ 未执行检测项' };
  }
  if (hasAuditIssue(results)) {
    return { level: 'fail', badge: '❌ 检出异常风险（建议核查下表标红项）' };
  }
  const allError = entries.every((r) => r.status === 'error');
  if (allError) {
    return { level: 'error', badge: '⛔ 前置连通/鉴权异常（未完成有效性判定）' };
  }
  const hasWarnOrErr = entries.some((r) => r.status === 'warn' || r.status === 'error');
  if (hasWarnOrErr) {
    return { level: 'warn', badge: '⚠️ 存在提醒或待复核项（未检出高危作弊）' };
  }
  return { level: 'pass', badge: '✅ 通过（本机实测纯净，未检出注入/降智/掉缓存）' };
}

function formatErrorSummary(res) {
  const raw = redactSecrets(res.error || 'request failed');
  const short = raw.length > 90 ? `${raw.slice(0, 87)}...` : raw;
  const http = res.httpStatus ? `HTTP ${res.httpStatus} · ` : '';
  return `${http}${short}`;
}

function buildRows(results = {}) {
  const rows = [];

  if (results.inject) {
    const j = results.inject;
    if (j.status === 'error') {
      rows.push(['提示词注入 (A/B/C)', statusBadge('error', j.errorKind), formatErrorSummary(j)]);
    } else {
      const dA = j.deltaAgent != null ? `${j.deltaAgent >= 0 ? '+' : ''}${j.deltaAgent}` : '-';
      const dT = j.deltaTool != null ? `${j.deltaTool >= 0 ? '+' : ''}${j.deltaTool}` : '-';
      const parts = [
        `\`${j.tier}\``,
        `bare \`${j.bareInputTokens ?? '-'}\` → agent \`${j.agentInputTokens ?? '-'}\` (${dA}) → tool \`${j.toolInputTokens ?? '-'}\` (${dT}) tok`,
      ];
      if (j.tamperFlags?.length) parts.push(`tamper: \`${j.tamperFlags.join(', ')}\``);
      rows.push(['提示词注入 (A/B/C)', statusBadge(j.status), parts.join(' · ')]);
    }
  }

  if (results.stream) {
    const s = results.stream;
    if (s.status === 'error') {
      rows.push(['流式与计费', statusBadge('error', s.errorKind), formatErrorSummary(s)]);
    } else {
      const parts = [
        `TTFT \`${s.ttftMs ?? '-'}ms\``,
        `\`${s.tps ?? '-'} tok/s\``,
        `响应模型 \`${s.responseModel || '-'}\``,
      ];
      if (s.fakeStreamSuspect) parts.push('疑似假流式');
      if (s.thinkingExempt) parts.push('思考模型豁免');
      if (s.billingInflationSuspect) parts.push('疑似虚报输出计费');
      if (s.warnings?.length) parts.push(`warnings: ${s.warnings.join(', ')}`);
      rows.push(['流式与计费', statusBadge(s.status), parts.join(' · ')]);
    }
  }

  if (results.cache) {
    const c = results.cache;
    if (c.status === 'error') {
      rows.push(['Prompt Caching', statusBadge('error', c.errorKind), formatErrorSummary(c)]);
    } else {
      const pct = typeof c.cacheHitRate === 'number' ? `${Math.round(c.cacheHitRate * 100)}%` : '-';
      const r2 = c.round2 ? `R2 \`${c.round2.cachedTokens ?? 0}/${c.round2.inputTokens ?? '-'}\` tok` : '';
      const ttft =
        c.round1?.ttftMs != null && c.round2?.ttftMs != null
          ? `TTFT \`${c.round1.ttftMs}ms → ${c.round2.ttftMs}ms\``
          : '';
      const badge = c.cacheHitRate === 0 ? '❌ 0% 掉缓存' : statusBadge(c.status);
      rows.push(['Prompt Caching', badge, [`命中率 \`${pct}\``, r2, ttft].filter(Boolean).join(' · ')]);
    }
  }

  if (results.logic) {
    const l = results.logic;
    if (l.status === 'error') {
      rows.push(['防降智逻辑推理', statusBadge('error', l.errorKind), formatErrorSummary(l)]);
    } else {
      const trap = l.hitTrap ? `命中跳步陷阱 \`${l.trapAnswer}\`` : `避开陷阱 \`${l.trapAnswer}\``;
      rows.push([
        '防降智逻辑推理',
        statusBadge(l.hitTrap ? 'fail' : l.status),
        `回答 \`${l.parsed ?? '-'}\` / 预期 \`${l.expected}\`（${trap}）`,
      ]);
    }
  }

  if (results.fingerprint) {
    const f = results.fingerprint;
    if (f.status === 'error') {
      rows.push(['38 模型数字指纹', statusBadge('error', f.errorKind), formatErrorSummary(f)]);
    } else {
      const topPct = typeof f.probability === 'number' ? `${Math.round(f.probability * 100)}%` : '-';
      const parts = [
        `\`${f.claimedMatchStatus}\`${f.siblingClusterMatched ? '（同族近亲簇）' : ''}`,
        `Top1 \`${f.prediction || '-'}\` (${topPct})`,
      ];
      if (f.topCandidates?.length > 1 && f.status === 'fail') {
        const alt = f.topCandidates
          .slice(0, 3)
          .map((x) => `${x.modelId}(${Math.round(x.probability * 100)}%)`)
          .join(', ');
        parts.push(`Top3: ${alt}`);
      }
      rows.push(['38 模型数字指纹', statusBadge(f.status), parts.join(' · ')]);
    }
  }

  if (results.signature) {
    const sig = results.signature;
    if (sig.status === 'error') {
      rows.push(['Thinking 加密签名', statusBadge('error', sig.errorKind), formatErrorSummary(sig)]);
    } else {
      const badge = sig.verdict === 'skipped' ? 'ℹ️ 跳过' : statusBadge(sig.status);
      const detail = [`\`${sig.verdict}\``];
      if (sig.tamperedHttpStatus != null) detail.push(`篡改 HTTP ${sig.tamperedHttpStatus}`);
      else if (sig.summary) detail.push(sig.summary);
      rows.push(['Thinking 加密签名', badge, detail.join(' · ')]);
    }
  }

  if (results.multimodal) {
    const mm = results.multimodal;
    if (mm.status === 'error') {
      rows.push(['64×64 多模态辨色', statusBadge('error', mm.errorKind), formatErrorSummary(mm)]);
    } else {
      const detail =
        mm.reason === 'vision_unsupported'
          ? '模型声明不支持视觉输入（`vision_unsupported`）'
          : `预期 \`${mm.expectedColor}\` · 实测 \`${mm.detectedColor || '-'}\``;
      rows.push(['64×64 多模态辨色', statusBadge(mm.status), detail]);
    }
  }

  return rows;
}

export function formatMarkdownReport(report) {
  const targetHost = sanitizeTargetDisplay(report?.target);
  const rootDomain = extractRootDomain(report?.target);
  const siteUrl = buildCanonicalSiteUrl(report?.target);
  const verdict = computeOverallVerdict(report?.results);
  const upstreamLabel =
    report?.upstreamChannel?.channel && report.upstreamChannel.channel !== 'unknown'
      ? report.upstreamChannel.label
      : '未识别 / 通用中转';

  const lines = [
    `### 🔍 LLM API 纯净度实测报告 — \`${escapeCell(targetHost)}\``,
    '',
    `- **综合判定**：${verdict.badge}`,
    `- **测试模型**：\`${escapeCell(report?.model || '-')}\`（\`${escapeCell(report?.protocol || '-')}\`） · **上游线索**：${escapeCell(upstreamLabel)}`,
    `- **测试时间**：\`${formatUtcTimestamp(report?.timestamp)}\` · **工具**：[\`llm-api-purity-check\`](${REPO_URL})（本机零传 Key）`,
  ];

  const rows = buildRows(report?.results);
  if (rows.length > 0) {
    lines.push('', '| 检测维度 | 状态 | 脱敏实测指标 |', '| :--- | :---: | :--- |');
    for (const [dim, st, metric] of rows) {
      lines.push(`| ${escapeCell(dim)} | ${escapeCell(st)} | ${escapeCell(metric)} |`);
    }
  }

  const footerItems = [];
  if (siteUrl && rootDomain) {
    footerItems.push(`[${rootDomain} 历史状态与价目档案](${siteUrl})`);
  }
  if (hasAuditIssue(report?.results)) {
    const slug = inferModelTagSlug(report?.model);
    if (slug) {
      footerItems.push(`[已验真 ${TAG_DISPLAY_NAME[slug] || slug} 中转站参考](${AIAPIPK_ORIGIN}/tag/${slug}/)`);
    }
  }
  footerItems.push(`[AIAPIPK 在线零安装复测](${AIAPIPK_DETECT_URL})`);
  footerItems.push(`[400+ 中转站实时目录](${AIAPIPK_DIRECTORY_URL})`);

  lines.push('', `> 🔗 ${footerItems.join(' · ')}`);
  return lines.join('\n');
}
