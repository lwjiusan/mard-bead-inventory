# 交给Codex的一键部署说明

把整个项目文件夹交给Codex，然后发送下面这句话：

> 请严格读取并执行 DEPLOY_WITH_CODEX.md。把项目创建为GitHub私有仓库，并部署到我现有的Cloudflare账号。创建并绑定D1数据库，执行迁移，先发布测试版；不要删除或改名我账号中的其他Worker、D1、R2或域名资源。

Codex应按以下顺序操作：

1. 检查项目文件、Git状态和敏感信息；确保 `.dev.vars`、`.env`、令牌和本地数据库不会上传。
2. 在GitHub创建或复用私有仓库 `mard-bead-inventory`，生产分支使用 `main`，禁止强制推送。
3. 在Cloudflare列出已有Worker和D1，确认没有同名资源后再创建：
   - Worker：`mard-bead-inventory`
   - D1：`mard-bead-inventory-db`
   - D1绑定名：`DB`
4. 将D1返回的真实数据库ID替换 `wrangler.jsonc` 中的全零测试ID `00000000-0000-0000-0000-000000000000`。
5. 运行 `npm install`、`npm test`、`npm run validate`。
6. 执行远程数据库迁移：`npm run db:remote`。
7. 首次部署：`npm run deploy`。
8. 验证首页、`GET /api/auth/me`、注册、测试验证链接、登录、批量入库、库存扣除和撤销。
9. 将Cloudflare Workers Builds连接到这个GitHub私有仓库的 `main` 分支，使以后推送后自动部署到同一个Worker。
10. 向用户报告GitHub仓库、Worker、D1、自动部署状态和公开网址，但绝不能显示任何令牌或密钥。

测试版说明：

- `APP_ENV` 保持 `test`，未配置邮件服务时，验证和重置链接显示在页面中。
- 暂时不要配置付费邮件服务，也不要绑定自定义域名，除非用户另行明确要求。
- 不要复用或修改用户已有项目的D1、R2和Worker。
