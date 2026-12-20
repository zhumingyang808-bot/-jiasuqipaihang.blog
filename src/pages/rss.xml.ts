import rss from '@astrojs/rss';
import { getCollection } from 'astro:content';
import { SITE } from '../lib/site';

export async function GET(context: { site: URL }) {
  const articles = (await getCollection('articles')).sort((a, b) =>
    b.data.publishDate.localeCompare(a.data.publishDate),
  );

  return rss({
    title: `${SITE.name} - 最新评测与网络技术文章`,
    description: '2027 网络加速器、机场、梯子、VPN 深度评测、品牌数据库更新与全平台客户端教程。',
    site: context.site,
    items: articles.map((post) => ({
      title: post.data.title,
      pubDate: new Date(`${post.data.publishDate}T08:00:00Z`),
      description: post.data.description,
      link: `/articles/${post.id}/`,
    })),
    customData: '<language>zh-cn</language>',
  });
}
