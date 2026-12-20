const HOST = 'jiasuqipaihang.blog';
const KEY = 'a9f4c2e8b7d14e6fa3c90281d4f6e8b2';
const KEY_LOCATION = `https://${HOST}/${KEY}.txt`;
const SITEMAP_INDEX_URL = `https://${HOST}/sitemap-index.xml`;

async function fetchText(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'jiasuqipaihang-indexnow-bot/1.0' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  return res.text();
}

async function collectSitemapUrls() {
  const indexXml = await fetchText(SITEMAP_INDEX_URL);
  const childLocs = [...indexXml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim());
  const urls = new Set();
  for (const childUrl of childLocs) {
    const xml = await fetchText(childUrl);
    for (const m of xml.matchAll(/<loc>([^<]+)<\/loc>/g)) {
      urls.add(m[1].trim());
    }
  }
  return [...urls];
}

async function main() {
  // 1. Verify key file is live before submitting
  const keyText = (await fetchText(KEY_LOCATION)).trim();
  if (keyText !== KEY) {
    throw new Error(`Key verification mismatch at ${KEY_LOCATION}`);
  }
  console.log(`[IndexNow] Key verified at ${KEY_LOCATION}`);

  // 2. Collect all live URLs from sitemap
  const urlList = await collectSitemapUrls();
  if (urlList.length === 0) {
    throw new Error('No URLs found in sitemap.');
  }
  console.log(`[IndexNow] Collected ${urlList.length} URLs from live sitemap.`);

  // 3. Submit to IndexNow API (shared with Bing & partner engines)
  const payload = {
    host: HOST,
    key: KEY,
    keyLocation: KEY_LOCATION,
    urlList,
  };

  const res = await fetch('https://api.indexnow.org/indexnow', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(payload),
  });

  const body = await res.text();
  console.log(`[IndexNow] Response HTTP ${res.status}: ${body || '(empty body - accepted)'}`);
  if (res.status !== 200 && res.status !== 202) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(`[IndexNow] Skipped or failed: ${err.message}`);
  // Do not fail push workflow if custom domain DNS is not bound yet
  process.exit(0);
});
