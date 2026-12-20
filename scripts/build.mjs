import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const mode = process.argv[2] === 'preview' ? 'preview' : 'prod';
const isProd = mode === 'prod';
const outDir = isProd ? 'dist-prod' : 'dist-preview';

console.log(`\n[build] Mode: ${mode.toUpperCase()} | PUBLIC_INDEXABLE=${isProd} | outDir=${outDir}`);

const env = {
  ...process.env,
  PUBLIC_INDEXABLE: isProd ? 'true' : 'false',
};

function run(cmd, args) {
  const res = spawnSync(cmd, args, {
    stdio: 'inherit',
    env,
    shell: process.platform === 'win32',
  });
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
}

run('npx', ['astro', 'build']);

// Generate robots.txt tailored to environment
const robotsContent = isProd
  ? [
      'User-agent: *',
      'Allow: /',
      '',
      'Sitemap: https://jiasuqipaihang.blog/sitemap-index.xml',
      '',
    ].join('\n')
  : ['User-agent: *', 'Disallow: /', ''].join('\n');

fs.writeFileSync(path.join(outDir, 'robots.txt'), robotsContent, 'utf-8');

// Copy Cloudflare _headers for security & proper cache/noindex on preview
const headersContent = isProd
  ? [
      '/*',
      '  X-Frame-Options: SAMEORIGIN',
      '  X-Content-Type-Options: nosniff',
      '  Referrer-Policy: strict-origin-when-cross-origin',
      '  Permissions-Policy: camera=(), microphone=(), geolocation=()',
      '',
      '/404.html',
      '  X-Robots-Tag: noindex, nofollow',
      '',
      '/search/*',
      '  X-Robots-Tag: noindex, follow',
      '',
      '/_astro/*',
      '  Cache-Control: public, max-age=31536000, immutable',
      '',
    ].join('\n')
  : ['/*', '  X-Robots-Tag: noindex, nofollow', ''].join('\n');

fs.writeFileSync(path.join(outDir, '_headers'), headersContent, 'utf-8');

// Run Pagefind index on final output directory
run('npx', ['pagefind', '--site', outDir, '--output-subdir', 'pagefind', '--force-language', 'zh']);

console.log(`\n[build] Completed ${mode.toUpperCase()} build in ./${outDir}`);
