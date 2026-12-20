import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = process.cwd();
const RELEASES = path.join(ROOT, 'releases');
fs.mkdirSync(RELEASES, { recursive: true });

const sourceZip = path.join(RELEASES, 'jiasuqipaihang.blog-github-source-v1.3-final.zip');
const cfZip = path.join(RELEASES, 'jiasuqipaihang.blog-cloudflare-pages-v1.3-final.zip');

for (const f of [sourceZip, cfZip]) {
  if (fs.existsSync(f)) fs.unlinkSync(f);
}

const staging = path.join(RELEASES, '_src_staging');
if (fs.existsSync(staging)) fs.rmSync(staging, { recursive: true, force: true });
fs.mkdirSync(staging, { recursive: true });

// Exclude node_modules, build dirs, releases, internal _docs audit files, .git
const excludeDirs = new Set(['node_modules', 'dist', 'dist-prod', 'dist-preview', '.astro', 'releases', '_docs', '.git']);

function copyFiltered(src, dst) {
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (excludeDirs.has(entry.name)) continue;
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      fs.mkdirSync(d, { recursive: true });
      copyFiltered(s, d);
    } else {
      fs.copyFileSync(s, d);
    }
  }
}

copyFiltered(ROOT, staging);

function zipDir(dir, destZip) {
  const psCmd = `Compress-Archive -Path '${dir}\\*' -DestinationPath '${destZip}' -Force`;
  const res = spawnSync('powershell', ['-NoProfile', '-Command', psCmd], { stdio: 'inherit' });
  if (res.status !== 0) process.exit(res.status ?? 1);
}

zipDir(staging, sourceZip);
fs.rmSync(staging, { recursive: true, force: true });

zipDir(path.join(ROOT, 'dist-prod'), cfZip);

function sha256(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

const srcHash = sha256(sourceZip);
const cfHash = sha256(cfZip);
const srcSize = fs.statSync(sourceZip).size;
const cfSize = fs.statSync(cfZip).size;

const sums = [
  `${srcHash}  ${path.basename(sourceZip)}  (${(srcSize / 1024).toFixed(1)} KB)`,
  `${cfHash}  ${path.basename(cfZip)}  (${(cfSize / 1024).toFixed(1)} KB)`,
  '',
].join('\n');

fs.writeFileSync(path.join(RELEASES, 'SHA256SUMS-v1.3.txt'), sums, 'utf-8');
fs.writeFileSync(path.join(RELEASES, 'SHA256SUMS.txt'), sums, 'utf-8');
console.log('\n[V1.3 FINAL PACKAGE COMPLETE]\n' + sums);
