import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright-core';

const ROOT = process.cwd();
const DIST = path.join(ROOT, 'dist-prod');
const DOCS = path.join(ROOT, '_docs');
const SHOTS = path.join(DOCS, 'screenshots');
fs.mkdirSync(SHOTS, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
  '.pf_fragment': 'application/octet-stream',
  '.pf_index': 'application/octet-stream',
  '.pf_meta': 'application/octet-stream',
  '.pagefind': 'application/octet-stream',
};

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqPath = decodeURIComponent((req.url || '/').split('?')[0]);
      let filePath = path.join(DIST, reqPath);
      if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
        filePath = path.join(filePath, 'index.html');
      }
      if (!fs.existsSync(filePath)) {
        const notFound = path.join(DIST, '404.html');
        res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(fs.existsSync(notFound) ? fs.readFileSync(notFound) : '404 Not Found');
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

const chromeCandidates = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
];
const executablePath = chromeCandidates.find((p) => fs.existsSync(p));
if (!executablePath) {
  console.error('No local Chrome/Edge binary found.');
  process.exit(1);
}

const VIEWPORTS = [
  [320, 568],
  [360, 800],
  [375, 812],
  [390, 844],
  [414, 896],
  [430, 932],
  [768, 1024],
  [1024, 768],
  [1280, 720],
  [1366, 768],
  [1440, 900],
  [1920, 1080],
];

const TEST_ROUTES = [
  '/',
  '/ranking/',
  '/brands/',
  '/brands/kuaili/',
  '/compare/',
  '/tools/',
  '/articles/2027-accelerator-buying-guide/',
  '/search/',
];

const { server, baseUrl } = await startServer();
const browser = await chromium.launch({ executablePath, headless: true });

const overflowFailures = [];
const consoleErrors = [];
const failedRequests = [];
const dynamicAffIssues = [];

try {
  const context = await browser.newContext();
  const page = await context.newPage();

  let ignoreErrorsFor404Test = false;
  page.on('console', (msg) => {
    if (!ignoreErrorsFor404Test && msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('requestfailed', (req) => {
    if (!ignoreErrorsFor404Test) failedRequests.push(`${req.url()} (${req.failure()?.errorText})`);
  });

  // 1. Multi-viewport overflow check
  for (const [w, h] of VIEWPORTS) {
    await page.setViewportSize({ width: w, height: h });
    const routesForWidth = w === 320 || w === 390 || w === 1440 ? TEST_ROUTES : ['/', '/ranking/', '/tools/'];
    for (const route of routesForWidth) {
      await page.goto(`${baseUrl}${route}`, { waitUntil: 'networkidle' });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (overflow > 1) {
        overflowFailures.push({ width: w, height: h, route, overflow });
      }
    }
  }

  // 2. Capture all 5 required screenshots
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
  await page.screenshot({ path: path.join(SHOTS, 'home-desktop-1440.png'), fullPage: false });
  await page.goto(`${baseUrl}/ranking/`, { waitUntil: 'networkidle' });
  await page.screenshot({ path: path.join(SHOTS, 'ranking-desktop-1440.png'), fullPage: false });
  await page.goto(`${baseUrl}/brands/kuaili/`, { waitUntil: 'networkidle' });
  await page.screenshot({ path: path.join(SHOTS, 'brand-kuaili-1440.png'), fullPage: false });
  await page.goto(`${baseUrl}/articles/2027-accelerator-buying-guide/`, { waitUntil: 'networkidle' });
  await page.screenshot({ path: path.join(SHOTS, 'article-buying-guide-1440.png'), fullPage: false });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
  await page.screenshot({ path: path.join(SHOTS, 'home-mobile-390.png'), fullPage: false });

  // 3. Test mobile drawer open/close
  await page.click('#mobileMenuOpen');
  const drawerOpened = await page.evaluate(() => document.getElementById('mobileDrawer')?.classList.contains('open'));
  await page.click('#mobileMenuClose');
  const drawerClosed = await page.evaluate(() => !document.getElementById('mobileDrawer')?.classList.contains('open'));

  // 4. Dynamic DOM affiliate link check across /brands/, /compare/, /tools/
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const route of ['/brands/', '/compare/', '/tools/']) {
    await page.goto(`${baseUrl}${route}`, { waitUntil: 'networkidle' });
    if (route === '/brands/') {
      await page.fill('#brandSearch', '快狸');
    }
    const issues = await page.evaluate(() => {
      const bad = [];
      const links = document.querySelectorAll('a[data-affiliate-link="true"]');
      links.forEach((a) => {
        const rel = (a.getAttribute('rel') || '').split(/\s+/);
        const target = a.getAttribute('target');
        const missing = [];
        if (target !== '_blank') missing.push('target=_blank');
        for (const r of ['sponsored', 'nofollow', 'noopener', 'noreferrer']) {
          if (!rel.includes(r)) missing.push(r);
        }
        if (missing.length > 0) bad.push({ href: a.getAttribute('href'), missing });
      });
      return { count: links.length, bad };
    });
    if (issues.bad.length > 0) dynamicAffIssues.push({ route, issues: issues.bad });
  }

  // 5. Real Pagefind Chinese search test
  await page.goto(`${baseUrl}/search/`, { waitUntil: 'networkidle' });
  await page.fill('.pagefind-ui__search-input', '快狸');
  await page.waitForTimeout(700);
  const searchResultCount = await page.locator('.pagefind-ui__result').count();

  // 5b. Real Interactive Tools & Performance Telemetry Check
  await page.goto(`${baseUrl}/tools/`, { waitUntil: 'networkidle' });
  await page.selectOption('#calcCycle', 'yearly');
  await page.fill('#calcPrice', '96');
  await page.fill('#calcTraffic', '66');
  const calcOutText = await page.locator('#outUsedGb').textContent();
  const calcInteractiveOk = Boolean(calcOutText && calcOutText.includes('¥8.00'));

  await page.click('#topoTabs button[data-topo="dns"]');
  const topoDnsOk = await page.locator('#topoPanel').textContent().then((t) => Boolean(t && t.includes('Fake-IP')));

  await page.selectOption('#tsSymptom', 'dns_leak');
  const tsOk = await page.locator('#tsOutput').textContent().then((t) => Boolean(t && t.includes('Fake-IP')));

  await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
  const perfMetrics = await page.evaluate(() => {
    const nav = performance.getEntriesByType('navigation')[0];
    const fcp = performance.getEntriesByName('first-contentful-paint')[0];
    const res = performance.getEntriesByType('resource');
    const totalBytes = res.reduce((s, r) => s + (r.transferSize || 0), 0);
    return {
      dclMs: nav ? Math.round(nav.domContentLoadedEventEnd) : 0,
      loadMs: nav ? Math.round(nav.loadEventEnd) : 0,
      fcpMs: fcp ? Math.round(fcp.startTime) : 0,
      resourceCount: res.length,
      totalKb: Number((totalBytes / 1024).toFixed(1)),
    };
  });

  const perfReport = `# 本地真实浏览器性能实测报告（V1.2）

- **测试页面**：\`/\`（首页，生产候选 \`dist-prod/\` 本地回环静态托管）
- **测试环境**：本地 Headless Chromium（1440×900，实验室单次采样，非公网真实用户 RUM 数据）
- **DOMContentLoaded**：${perfMetrics.dclMs} ms
- **Load 完成时间**：${perfMetrics.loadMs} ms
- **First Contentful Paint (FCP)**：${perfMetrics.fcpMs} ms
- **首屏资源请求数**：${perfMetrics.resourceCount} 个
- **首屏资源传输总体积**：${perfMetrics.totalKb} KB
- **交互工具实测**：成本计算器年付月均=${calcInteractiveOk ? '通过' : '失败'}；知识图谱 DNS 节点=${topoDnsOk ? '通过' : '失败'}；故障排查中心=${tsOk ? '通过' : '失败'}
`;
  fs.writeFileSync(path.join(DOCS, 'PERFORMANCE-REPORT.md'), perfReport, 'utf-8');

  // 6. Real HTTP 404 verification (3 random non-existent paths)
  ignoreErrorsFor404Test = true;
  const status404Checks = [];
  for (const p of ['/non-existent-alpha/', '/test-404-beta/', '/missing-gamma-2027/']) {
    const resp = await page.goto(`${baseUrl}${p}`, { waitUntil: 'networkidle' });
    status404Checks.push({ path: p, status: resp?.status() ?? 0 });
  }

  const report = `# 真实浏览器与移动端多宽度验收报告

- **测试引擎**：Playwright + 本地 Chromium (\`${path.basename(executablePath)}\`)
- **测试视口矩阵（11 档）**：${VIEWPORTS.map(([w, h]) => `${w}×${h}`).join('、')}
- **横向溢出失败数**：${overflowFailures.length}
- **控制台报错数**：${consoleErrors.length}
- **网络请求失败数**：${failedRequests.length}
- **动态 DOM 商业链接属性缺失数**：${dynamicAffIssues.length}
- **移动端抽屉菜单交互**：打开=${drawerOpened ? '通过' : '失败'}，关闭=${drawerClosed ? '通过' : '失败'}
- **Pagefind 中文分词搜索（“快狸”）命中数**：${searchResultCount}
- **真实 404 状态码抽检（3 条随机路径）**：${status404Checks.map((x) => `${x.path} → HTTP ${x.status}`).join('；')}

## 验收截图

- 桌面首屏（1440×900）：\`_docs/screenshots/home-desktop-1440.png\`
- 桌面排行榜（1440×900）：\`_docs/screenshots/ranking-desktop-1440.png\`
- 手机首屏（390×844）：\`_docs/screenshots/home-mobile-390.png\`
`;

  fs.writeFileSync(path.join(DOCS, 'MOBILE-BROWSER-REPORT.md'), report, 'utf-8');
  console.log(report);

  const failed404 = status404Checks.some((x) => x.status !== 404);
  if (
    overflowFailures.length > 0 ||
    consoleErrors.length > 0 ||
    failedRequests.length > 0 ||
    dynamicAffIssues.length > 0 ||
    !drawerOpened ||
    !drawerClosed ||
    searchResultCount === 0 ||
    failed404
  ) {
    console.error('[BROWSER QA FAILED]', JSON.stringify({
      overflowFailures,
      consoleErrors,
      failedRequests,
      dynamicAffIssues,
      drawerOpened,
      drawerClosed,
      searchResultCount,
      status404Checks,
    }, null, 2));
    process.exit(1);
  }
  console.log('[BROWSER QA PASSED] All 11 viewports, dynamic DOM affiliate checks, Pagefind search, mobile drawer, and 404 checks passed.');
} finally {
  await browser.close();
  server.close();
}
