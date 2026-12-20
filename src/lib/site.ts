export const SITE = {
  name: '加速器排行榜',
  englishCode: 'NEXUS',
  tagline: '2027 网络加速器推荐与专业评测',
  domain: 'https://jiasuqipaihang.blog',
  locale: 'zh-CN',
  verifiedDate: '2026-12-19',
  indexNowKey: 'a9f4c2e8b7d14e6fa3c90281d4f6e8b2',
  isIndexable: import.meta.env.PUBLIC_INDEXABLE === 'true',
} as const;

export const AFFILIATE_REL = 'sponsored nofollow noopener noreferrer';

export function buildCanonical(pathname: string): string {
  const clean = pathname.startsWith('/') ? pathname : `/${pathname}`;
  const withSlash = clean === '/' || clean.endsWith('/') || clean.includes('.') ? clean : `${clean}/`;
  return `${SITE.domain}${withSlash}`;
}
