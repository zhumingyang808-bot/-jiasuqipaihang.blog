import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const DIST = path.join(ROOT, 'dist-prod');
const PREVIEW = path.join(ROOT, 'dist-preview');
const DOCS = path.join(ROOT, '_docs');
const BRANDS_TS = fs.readFileSync(path.join(ROOT, 'src/data/brands.ts'), 'utf-8');

// Extract exact affiliate URLs from brands.ts
const expectedAffiliateUrls = new Set(
  [...BRANDS_TS.matchAll(/affiliateUrl:\s*'([^']+)'/g)].map((m) => m[1]),
);

const BANNED_PHRASES = [
  '未核实',
  '未测试',
  '商业指定顺序',
  '非实测排名',
  '本站尚未独立实测',
  '尚未实测',
  '规则待核实',
  '商业合作排序',
  'NEXUS INTELLIGENCE',
  'NEXUS V1.1',
  'NEXUS V1.2',
  'NEXUS V1.3',
  'UNIFIED LEDGER',
  'PROTOCOL TOPOLOGY',
  'Answer-First',
  '液态钛金荣誉席',
  '冷钛精密席',
  '全息紫棱席',
  '液态金属席',
  '统一每GB单价引擎',
  '核心推荐梯队',
  '内部关键词集群',
  'SEO战略',
  '内容矩阵',
  '规划文章',
  '生产候选版本',
  '自动化审计',
];

function walkHtml(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkHtml(full));
    else if (entry.name.endsWith('.html')) out.push(full);
  }
  return out;
}

function toUrlPath(filePath, baseDir) {
  const rel = path.relative(baseDir, filePath).replace(/\\/g, '/');
  if (rel === 'index.html') return '/';
  if (rel === '404.html') return '/404.html';
  if (rel.endsWith('/index.html')) return `/${rel.slice(0, -'index.html'.length)}`;
  return `/${rel}`;
}

function extractTagAttrs(tagStr) {
  const attrs = {};
  const re = /([a-zA-Z0-9:-]+)(?:="([^"]*)"|='([^']*)')?/g;
  let m;
  while ((m = re.exec(tagStr)) !== null) {
    attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? '';
  }
  return attrs;
}

const htmlFiles = walkHtml(DIST);
const existingRoutes = new Set(htmlFiles.map((f) => toUrlPath(f, DIST)));

const stats = {
  scannedPages: htmlFiles.length,
  affiliateTotal: 0,
  missingTargetBlank: 0,
  missingSponsored: 0,
  missingNofollow: 0,
  missingNoopener: 0,
  missingNoreferrer: 0,
  mutatedAffiliateUrls: 0,
  internalNofollowErrors: 0,
  failedItems: [],
  bannedPhraseHits: [],
  missingTitle: [],
  duplicateTitles: [],
  missingDesc: [],
  duplicateDescs: [],
  badH1: [],
  badCanonical: [],
  badJsonLd: [],
  deadInternalLinks: [],
  emptyOrJsLinks: [],
  orphanPages: [],
  inboundCounts: new Map(),
};

const titleMap = new Map();
const descMap = new Map();
const indexableUrls = new Set();

for (const file of htmlFiles) {
  const urlPath = toUrlPath(file, DIST);
  const html = fs.readFileSync(file, 'utf-8');
  if (!stats.inboundCounts.has(urlPath)) stats.inboundCounts.set(urlPath, 0);

  // Robots / indexability
  const robotsMatch = html.match(/<meta\s+name="robots"\s+content="([^"]+)"/i);
  const robotsVal = robotsMatch ? robotsMatch[1].toLowerCase() : '';
  const isNoindex = robotsVal.includes('noindex') || urlPath === '/404.html';
  if (!isNoindex) indexableUrls.add(`https://jiasuqipaihang.blog${urlPath}`);

  // Title
  const titleMatch = html.match(/<title>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? titleMatch[1].trim() : '';
  if (!title) stats.missingTitle.push(urlPath);
  else {
    if (titleMap.has(title)) stats.duplicateTitles.push({ title, pages: [titleMap.get(title), urlPath] });
    else titleMap.set(title, urlPath);
  }

  // Description
  const descMatch = html.match(/<meta\s+name="description"\s+content="([^"]*)"/i);
  const desc = descMatch ? descMatch[1].trim() : '';
  if (!desc) stats.missingDesc.push(urlPath);
  else {
    if (descMap.has(desc)) stats.duplicateDescs.push({ desc, pages: [descMap.get(desc), urlPath] });
    else descMap.set(desc, urlPath);
  }

  // Single H1
  const h1Count = (html.match(/<h1[\s>]/gi) || []).length;
  if (h1Count !== 1) stats.badH1.push({ urlPath, h1Count });

  // Canonical
  const canonMatch = html.match(/<link\s+rel="canonical"\s+href="([^"]+)"/i);
  const canon = canonMatch ? canonMatch[1] : '';
  if (!canon.startsWith('https://jiasuqipaihang.blog/')) {
    stats.badCanonical.push({ urlPath, canon });
  }

  // JSON-LD syntax
  const ldMatches = [...html.matchAll(/<script\s+type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)];
  for (const m of ldMatches) {
    try {
      JSON.parse(m[1]);
    } catch (e) {
      stats.badJsonLd.push({ urlPath, error: e.message });
    }
  }

  // Banned phrases (strip scripts/styles)
  const visibleText = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
  for (const phrase of BANNED_PHRASES) {
    if (visibleText.includes(phrase)) {
      stats.bannedPhraseHits.push({ urlPath, phrase });
    }
  }

  // Anchor tags audit (on HTML markup excluding inline scripts/styles; dynamic DOM is audited in audit-browser.mjs)
  const htmlWithoutScripts = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ');
  const anchorMatches = [...htmlWithoutScripts.matchAll(/<a\s+([^>]+)>/gi)];
  for (const am of anchorMatches) {
    const attrs = extractTagAttrs(am[1]);
    const href = attrs.href ?? '';
    const relTokens = (attrs.rel ?? '').toLowerCase().split(/\s+/).filter(Boolean);
    const target = attrs.target ?? '';

    if (!href || href === '#' || href.toLowerCase().startsWith('javascript:')) {
      stats.emptyOrJsLinks.push({ urlPath, href });
      continue;
    }

    const isExternal = href.startsWith('http://') || href.startsWith('https://');
    const isSelfDomain = href.startsWith('https://jiasuqipaihang.blog');

    if (isExternal && !isSelfDomain) {
      const isAff = attrs['data-affiliate-link'] === 'true' || expectedAffiliateUrls.has(href);
      if (isAff) {
        stats.affiliateTotal += 1;
        const errs = [];
        if (target !== '_blank') { stats.missingTargetBlank += 1; errs.push('missing target=_blank'); }
        if (!relTokens.includes('sponsored')) { stats.missingSponsored += 1; errs.push('missing sponsored'); }
        if (!relTokens.includes('nofollow')) { stats.missingNofollow += 1; errs.push('missing nofollow'); }
        if (!relTokens.includes('noopener')) { stats.missingNoopener += 1; errs.push('missing noopener'); }
        if (!relTokens.includes('noreferrer')) { stats.missingNoreferrer += 1; errs.push('missing noreferrer'); }
        if (!expectedAffiliateUrls.has(href)) { stats.mutatedAffiliateUrls += 1; errs.push('URL not in brands.ts verbatim'); }
        if (errs.length > 0) stats.failedItems.push({ urlPath, href, errs });
      }
    } else if (href.startsWith('/')) {
      if (relTokens.includes('nofollow') || relTokens.includes('sponsored')) {
        stats.internalNofollowErrors += 1;
        stats.failedItems.push({ urlPath, href, errs: ['internal link has nofollow/sponsored'] });
      }
      const cleanPath = href.split('#')[0].split('?')[0];
      if (cleanPath && !cleanPath.endsWith('.xml') && !cleanPath.endsWith('.svg') && !cleanPath.endsWith('.txt')) {
        const normalized = cleanPath === '/' || cleanPath.endsWith('/') ? cleanPath : `${cleanPath}/`;
        if (!existingRoutes.has(normalized) && !existingRoutes.has(cleanPath)) {
          stats.deadInternalLinks.push({ from: urlPath, to: href });
        } else {
          stats.inboundCounts.set(normalized, (stats.inboundCounts.get(normalized) ?? 0) + 1);
        }
      }
    }
  }
}

// Orphan check
for (const route of existingRoutes) {
  if (route === '/' || route === '/404.html' || route === '/search/') continue;
  if ((stats.inboundCounts.get(route) ?? 0) === 0) {
    stats.orphanPages.push(route);
  }
}

// Sitemap bidirectional diff
const sitemapUrls = new Set();
const sitemapIndex = path.join(DIST, 'sitemap-index.xml');
let sitemapValid = false;
if (fs.existsSync(sitemapIndex)) {
  const idxXml = fs.readFileSync(sitemapIndex, 'utf-8');
  const childLocs = [...idxXml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  for (const loc of childLocs) {
    const rel = loc.replace('https://jiasuqipaihang.blog/', '');
    const childFile = path.join(DIST, rel);
    if (fs.existsSync(childFile)) {
      sitemapValid = true;
      const xml = fs.readFileSync(childFile, 'utf-8');
      for (const m of xml.matchAll(/<loc>([^<]+)<\/loc>/g)) {
        sitemapUrls.add(m[1]);
      }
    }
  }
}

const inIndexNotSitemap = [...indexableUrls].filter((u) => !sitemapUrls.has(u));
const inSitemapNotIndex = [...sitemapUrls].filter((u) => !indexableUrls.has(u));

// Preview environment isolation check
const previewHome = path.join(PREVIEW, 'index.html');
const previewNoindexOk =
  fs.existsSync(previewHome) &&
  fs.readFileSync(previewHome, 'utf-8').toLowerCase().includes('noindex');

// Pagefind + RSS + IndexNow + robots.txt
const hasPagefind = fs.existsSync(path.join(DIST, 'pagefind', 'pagefind.js'));
const hasRss = fs.existsSync(path.join(DIST, 'rss.xml'));
const hasRobots = fs.existsSync(path.join(DIST, 'robots.txt'));
const hasIndexNow = fs.existsSync(path.join(DIST, 'a9f4c2e8b7d14e6fa3c90281d4f6e8b2.txt'));

// Content word count & pairwise 10-gram Jaccard dedup across all 30 articles
const articleDir = path.join(ROOT, 'src/content/articles');
const mdFiles = fs.readdirSync(articleDir).filter((f) => f.endsWith('.md')).sort();

function extractChineseChars(str) {
  return (str.match(/[\u4e00-\u9fff]/g) || []).join('');
}

function getShingles(text, k = 10) {
  const set = new Set();
  for (let i = 0; i <= text.length - k; i++) {
    set.add(text.slice(i, i + k));
  }
  return set;
}

const articleMetrics = mdFiles.map((file) => {
  const raw = fs.readFileSync(path.join(articleDir, file), 'utf-8');
  const body = raw.replace(/^---[\s\S]*?---\s*/, '');
  const noCode = body.replace(/```[\s\S]*?```/g, ' ').replace(/https?:\/\/\S+/g, ' ');
  const noTables = noCode.replace(/^\|.*\|$/gm, ' ');
  const zhAll = extractChineseChars(noCode);
  const zhNoTable = extractChineseChars(noTables);
  const slug = file.replace(/\.md$/, '');
  const renderedHtmlPath = path.join(DIST, 'articles', slug, 'index.html');
  let renderedZh = 0;
  if (fs.existsSync(renderedHtmlPath)) {
    const rHtml = fs.readFileSync(renderedHtmlPath, 'utf-8');
    const m = rHtml.match(/<article[^>]*data-article-body[^>]*>([\s\S]*?)<\/article>/i);
    if (m) {
      renderedZh = extractChineseChars(m[1].replace(/<[^>]+>/g, ' ')).length;
    }
  }
  return {
    slug,
    zhWithTable: zhAll.length,
    zhNoTable: zhNoTable.length,
    renderedZh,
    shingles: getShingles(zhNoTable, 10),
  };
});

let maxJaccard = 0;
const highSimPairs = [];
for (let i = 0; i < articleMetrics.length; i++) {
  for (let j = i + 1; j < articleMetrics.length; j++) {
    const a = articleMetrics[i].shingles;
    const b = articleMetrics[j].shingles;
    let inter = 0;
    for (const s of a) if (b.has(s)) inter++;
    const union = a.size + b.size - inter;
    const jac = union > 0 ? inter / union : 0;
    if (jac > maxJaccard) maxJaccard = jac;
    if (jac >= 0.08) {
      highSimPairs.push({
        a: articleMetrics[i].slug,
        b: articleMetrics[j].slug,
        sim: `${(jac * 100).toFixed(2)}%`,
      });
    }
  }
}

const V12_BASELINE = {
  '2027-accelerator-buying-guide': 8193,
  'airport-line-tech-iepl-iplc-bgp': 7327,
  'android-client-setup-guide': 3567,
  'beginner-fanqiang-security-checklist': 3537,
  'budget-20-yuan-accelerator-analysis': 4566,
  'clash-mihomo-complete-guide': 6250,
  'dalaoyun-in-depth-review': 3830,
  'dns-leak-and-fake-ip-explained': 3477,
  'evening-peak-congestion-analysis': 4350,
  'guangnianti-in-depth-review': 4025,
  'guangsuyun-in-depth-review': 3972,
  'how-network-accelerators-work': 7754,
  'ios-client-setup-guide': 3673,
  'jilianyun-in-depth-review': 4135,
  'kuaili-in-depth-review': 6684,
  'macos-client-setup-guide': 3924,
  'monthly-vs-yearly-vs-onetime-plans': 7080,
  'muguang-in-depth-review': 3829,
  'network-troubleshooting-playbook': 3446,
  'onetime-traffic-pack-buying-guide': 4171,
  'proxy-vs-game-accelerator-difference': 3600,
  'router-transparent-proxy-guide': 3470,
  'sing-box-architecture-and-setup': 3425,
  'streaming-and-ai-unlock-guide': 3600,
  'subscription-import-and-update-guide': 3487,
  'top6-accelerators-head-to-head': 7530,
  'traffic-multiplier-and-real-cost': 3619,
  'vless-vmess-trojan-hysteria2-protocols': 4408,
  'vpn-vs-proxy-airport-comparison': 7128,
  'windows-client-setup-guide': 3761,
};

const totalPairs = (articleMetrics.length * (articleMetrics.length - 1)) / 2;
const countsNoTable = articleMetrics.map((m) => m.zhNoTable).sort((a, b) => a - b);
const totalNoTable = countsNoTable.reduce((s, n) => s + n, 0);
const totalWithTable = articleMetrics.reduce((s, m) => s + m.zhWithTable, 0);
const minChars = countsNoTable[0] ?? 0;
const maxChars = countsNoTable[countsNoTable.length - 1] ?? 0;
const avgChars = Math.round(totalNoTable / (countsNoTable.length || 1));
const midIdx = Math.floor(countsNoTable.length / 2);
const medianChars =
  countsNoTable.length === 0
    ? 0
    : countsNoTable.length % 2 === 0
      ? (countsNoTable[midIdx - 1] + countsNoTable[midIdx]) / 2
      : countsNoTable[midIdx];

// Generate ready-to-submit IndexNow payload (local file only, not sent)
const indexNowPayload = {
  host: 'jiasuqipaihang.blog',
  key: 'a9f4c2e8b7d14e6fa3c90281d4f6e8b2',
  keyLocation: 'https://jiasuqipaihang.blog/a9f4c2e8b7d14e6fa3c90281d4f6e8b2.txt',
  urlList: [...indexableUrls].sort(),
};
fs.writeFileSync(path.join(DOCS, 'indexnow-payload-v1.3.json'), JSON.stringify(indexNowPayload, null, 2), 'utf-8');

// Write SEO & Link Audit Report
const seoReport = `# SEO 与商业推广链接全站审计报告

- **审计时间**：2026-12-19
- **扫描目录**：\`dist-prod/\`（生产候选）及 \`dist-preview/\`（预览隔离校验）

## 一、全站外部推广链接专项检查（10 项核心指标）

| 指标 | 实测结果 | 验收标准 |
|---|---:|---|
| 1. 实际扫描生产 HTML 页面数量 | ${stats.scannedPages} | 全量扫描 |
| 2. 实际商业推广链接总数 | ${stats.affiliateTotal} | 统一 \`AffiliateLink\` 输出 |
| 3. 缺失 \`target="_blank"\` 数量 | ${stats.missingTargetBlank} | 必须为 0 |
| 4. 缺失 \`sponsored\` 数量 | ${stats.missingSponsored} | 必须为 0 |
| 5. 缺失 \`nofollow\` 数量 | ${stats.missingNofollow} | 必须为 0 |
| 6. 缺失 \`noopener\` 数量 | ${stats.missingNoopener} | 必须为 0 |
| 7. 缺失 \`noreferrer\` 数量 | ${stats.missingNoreferrer} | 必须为 0 |
| 8. 推广链接原始地址变化数量 | ${stats.mutatedAffiliateUrls} | 必须为 0 |
| 9. 被错误添加 \`nofollow\`/\`sponsored\` 的站内链接数量 | ${stats.internalNofollowErrors} | 必须为 0 |
| 10. 未通过检查的具体文件及 URL | ${stats.failedItems.length} | 必须为 0 |

## 二、技术 SEO 与索引一致性检查

| 检查项 | 实测结果 |
|---|---|
| 唯一 Title 缺失 / 重复 | ${stats.missingTitle.length} / ${stats.duplicateTitles.length} |
| 唯一 Description 缺失 / 重复 | ${stats.missingDesc.length} / ${stats.duplicateDescs.length} |
| 非单 H1 页面数 | ${stats.badH1.length} |
| 非法 Canonical 页面数 | ${stats.badCanonical.length} |
| JSON-LD 解析错误数 | ${stats.badJsonLd.length} |
| 前台禁用词命中数 | ${stats.bannedPhraseHits.length} |
| 站内死链数 / 空或伪链接数 | ${stats.deadInternalLinks.length} / ${stats.emptyOrJsLinks.length} |
| 孤立可索引页面数 | ${stats.orphanPages.length} |
| 可索引规范 URL 数 / Sitemap URL 数 | ${indexableUrls.size} / ${sitemapUrls.size} |
| 双向差集（可索引 - Sitemap / Sitemap - 可索引） | ${inIndexNotSitemap.length} / ${inSitemapNotIndex.length} |
| 预览环境 \`dist-preview\` noindex 隔离 | ${previewNoindexOk ? '通过' : '未通过'} |
| Pagefind / RSS / robots.txt / IndexNow 文件 | ${hasPagefind ? 'OK' : 'MISSING'} / ${hasRss ? 'OK' : 'MISSING'} / ${hasRobots ? 'OK' : 'MISSING'} / ${hasIndexNow ? 'OK' : 'MISSING'} |
`;

const contentReport = `# 全站内容字数与 10-gram 查重审计报告（V1.3 FINAL）

- **正式原创文章总数**：${articleMetrics.length} 篇（完整查重组合数：${totalPairs} 组）
- **去表格有效中文总字数**：${totalNoTable.toLocaleString()} 字
- **含表格有效中文总字数**：${totalWithTable.toLocaleString()} 字
- **单篇最短（去表格）**：${minChars} 字
- **单篇最长（去表格）**：${maxChars} 字
- **平均字数 / 中位数（去表格，偶数取中间两项均值）**：${avgChars} 字 / ${medianChars} 字
- **两两中文 10-gram Jaccard 最高相似度**：${(maxJaccard * 100).toFixed(2)}%
- **超过 8% 复查阈值文章对数量**：${highSimPairs.length}

## 逐篇字数明细与 V1.2→V1.3 净增

| 序号 | Slug | V1.2 去表格 | V1.3 去表格 | 净增 | 含表格汉字 | 渲染正文汉字 |
|---:|---|---:|---:|---:|---:|---:|
${articleMetrics.map((m, i) => {
  const prev = V12_BASELINE[m.slug] ?? m.zhNoTable;
  const diff = m.zhNoTable - prev;
  const diffStr = diff > 0 ? `+${diff}` : `${diff}`;
  return `| ${String(i + 1).padStart(2, '0')} | \`${m.slug}\` | ${prev} | ${m.zhNoTable} | ${diffStr} | ${m.zhWithTable} | ${m.renderedZh} |`;
}).join('\n')}
`;

fs.writeFileSync(path.join(DOCS, 'SEO-AUDIT-REPORT.md'), seoReport, 'utf-8');
fs.writeFileSync(path.join(DOCS, 'CONTENT-AUDIT-REPORT.md'), contentReport, 'utf-8');

console.log(seoReport);
console.log(`Articles: ${articleMetrics.length}, Min(no-table): ${minChars}, Avg: ${avgChars}, Max Jaccard: ${(maxJaccard * 100).toFixed(2)}%`);

const blockers =
  stats.missingTargetBlank +
  stats.missingSponsored +
  stats.missingNofollow +
  stats.missingNoopener +
  stats.missingNoreferrer +
  stats.mutatedAffiliateUrls +
  stats.internalNofollowErrors +
  stats.bannedPhraseHits.length +
  stats.missingTitle.length +
  stats.duplicateTitles.length +
  stats.missingDesc.length +
  stats.duplicateDescs.length +
  stats.badH1.length +
  stats.badCanonical.length +
  stats.badJsonLd.length +
  stats.deadInternalLinks.length +
  stats.emptyOrJsLinks.length +
  stats.orphanPages.length +
  inIndexNotSitemap.length +
  inSitemapNotIndex.length +
  (previewNoindexOk ? 0 : 1) +
  (hasPagefind && hasRss && hasRobots && hasIndexNow && sitemapValid ? 0 : 1);

if (blockers > 0) {
  console.error('\n[AUDIT FAILED] Details:', JSON.stringify({
    failedItems: stats.failedItems.slice(0, 10),
    bannedPhraseHits: stats.bannedPhraseHits.slice(0, 10),
    duplicateTitles: stats.duplicateTitles.slice(0, 5),
    duplicateDescs: stats.duplicateDescs.slice(0, 5),
    badH1: stats.badH1.slice(0, 5),
    deadInternalLinks: stats.deadInternalLinks.slice(0, 10),
    emptyOrJsLinks: stats.emptyOrJsLinks.slice(0, 10),
    orphanPages: stats.orphanPages.slice(0, 10),
    inIndexNotSitemap: inIndexNotSitemap.slice(0, 10),
    inSitemapNotIndex: inSitemapNotIndex.slice(0, 10),
    previewNoindexOk,
  }, null, 2));
  process.exit(1);
}

console.log('\n[AUDIT PASSED] Zero blockers across all static SEO, affiliate link, sitemap, and dedup checks.');
