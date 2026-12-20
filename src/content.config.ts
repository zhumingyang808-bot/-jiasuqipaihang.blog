import { defineCollection, z } from 'astro:content';
import { glob } from 'astro/loaders';

const articles = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/articles' }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    category: z.enum(['recommend', 'airport', 'tizi', 'vpn', 'fanqiang', 'clients', 'technology', 'reports']),
    categoryLabel: z.string(),
    primaryKeyword: z.string(),
    publishDate: z.string(),
    updatedDate: z.string(),
    verifiedDate: z.string(),
    sourceNote: z.string(),
    featured: z.boolean().default(false),
    relatedBrands: z.array(z.string()).default([]),
    faq: z
      .array(
        z.object({
          q: z.string(),
          a: z.string(),
        }),
      )
      .default([]),
  }),
});

export const collections = { articles };
