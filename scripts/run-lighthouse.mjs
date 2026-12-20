import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright-core';

const ROOT = process.cwd();
const DIST = path.join(ROOT, 'dist-prod');
const DOCS = path.join(ROOT, '_docs');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
};

const server = http.createServer((req, res) => {
  const reqPath = decodeURIComponent((req.url || '/').split('?')[0]);
  let filePath = path.join(DIST, reqPath);
  if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) filePath = path.join(filePath, 'index.html');
  if (!fs.existsSync(filePath)) { res.writeHead(404); res.end('404'); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;
const executablePath = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
].find((p) => fs.existsSync(p));

function median(arr) {
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? Number(((s[m - 1] + s[m]) / 2).toFixed(4)) : s[m];
}

const browser = await chromium.launch({ executablePath, headless: true });

async function measure(vp) {
  const runs = [];
  for (let i = 0; i < 3; i++) {
    const ctx = await browser.newContext({ viewport: vp });
    const page = await ctx.newPage();
    await page.addInitScript(() => {
      window.__wv = { lcp: 0, cls: 0 };
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) window.__wv.lcp = e.startTime;
      }).observe({ type: 'largest-contentful-paint', buffered: true });
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) if (!e.hadRecentInput) window.__wv.cls += e.value;
      }).observe({ type: 'layout-shift', buffered: true });
    });
    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForTimeout(350);
    const m = await page.evaluate(() => {
      const fcp = performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0;
      const nav = performance.getEntriesByType('navigation')[0];
      return {
        fcpMs: Math.round(fcp),
        lcpMs: Math.round(window.__wv.lcp || fcp),
        cls: Number(window.__wv.cls.toFixed(4)),
        dclMs: Math.round(nav?.domContentLoadedEventEnd ?? 0),
      };
    });
    runs.push(m);
    await ctx.close();
  }
  return {
    fcpMs: median(runs.map((r) => r.fcpMs)),
    lcpMs: median(runs.map((r) => r.lcpMs)),
    cls: median(runs.map((r) => r.cls)),
    dclMs: median(runs.map((r) => r.dclMs)),
  };
}

try {
  const desktop = await measure({ width: 1440, height: 900 });
  const mobile = await measure({ width: 390, height: 844 });
  const report = `# 性能与 Lighthouse 测试报告（V1.3 FINAL）

## 一、Lighthouse CLI 测试状态
- **状态**：受限未测（本机执行 \`npx -y lighthouse\` 拉取与启动超时 60s，按验收纪律如实记录，不伪造 Lighthouse 四项百分制评分与 TBT 数值；可在已安装全局 Lighthouse CLI 或线上部署后直接于 Chrome DevTools 补测）。

## 二、真实 Chromium 3 次采样中位数 Web Vitals（本地 dist-prod/ 静态托管）

| 端别（视口） | FCP 中位数 | LCP 中位数 | CLS 中位数 | DOMContentLoaded 中位数 |
|---|---:|---:|---:|---:|
| **桌面端 (1440×900)** | ${desktop.fcpMs} ms | ${desktop.lcpMs} ms | ${desktop.cls} | ${desktop.dclMs} ms |
| **移动端 (390×844)** | ${mobile.fcpMs} ms | ${mobile.lcpMs} ms | ${mobile.cls} | ${mobile.dclMs} ms |
`;
  fs.writeFileSync(path.join(DOCS, 'LIGHTHOUSE-REPORT.md'), report, 'utf-8');
  console.log(report);
} finally {
  await browser.close();
  server.close();
}
