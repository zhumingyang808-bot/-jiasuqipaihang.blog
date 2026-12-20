import { defineConfig } from 'astro/config';
import mdx from '@astrojs/mdx';
import sitemap from '@astrojs/sitemap';

const isProdIndexable = process.env.PUBLIC_INDEXABLE === 'true';
const outDir = isProdIndexable ? './dist-prod' : './dist-preview';

export default defineConfig({
  site: 'https://jiasuqipaihang.blog',
  trailingSlash: 'always',
  output: 'static',
  outDir,
  compressHTML: true,
  build: {
    format: 'directory',
  },
  integrations: [
    mdx(),
    sitemap({
      filter: (page) => {
        if (!isProdIndexable) return false;
        const excludePaths = ['/search/', '/404/', '/404.html'];
        return !excludePaths.some((ex) => page.endsWith(ex));
      },
      serialize(item) {
        return {
          ...item,
          lastmod: '2026-12-19T12:00:00.000Z',
        };
      },
    }),
  ],
  markdown: {
    shikiConfig: {
      theme: 'github-dark-default',
    },
  },
});
