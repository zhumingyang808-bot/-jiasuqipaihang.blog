import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const ROOT = process.cwd();
const DOCS = path.join(ROOT, '_docs');
const BRANDS_TS = fs.readFileSync(path.join(ROOT, 'src/data/brands.ts'), 'utf-8');

const brands = [...BRANDS_TS.matchAll(/rank:\s*\d+,\s*name:\s*'([^']+)',[\s\S]*?affiliateUrl:\s*'([^']+)'/g)].map((m) => ({
  name: m[1],
  url: m[2],
}));

async function httpCheck(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
    });
    return { status: res.status, finalUrl: res.url, error: null };
  } catch (e) {
    return { status: 0, finalUrl: '', error: e.name === 'AbortError' ? 'TIMEOUT_8S' : e.message };
  } finally {
    clearTimeout(timer);
  }
}

const httpResults = [];
for (const b of brands) {
  const r = await httpCheck(b.url);
  httpResults.push({ ...b, ...r });
  await new Promise((r2) => setTimeout(r2, 250));
}

// Read-only browser check on Top 6 (no form submission, no login, no registration)
const chromeCandidates = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
];
const executablePath = chromeCandidates.find((p) => fs.existsSync(p));
const top6Browser = [];

if (executablePath) {
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    for (const b of brands.slice(0, 6)) {
      const codeMatch = b.url.match(/code=([A-Za-z0-9]+)/);
      const code = codeMatch ? codeMatch[1] : '';
      try {
        const resp = await page.goto(b.url, { waitUntil: 'domcontentloaded', timeout: 12000 });
        await page.waitForTimeout(1800);
        const finalUrl = page.url();
        const title = await page.title();
        const bodyLen = await page.evaluate(() => (document.body?.innerText || '').trim().length);
        const codeRetained = code ? finalUrl.includes(code) || (await page.content()).includes(code) : false;
        top6Browser.push({
          name: b.name,
          status: resp?.status() ?? 0,
          finalUrl,
          title: title || '(空标题)',
          bodyLen,
          codeRetained,
          error: null,
        });
      } catch (e) {
        top6Browser.push({
          name: b.name,
          status: 0,
          finalUrl: '',
          title: '',
          bodyLen: 0,
          codeRetained: false,
          error: e.message.slice(0, 120),
        });
      }
    }
  } finally {
    await browser.close();
  }
}

const okCount = httpResults.filter((r) => r.status >= 200 && r.status < 400).length;
const report = `# 30 条商业推广链接低频只读核查报告（V1.3 FINAL）

- **核查方式**：低频串行只读 HTTP 请求（超时 8s）+ 前六名真实 Chromium 只读落地页核查（严禁登录、注册、提交表单或绕过访问限制）。
- **HTTP 2xx/3xx 可达数**：${okCount} / ${httpResults.length}（其余受网络环境、403 防护或超时影响均如实记录，未修改任何原始链接）。

## 一、前六名真实浏览器落地页只读核查

| 品牌 | HTTP 状态 | 最终落地 URL | 页面标题 | 可见文本字符 | 邀请码保留 | 备注 |
|---|---:|---|---|---:|---|---|
${top6Browser.map((r) => `| ${r.name} | ${r.status || '—'} | \`${r.finalUrl || '—'}\` | ${r.title.replace(/\|/g, '/')} | ${r.bodyLen} | ${r.codeRetained ? '已保留' : '未观测到/受限'} | ${r.error ? r.error.replace(/\|/g, '/') : '正常加载'} |`).join('\n')}

## 二、全部 30 家原始推广链接 HTTP 状态记录

| 序号 | 品牌 | 原始推广地址 | HTTP 状态 | 最终 URL / 错误说明 |
|---:|---|---|---:|---|
${httpResults.map((r, i) => `| ${String(i + 1).padStart(2, '0')} | ${r.name} | \`${r.url}\` | ${r.status || 'ERR'} | ${r.error ? r.error : `\`${r.finalUrl}\``} |`).join('\n')}
`;

fs.writeFileSync(path.join(DOCS, 'AFFILIATE-LIVE-CHECK-REPORT.md'), report, 'utf-8');
console.log(`[AFFILIATE CHECK COMPLETE] HTTP 2xx/3xx reachable: ${okCount}/${httpResults.length}`);
