# 加速器排行榜（jiasuqipaihang.blog）

Astro 5 + TypeScript + Markdown + Pagefind + Cloudflare Pages 静态博客工程。

## Cloudflare Pages 部署配置

- **构建命令**：`npm run build`
- **构建输出目录**：`dist-prod`
- **Node 版本**：`22`（或 `20+`）
- **环境变量**：`PUBLIC_INDEXABLE=true`

## Bing IndexNow 自动推送

- 验证密钥文件：`public/a9f4c2e8b7d14e6fa3c90281d4f6e8b2.txt`（部署后位于 `https://jiasuqipaihang.blog/a9f4c2e8b7d14e6fa3c90281d4f6e8b2.txt`）
- 自动化工作流：`.github/workflows/indexnow.yml`（每次推送到 `main` 分支后自动等待部署完成并向 `https://api.indexnow.org/indexnow` 推送全部 Sitemap URL，同时每周一定时复推，无需手动操作）
- 站点地图：`https://jiasuqipaihang.blog/sitemap-index.xml`
