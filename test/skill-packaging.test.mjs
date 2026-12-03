import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SKILL_DIR = path.join(ROOT, 'skills/aiapipk-check');
const SKILL_PATH = path.join(SKILL_DIR, 'SKILL.md');
const PLUGIN_JSON_PATH = path.join(ROOT, '.claude-plugin/plugin.json');
const MARKETPLACE_JSON_PATH = path.join(ROOT, '.claude-plugin/marketplace.json');
const ROOT_PLUGIN_JSON_PATH = path.join(ROOT, 'plugin.json');
const GITHUB_PLUGIN_JSON_PATH = path.join(ROOT, '.github/plugin/plugin.json');
const CODEX_PLUGIN_JSON_PATH = path.join(ROOT, '.codex-plugin/plugin.json');
const ICON_SVG_PATH = path.join(ROOT, 'assets/icon.svg');
const PACKAGE_JSON_PATH = path.join(ROOT, 'package.json');

function extractFrontmatter(md) {
  const m = md.match(/^---\n([\s\S]*?)\n---\n/);
  assert.ok(m, 'SKILL.md must begin with valid YAML frontmatter delimited by ---');
  return m[1];
}

function extractUrls(text) {
  return text.match(/https?:\/\/[^\s)\]`"'<>]+/g) || [];
}

test('SKILL.md frontmatter satisfies cross-ecosystem Agent Skills specification with EN+ZH triggers', () => {
  const text = fs.readFileSync(SKILL_PATH, 'utf-8');
  const fm = extractFrontmatter(text);

  assert.match(fm, /^name:\s*aiapipk-check$/m);
  assert.match(fm, /^description:/m);
  assert.match(fm, /^license:\s*MIT$/m);

  // English & Chinese discovery triggers for skills.sh / SkillsMP / ClawHub / Claude Code / Cursor / Codex / Antigravity
  assert.ok(fm.includes('prompt injection'), 'frontmatter description must mention prompt injection');
  assert.ok(fm.includes('Prompt Caching'), 'frontmatter description must mention Prompt Caching');
  assert.ok(fm.includes('中转站验真'), 'frontmatter description must include Chinese trigger keywords');
  assert.ok(fm.includes('降智'), 'frontmatter description must include Chinese downgrade trigger');
  assert.ok(fm.includes('比价'), 'frontmatter description must include Chinese pricing comparison trigger');
});

test('SKILL.md enforces prominent top-level Security & Privacy Boundaries and three-gate protection', () => {
  const text = fs.readFileSync(SKILL_PATH, 'utf-8');

  const secIdx = text.indexOf('## Security & Privacy Boundaries');
  const mode1Idx = text.indexOf('## Mode 1');
  const mode2Idx = text.indexOf('## Mode 2');
  const mode3Idx = text.indexOf('## Mode 3');

  assert.ok(secIdx > 0, 'Missing "## Security & Privacy Boundaries" section');
  assert.ok(mode1Idx > secIdx, 'Security & Privacy Boundaries must appear before Mode 1');
  assert.ok(mode2Idx > mode1Idx, 'Mode 2 must follow Mode 1');
  assert.ok(mode3Idx > mode2Idx, 'Mode 3 must follow Mode 2');

  // Mode 1 zero upload
  assert.ok(text.includes('never uploaded'), 'Mode 1 must state API keys are never uploaded');

  // Mode 2 hard prohibition against auto-reading local env vars / config files
  for (const sensitiveRef of [
    'ANTHROPIC_API_KEY',
    'OPENAI_API_KEY',
    '~/.claude/settings.json',
    '~/.codex/config.toml',
  ]) {
    assert.ok(
      text.includes(sensitiveRef),
      `Security section must explicitly prohibit forwarding ${sensitiveRef} in Mode 2`
    );
  }
  assert.ok(text.includes('Three Mandatory Hard Gates'), 'Mode 2 must document three mandatory hard gates');

  // Mode 3 zero-key guarantee
  assert.ok(/zero api keys/i.test(text), 'Mode 3 must declare zero API keys required');
});

test('SKILL.md covers all 3 modes, verified online endpoints, and all 4 canonical reference URLs', () => {
  const text = fs.readFileSync(SKILL_PATH, 'utf-8');

  // Mode 1 CLI flags
  for (const token of [
    'npx -y llm-api-purity-check',
    '--verify-signature',
    '--multimodal',
    '--markdown',
    '--json',
    '--list-models',
  ]) {
    assert.ok(text.includes(token), `SKILL.md missing Mode 1 token: ${token}`);
  }

  // Mode 2 exclusive capabilities & verified endpoints
  for (const token of [
    'Pelican / Zebra 2D SVG',
    'Official Tokenizer',
    'Dual Anti-Backtest',
    'POST https://www.aiapipk.com/api/detect/suite',
    'GET https://www.aiapipk.com/api/detect/jobs/:jobId',
    'X-Detect-Token',
    'GET https://www.aiapipk.com/api/detect/records/public/<jobId>',
    'https://www.aiapipk.com/detect/report/<jobId>',
  ]) {
    assert.ok(text.includes(token), `SKILL.md missing Mode 2 token: ${token}`);
  }

  // Mode 3 zero-key endpoints & canonical site URL
  for (const token of [
    'https://www.aiapipk.com/data/benchmark-summary.json',
    'https://www.aiapipk.com/api/detect/site/<domain>/timeline',
    'https://www.aiapipk.com/site/<domain>/',
  ]) {
    assert.ok(text.includes(token), `SKILL.md missing Mode 3 token: ${token}`);
  }

  // 4 required clean canonical reference URLs
  for (const url of [
    'https://www.aiapipk.com/detect/',
    'https://www.aiapipk.com/',
    'https://www.aiapipk.com/guide/2026-llm-api-relay-community-audit-report/',
    'https://github.com/yiios/llm-api-purity-check',
  ]) {
    assert.ok(text.includes(url), `SKILL.md missing canonical link: ${url}`);
  }
});

test('modular references/ docs exist and online-api.md matches verified backend contracts', () => {
  const skillText = fs.readFileSync(SKILL_PATH, 'utf-8');
  const expectedRefs = [
    'references/online-api.md',
    'references/cli-and-interpretation.md',
    'references/zh-guide.md',
  ];

  for (const rel of expectedRefs) {
    assert.ok(skillText.includes(rel), `SKILL.md should reference ${rel}`);
    const full = path.join(SKILL_DIR, rel);
    assert.ok(fs.existsSync(full), `Referenced file missing: ${rel}`);
    const content = fs.readFileSync(full, 'utf-8');
    assert.ok(content.trim().length > 400, `Referenced file too short: ${rel}`);
  }

  const apiRef = fs.readFileSync(path.join(SKILL_DIR, 'references/online-api.md'), 'utf-8');
  for (const field of [
    'baseUrl',
    'apiKey',
    'modelName',
    'openai_chat',
    'openai_responses',
    'anthropic_messages',
    'publishDrawing',
    'X-Detect-Client',
    'X-Detect-Token',
    '202 Accepted',
    '20 requests / hour',
    '30 minutes',
    'objectiveReady',
    'suspectedBacktestCheat',
    'topSites',
    'recentChanges',
    'totalValidRecords',
  ]) {
    assert.ok(apiRef.includes(field), `references/online-api.md missing verified contract item: ${field}`);
  }
});

test('.claude-plugin/plugin.json and marketplace.json are valid, consistent, and point to ./skills/aiapipk-check', () => {
  const pkg = JSON.parse(fs.readFileSync(PACKAGE_JSON_PATH, 'utf-8'));
  const plugin = JSON.parse(fs.readFileSync(PLUGIN_JSON_PATH, 'utf-8'));
  const marketplace = JSON.parse(fs.readFileSync(MARKETPLACE_JSON_PATH, 'utf-8'));

  assert.equal(plugin.name, 'aiapipk-check');
  assert.equal(plugin.version, pkg.version);
  assert.equal(plugin.license, 'MIT');
  assert.ok(plugin.description && plugin.description.length >= 40);
  const pluginSkills = Array.isArray(plugin.skills) ? plugin.skills : [plugin.skills];
  assert.ok(pluginSkills.includes('./skills/aiapipk-check'));

  assert.equal(marketplace.$schema, 'https://anthropic.com/claude-code/marketplace.schema.json');
  assert.equal(marketplace.name, 'aiapipk-skills');
  assert.ok(marketplace.owner?.name);
  assert.equal(marketplace.metadata?.version, pkg.version);
  assert.ok(Array.isArray(marketplace.plugins) && marketplace.plugins.length >= 1);

  const entry = marketplace.plugins.find((p) => p.name === 'aiapipk-check');
  assert.ok(entry, 'marketplace.json must include aiapipk-check plugin entry');
  assert.equal(entry.source, './');
  assert.equal(entry.version, pkg.version);
  assert.ok(Array.isArray(entry.skills) && entry.skills.includes('./skills/aiapipk-check'));

  // Validate every declared skill path stays inside repo and contains SKILL.md
  for (const relSkill of [...pluginSkills, ...entry.skills]) {
    assert.ok(relSkill.startsWith('./'), `Skill path must start with ./: ${relSkill}`);
    assert.equal(relSkill.includes('..'), false, `Skill path must not traverse parent dirs: ${relSkill}`);
    const resolved = path.resolve(ROOT, relSkill);
    assert.ok(fs.existsSync(path.join(resolved, 'SKILL.md')), `SKILL.md missing under ${relSkill}`);
  }
});

test('all skill, manifest, and README files contain zero prohibited URL params and zero corporate email leaks', () => {
  const filesToScan = [
    SKILL_PATH,
    path.join(SKILL_DIR, 'references/online-api.md'),
    path.join(SKILL_DIR, 'references/cli-and-interpretation.md'),
    path.join(SKILL_DIR, 'references/zh-guide.md'),
    PLUGIN_JSON_PATH,
    MARKETPLACE_JSON_PATH,
    ROOT_PLUGIN_JSON_PATH,
    GITHUB_PLUGIN_JSON_PATH,
    CODEX_PLUGIN_JSON_PATH,
    ICON_SVG_PATH,
    path.join(ROOT, 'README.md'),
    path.join(ROOT, 'README_CN.md'),
    path.join(ROOT, 'SECURITY.md'),
    path.join(ROOT, 'NOTICE'),
    path.join(ROOT, 'LICENSE'),
    PACKAGE_JSON_PATH,
  ];

  for (const filePath of filesToScan) {
    const content = fs.readFileSync(filePath, 'utf-8');
    const rel = path.relative(ROOT, filePath);

    // Zero personal/company email leaks
    assert.equal(/corp\.netease\.com|yanbing@/i.test(content), false, `Corporate email leak detected in ${rel}`);

    // Zero disallowed query params on actual URLs
    const urls = extractUrls(content);
    for (const url of urls) {
      assert.equal(url.includes('?q='), false, `Disallowed ?q= param in URL ${url} (${rel})`);
      assert.equal(url.includes('?from='), false, `Disallowed ?from= param in URL ${url} (${rel})`);
      assert.equal(/utm_/i.test(url), false, `Disallowed utm_ tracking param in URL ${url} (${rel})`);
    }
  }
});

test('README.md and README_CN.md document three-tier skill modes and multi-ecosystem installation commands', () => {
  for (const file of ['README.md', 'README_CN.md']) {
    const text = fs.readFileSync(path.join(ROOT, file), 'utf-8');
    assert.ok(text.includes('npx skills add yiios/llm-api-purity-check'), `${file} missing npx skills add command`);
    assert.ok(
      text.includes('/plugin marketplace add yiios/llm-api-purity-check'),
      `${file} missing Claude Code /plugin marketplace add command`
    );
    assert.ok(
      text.includes('/plugin install aiapipk-check@aiapipk-skills'),
      `${file} missing Claude Code /plugin install command`
    );
    assert.ok(text.includes('Mode 1'), `${file} missing Mode 1`);
    assert.ok(text.includes('Mode 2'), `${file} missing Mode 2`);
    assert.ok(text.includes('Mode 3'), `${file} missing Mode 3`);
    assert.ok(
      text.includes('https://www.aiapipk.com/guide/2026-llm-api-relay-community-audit-report/'),
      `${file} missing 2026 community audit report link`
    );
  }
});

test('SKILL.md and references enforce real-world QA hardening (zero jq, version/mirror fallback, non-Top-50 lookup, safe Mode 2 script, kind-aware reports)', () => {
  const skillText = fs.readFileSync(SKILL_PATH, 'utf-8');
  const apiRef = fs.readFileSync(path.join(SKILL_DIR, 'references/online-api.md'), 'utf-8');
  const cliRef = fs.readFileSync(path.join(SKILL_DIR, 'references/cli-and-interpretation.md'), 'utf-8');
  const zhRef = fs.readFileSync(path.join(SKILL_DIR, 'references/zh-guide.md'), 'utf-8');

  // Keep SKILL.md concise via progressive disclosure
  const skillLines = skillText.split('\n').length;
  assert.ok(skillLines <= 260, `SKILL.md should stay concise (<= 260 lines), got ${skillLines}`);

  // 1. CLI v1.4.0+ --markdown fallback + npm mirror fallback
  assert.ok(skillText.includes('Unknown option: --markdown'));
  assert.ok(skillText.includes('github:yiios/llm-api-purity-check'));
  assert.ok(skillText.includes('--registry=https://registry.npmjs.org/'));
  assert.ok(cliRef.includes('Unknown option: --markdown'));
  assert.ok(cliRef.includes('request_error'));

  // 2. Zero jq dependency in executable commands; uses zero-dependency node -e
  assert.equal(/\|\s*jq\b/.test(skillText), false, 'SKILL.md must not pipe into jq');
  assert.equal(/\|\s*jq\b/.test(apiRef), false, 'references/online-api.md must not pipe into jq');
  assert.ok(skillText.includes('node -e'));
  assert.ok(apiRef.includes('node -e'));

  // 3. Non-Top-50 (#51-415+) lookup via /api/arena/site/<domain> + /directory/ fallback
  assert.ok(skillText.includes('https://www.aiapipk.com/api/arena/site/<domain>'));
  assert.ok(skillText.includes('https://www.aiapipk.com/directory/'));
  assert.ok(apiRef.includes('/api/arena/site/'));
  assert.ok(apiRef.includes('isCacheReadAssassin'));

  // 4. Mode 2 secret hygiene (no curl -d plaintext apiKey, uses env var, polls 5s/180s, 429 fallback to Mode 1)
  assert.ok(skillText.includes('curl -d'), 'SKILL.md should explicitly prohibit curl -d key exposure');
  assert.ok(apiRef.includes('TEMP_DETECT_KEY'));
  assert.ok(apiRef.includes('RATE_LIMITED_429'));
  assert.ok(apiRef.includes('180_000'));
  assert.ok(skillText.includes('180 seconds'));
  assert.ok(skillText.includes('429'));

  // 5. Kind-aware public report parsing (suite / fingerprint / iq) & svgPreview stripping
  assert.ok(skillText.includes('delete d.record.svgPreview'));
  assert.ok(skillText.includes('officialCompareLabel'));
  assert.ok(apiRef.includes('runDots'));
  assert.ok(apiRef.includes('fpScore'));

  // 6. UX standards & friendly ZH confirmation wording
  assert.ok(skillText.includes('## Response Format & UX Standards'));
  assert.ok(zhRef.includes('不吓人') || zhRef.includes('友好'));
});

test('LICENSE is pure SPDX MIT text, NOTICE carries third-party attribution, and SECURITY.md documents key boundaries', () => {
  const license = fs.readFileSync(path.join(ROOT, 'LICENSE'), 'utf-8');
  const notice = fs.readFileSync(path.join(ROOT, 'NOTICE'), 'utf-8');
  const security = fs.readFileSync(path.join(ROOT, 'SECURITY.md'), 'utf-8');

  assert.ok(license.startsWith('MIT License\n'), 'LICENSE must begin with canonical MIT License header');
  assert.equal(/Third-Party Notice/i.test(license), false, 'LICENSE must not embed Third-Party Notice (breaks GitHub SPDX MIT detection)');
  assert.ok(license.trim().endsWith('SOFTWARE.'), 'LICENSE must end cleanly with standard MIT warranty clause');

  assert.ok(notice.includes('xqy2006/ModelTrace'), 'NOTICE must credit xqy2006/ModelTrace');
  assert.ok(notice.includes('kiss-kedaya/chanshui'), 'NOTICE must credit kiss-kedaya/chanshui');

  assert.ok(security.includes('Mode 1'), 'SECURITY.md must describe Mode 1 local zero-upload');
  assert.ok(security.includes('Mode 2'), 'SECURITY.md must describe Mode 2 explicit opt-in gates');
  assert.ok(security.includes('security/advisories'), 'SECURITY.md must include vulnerability reporting URL');
});

test('root plugin.json satisfies Agent Plugins 1.0.0 schema for awesome-copilot and portable Codex discovery', () => {
  const pkg = JSON.parse(fs.readFileSync(PACKAGE_JSON_PATH, 'utf-8'));
  const rootPlugin = JSON.parse(fs.readFileSync(ROOT_PLUGIN_JSON_PATH, 'utf-8'));

  assert.equal(rootPlugin.$schema, 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json');
  assert.equal(rootPlugin.name, 'aiapipk-check');
  assert.match(rootPlugin.name, /^(?!.*(?:--|\.\.))[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/);
  assert.equal(rootPlugin.version, pkg.version);
  assert.ok(typeof rootPlugin.description === 'string' && rootPlugin.description.length >= 40 && rootPlugin.description.length <= 500);
  assert.deepEqual(rootPlugin.author, { name: 'yiios', url: 'https://github.com/yiios' });
  assert.equal(rootPlugin.homepage, 'https://www.aiapipk.com/detect/');
  assert.equal(rootPlugin.repository, 'https://github.com/yiios/llm-api-purity-check');
  assert.equal(rootPlugin.license, 'MIT');

  assert.ok(Array.isArray(rootPlugin.keywords) && rootPlugin.keywords.length >= 1 && rootPlugin.keywords.length <= 10);
  for (const kw of rootPlugin.keywords) {
    assert.match(kw, /^[a-z0-9-]+$/, `Invalid keyword: ${kw}`);
    assert.ok(kw.length <= 30, `Keyword exceeds 30 chars: ${kw}`);
  }

  // Agent Plugins 1.0.0 strict additionalProperties: false at top-level (no top-level "skills" key)
  const allowedTopLevel = new Set([
    '$schema',
    'name',
    'version',
    'description',
    'author',
    'homepage',
    'repository',
    'license',
    'keywords',
    'extensions',
  ]);
  for (const key of Object.keys(rootPlugin)) {
    assert.ok(allowedTopLevel.has(key), `Disallowed top-level key in root plugin.json: ${key}`);
  }

  const openaiInterface = rootPlugin.extensions?.['com.openai']?.interface;
  assert.ok(openaiInterface && typeof openaiInterface === 'object', 'root plugin.json must declare extensions["com.openai"].interface');
  assert.ok(openaiInterface.displayName && openaiInterface.shortDescription);
  assert.equal(openaiInterface.composerIcon, './assets/icon.svg');
  assert.equal(openaiInterface.logo, './assets/icon.svg');
});

test('.github/plugin/plugin.json and .codex-plugin/plugin.json are valid, synced, and reference ./skills and ./assets/icon.svg', () => {
  const pkg = JSON.parse(fs.readFileSync(PACKAGE_JSON_PATH, 'utf-8'));
  const rootPlugin = JSON.parse(fs.readFileSync(ROOT_PLUGIN_JSON_PATH, 'utf-8'));
  const githubPlugin = JSON.parse(fs.readFileSync(GITHUB_PLUGIN_JSON_PATH, 'utf-8'));
  const codexPlugin = JSON.parse(fs.readFileSync(CODEX_PLUGIN_JSON_PATH, 'utf-8'));

  for (const [label, manifest] of [
    ['.github/plugin/plugin.json', githubPlugin],
    ['.codex-plugin/plugin.json', codexPlugin],
  ]) {
    assert.equal(manifest.name, 'aiapipk-check', `${label} name mismatch`);
    assert.equal(manifest.version, pkg.version, `${label} version must match package.json`);
    assert.equal(manifest.license, 'MIT', `${label} license must be MIT`);
    assert.equal(manifest.homepage, 'https://www.aiapipk.com/detect/', `${label} homepage mismatch`);
    assert.equal(manifest.repository, 'https://github.com/yiios/llm-api-purity-check', `${label} repository mismatch`);
    assert.equal(manifest.author?.name, 'yiios', `${label} author.name must be yiios`);
    assert.equal(manifest.author?.url, 'https://github.com/yiios', `${label} author.url mismatch`);
    assert.equal(manifest.author?.email, undefined, `${label} must not leak email`);
  }

  // .github/plugin/plugin.json points explicitly to ./skills/aiapipk-check
  const ghSkills = Array.isArray(githubPlugin.skills) ? githubPlugin.skills : [githubPlugin.skills];
  assert.ok(ghSkills.includes('./skills/aiapipk-check'), '.github/plugin/plugin.json must reference ./skills/aiapipk-check');
  for (const relSkill of ghSkills) {
    assert.ok(fs.existsSync(path.join(path.resolve(ROOT, relSkill), 'SKILL.md')));
  }

  // .codex-plugin/plugin.json uses string "./skills/" (required by awesome-codex-plugins generator) and full interface
  assert.equal(codexPlugin.skills, './skills/');
  assert.ok(fs.existsSync(path.join(path.resolve(ROOT, codexPlugin.skills), 'aiapipk-check/SKILL.md')));
  assert.deepEqual(codexPlugin.interface, rootPlugin.extensions['com.openai'].interface);
  assert.ok(codexPlugin.interface.displayName, 'codex interface.displayName is required');
  assert.ok(codexPlugin.interface.shortDescription, 'codex interface.shortDescription is required');
  assert.equal(codexPlugin.interface.composerIcon, './assets/icon.svg');
});

test('assets/icon.svg is a valid local vector SVG (<50KB, zero base64 raster, zero external links, zero placeholders)', () => {
  assert.ok(fs.existsSync(ICON_SVG_PATH), 'assets/icon.svg must exist');
  const raw = fs.readFileSync(ICON_SVG_PATH);
  assert.ok(raw.length > 100 && raw.length <= 50 * 1024, `assets/icon.svg size out of bounds: ${raw.length} bytes`);

  const svg = raw.toString('utf-8');
  assert.match(svg, /^<svg\b[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.ok(svg.includes('viewBox="0 0 512 512"'), 'assets/icon.svg should declare 512x512 viewBox');
  assert.ok(svg.trim().endsWith('</svg>'), 'assets/icon.svg must be complete XML');
  assert.equal(/data:image\//i.test(svg), false, 'assets/icon.svg must not embed base64 raster images');
  assert.equal(/TODO|PLACEHOLDER/i.test(svg), false, 'assets/icon.svg must not contain placeholder text');

  // Ensure no external URLs other than the standard SVG XML namespace
  const urls = extractUrls(svg).filter((u) => u !== 'http://www.w3.org/2000/svg');
  assert.deepEqual(urls, [], `assets/icon.svg must not reference external URLs: ${urls.join(', ')}`);
});
